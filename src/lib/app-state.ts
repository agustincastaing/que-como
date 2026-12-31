// App state persisted on the device (AsyncStorage): the onboarding profile, the
// current plan, the past weeks and the user's tweaks to the cart. No account needed for the MVP.
// Reads are synchronous from memory; `hydrateAppState()` runs once at launch
// (root layout, before the splash hides) and `useAppState()` returns null until then.
// The stored copy is versioned ({ v, data }) and every read is migrated and
// sanitized (app-state-schema.ts), so an OTA can't brick a phone with old state.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";
import { decodeStoredState, EMPTY_STATE, STATE_VERSION, storedForm, type DecodeResult } from "./app-state-schema";
import { carryOver, isExpired, type Pantry } from "./pantry";
import type { CapUsage, UserWallet } from "./promos/types";
import { sanitizeCapUsage, sanitizeWallet } from "./promos/wallet";
import type { Picked } from "./shopping-list";
import { BACKUP_PREFIX, STORAGE_KEYS } from "./storage";
import { createStore } from "./store";
import { hash36 } from "./text";
import type { Plan, Profile, StoreId } from "./types";

export interface CartTweaks {
  /** What's at home (Despensa), by ingredient: how much and since when. See pantry.ts. */
  pantry: Pantry;
  /** Manual product choice per ingredient for the active store. */
  productChoice: Record<string, string>;
  /** Manual amount per ingredient, in the ingredient's unit (g, ml or u), set with the quantity stepper. */
  qtyOverride: Record<string, number>;
  /** Id of the plan whose list was taken to the store (cart loaded, list shared or copied, or nearly all of it ticked in person): its leftover packs count next week. */
  shoppedFor?: string;
  /**
   * Ingredients of `shoppedFor` that never reached the store's cart (not found, Coto couldn't add
   * them, «Faltaron cosas»): no leftover packs of theirs go to the pantry. Only kept with `shoppedFor`.
   */
  notBought?: string[];
  /** What was ticked buying in person («Ir al súper con la lista»), for one week. See shopping-list.ts. */
  picked?: Picked;
}

export interface NewWeek {
  /** First day of the new week. */
  start: Date;
  /** The week that ends: what it used comes out of the pantry and its leftover packs go in. */
  finished?: Plan | null;
  /** What the store cart bought per ingredient, when known (see pantry.ts `carryOver`). */
  bought?: ReadonlyMap<string, number>;
}

/**
 * Cart tweaks for a new week. Amounts set by hand were for last week's dishes;
 * the pantry rolls over (`carryOver`: used up, leftovers in, gone off out) and
 * product picks stay.
 */
export function tweaksForNewWeek(tweaks: CartTweaks, { start, finished, bought }: NewWeek): CartTweaks {
  // What was ticked in person is the pack the list asked for, not the store's online product.
  const inPerson = finished && tweaks.picked?.week === finished.startDate ? Object.entries(tweaks.picked.items) : [];
  const pantry = finished
    ? carryOver(tweaks.pantry, finished, { start, bought: new Map([...(bought ?? []), ...inPerson]), asked: tweaks.qtyOverride, shopped: tweaks.shoppedFor === finished.id, notBought: tweaks.notBought })
    : Object.fromEntries(Object.entries(tweaks.pantry).filter(([id, item]) => !isExpired(id, item, start)));
  const { shoppedFor: _, notBought: __, picked: ___, ...rest } = tweaks;
  return { ...rest, pantry, qtyOverride: {} };
}

/**
 * The week's list went to the store: what its packs leave over can count as at home next week.
 * `planId`: only if that is still the current plan (the person may have planned another week
 * since). `notBought`: ingredients that never reached the cart (added to any already noted for
 * this plan). True when the current plan is marked, i.e. its leftovers will count.
 */
export function markShopped({ planId, notBought = [] }: { planId?: string; notBought?: readonly string[] } = {}): boolean {
  const st = getState();
  if (!st.plan || (planId !== undefined && planId !== st.plan.id)) return false;
  const same = st.tweaks.shoppedFor === st.plan.id;
  const before = same ? (st.tweaks.notBought ?? []) : [];
  const ids = [...new Set([...before, ...notBought])];
  if (same && ids.length === before.length) return true;
  const { notBought: _, ...rest } = st.tweaks;
  setState({ tweaks: { ...rest, shoppedFor: st.plan.id, ...(ids.length ? { notBought: ids } : {}) } });
  return true;
}

export interface AppState {
  profile: Profile | null;
  plan: Plan | null;
  store: StoreId;
  tweaks: CartTweaks;
  /** Past weeks, newest first (at most HISTORY_MAX): variety across weeks and "Repetir esta semana". See weeks.ts. */
  history: Plan[];
  /** "¿Con qué pagás?": null until asked. See promos/wallet.ts. */
  wallet: UserWallet | null;
  /** What's used of each promo cap this period ("Ya usé el tope este mes"). */
  capUsage: CapUsage[];
}

/** Current key: { v: STATE_VERSION, data: AppState }. */
const KEY = STORAGE_KEYS.state;
/**
 * v1: the bare AppState, written by bundles before versioning. We keep
 * mirroring every write here, so an OTA rollback to one of those bundles finds
 * the current data, not a copy frozen at migration time. The envelope records
 * a checksum of the mirrored string (`mirrorSum`; envelopes before it held the
 * whole string as `mirror`): if the legacy key no longer matches it, an older
 * bundle wrote after us (a rollback) and its copy is the newer one.
 */
const LEGACY_KEY = STORAGE_KEYS.legacyState;
/**
 * The wallet and cap usage again, on their own. Bundles before v5 don't know
 * them and drop them when they write the state (an OTA rollback); they never
 * touch this key, so the wallet comes back from here afterwards.
 */
const WALLET_KEY = STORAGE_KEYS.wallet;
const MAX_BACKUPS = 3;

const EMPTY: AppState = EMPTY_STATE;

const store = createStore<AppState>(EMPTY);
let hydrated = false;
let hydrating: Promise<void> | null = null;
/** What we kept from a profile we had to drop at launch (onboarding pre-fills it). */
let recovered: Partial<Profile> | null = null;
/** Meals of the week planned again at launch (their dish had to go): the week screen says so once. */
let refilled = 0;

/**
 * Copy a raw value we couldn't use to a backup key. Resolves true once it is
 * safely stored (or an identical copy already is), false if storage failed.
 */
async function backupRaw(from: string, raw: string, reason: string): Promise<boolean> {
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(BACKUP_PREFIX)).sort();
    const newest = keys.length ? await AsyncStorage.getItem(keys[keys.length - 1]) : null;
    if (newest) {
      try {
        if ((JSON.parse(newest) as { raw?: string }).raw === raw) return true;
      } catch {}
    }
    await AsyncStorage.setItem(`${BACKUP_PREFIX}${Date.now()}`, JSON.stringify({ from, reason, at: new Date().toISOString(), raw }));
    const old = keys.slice(0, Math.max(0, keys.length + 1 - MAX_BACKUPS));
    if (old.length) await AsyncStorage.multiRemove(old).catch(() => {});
    return true;
  } catch (e) {
    console.error("[app-state] no pudimos guardar el respaldo", e);
    return false;
  }
}

/** Read, migrate and sanitize the saved state; back it up and rewrite it as needed. Exported for tests. */
export async function loadStoredState(): Promise<DecodeResult | null> {
  const [[, raw], [, legacyRaw], [, walletRaw]] = await AsyncStorage.multiGet([KEY, LEGACY_KEY, WALLET_KEY]);
  let source = raw !== null && !legacyIsNewer(raw, legacyRaw) ? KEY : LEGACY_KEY;
  let value = source === KEY ? raw : legacyRaw;
  if (value === null) return null;
  let decoded = decodeStoredState(value, { legacy: source === LEGACY_KEY });
  if (decoded.status === "corrupt" && source === KEY && legacyRaw !== null) {
    // The current key is unreadable (a truncated write) but its mirror, written in the same multiSet, may be fine.
    const fallback = decodeStoredState(legacyRaw, { legacy: true });
    if (fallback.status !== "corrupt") {
      console.warn(`[app-state] corrupt (${decoded.reason ?? "sin detalle"}) en ${KEY}: usamos la copia de ${LEGACY_KEY}`);
      // The unreadable value is kept before the good copy overwrites it.
      await backupRaw(KEY, value, decoded.reason ?? "corrupt");
      source = LEGACY_KEY;
      value = legacyRaw;
      decoded = fallback;
    }
  }
  const result = restoreWallet(decoded, walletRaw);
  if (result.status !== "ok" && result.status !== "migrated") console.warn(`[app-state] ${result.status} (${result.reason ?? "sin detalle"}) en ${source}`);
  // Never overwrite a value we couldn't fully read without a copy of it first.
  const safe = result.backup ? await backupRaw(source, value, result.reason ?? result.status) : true;
  if (safe && (result.rewrite || source === LEGACY_KEY)) await writeState(result.state).catch((e: unknown) => console.error("[app-state] no pudimos reescribir el estado", e));
  return result;
}

/** After a rollback an older bundle wrote the state without the wallet: take it from its own key. */
function restoreWallet(result: DecodeResult, walletRaw: string | null): DecodeResult {
  if (result.state.wallet || walletRaw === null || result.status === "corrupt") return result;
  try {
    const side = JSON.parse(walletRaw) as { wallet?: unknown; capUsage?: unknown };
    const wallet = sanitizeWallet(side.wallet);
    if (!wallet) return result;
    const capUsage = result.state.capUsage.length ? result.state.capUsage : sanitizeCapUsage(side.capUsage);
    return { ...result, state: { ...result.state, wallet, capUsage }, rewrite: result.status !== "future" };
  } catch {
    return result;
  }
}

/** Length and FNV-1a hash of the legacy mirror: enough to tell whether another bundle rewrote it, at ~20 bytes instead of a second copy of the state. */
export function mirrorSum(s: string): string {
  return `${s.length}:${hash36(s)}`;
}

/** True when a pre-versioning bundle (an OTA rollback) wrote the legacy key after our last write. */
function legacyIsNewer(raw: string, legacyRaw: string | null): boolean {
  if (legacyRaw === null) return false;
  try {
    const { mirror, mirrorSum: sum } = JSON.parse(raw) as { mirror?: unknown; mirrorSum?: unknown };
    if (typeof sum === "string") return sum !== mirrorSum(legacyRaw);
    return typeof mirror === "string" && mirror !== legacyRaw;
  } catch {
    return false;
  }
}

/** The versioned copy plus its legacy mirror, in one write (both carry `haveAtHome` for older bundles). */
function writeState(state: AppState) {
  const data = storedForm(state);
  const bare = JSON.stringify(data);
  const entries: [string, string][] = [
    [KEY, JSON.stringify({ v: STATE_VERSION, data, mirrorSum: mirrorSum(bare) })],
    [LEGACY_KEY, bare],
  ];
  if (state.wallet) entries.push([WALLET_KEY, JSON.stringify({ wallet: state.wallet, capUsage: state.capUsage })]);
  return AsyncStorage.multiSet(entries);
}

/** Load the saved state once. Safe to call many times. */
export function hydrateAppState(): Promise<void> {
  if (hydrated) return Promise.resolve();
  hydrating ??= loadStoredState()
    .then((result) => {
      if (!result) return;
      store.set(result.state);
      recovered = result.recovered ?? null;
      refilled = result.refilledMeals ?? 0;
    })
    .catch((e: unknown) => {
      console.error("[app-state] no pudimos leer el estado guardado", e);
    })
    .finally(() => {
      hydrated = true;
      store.set((s) => s); // same value, but the hooks now see it
    });
  return hydrating;
}

/** True when a saved profile was dropped at launch and the person should go through onboarding again. */
export function hasRecoveredProfile() {
  return recovered !== null;
}

/** What we kept from the dropped profile (once): onboarding starts from it. */
export function takeRecoveredProfile(): Partial<Profile> | null {
  const r = recovered;
  recovered = null;
  return r;
}

/** How many meals of the week were planned again at launch (once; then 0). */
export function takeRefilledMeals(): number {
  const n = refilled;
  refilled = 0;
  return n;
}

export function getState(): AppState {
  return store.get();
}

let writeTimer: ReturnType<typeof setTimeout> | null = null;
/** Bumped by every change and by resetState: a retry only writes if nothing newer came since. */
let writeGen = 0;
const WRITE_RETRY_MS = [1000, 5000, 20000];

/** Write the current state now. A failed write is logged and tried again (the change lives only in memory until it lands). */
function writeNow(attempt = 0) {
  const gen = writeGen;
  writeState(store.get()).catch((e: unknown) => {
    console.error(`[app-state] no pudimos guardar el estado (intento ${attempt + 1})`, e);
    const wait = WRITE_RETRY_MS[attempt];
    if (wait === undefined) return;
    setTimeout(() => {
      if (gen === writeGen) writeNow(attempt + 1);
    }, wait);
  });
}

function persist() {
  writeGen++;
  // Coalesce bursts (several "ya lo tengo" taps) into one write.
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = setTimeout(() => {
    writeTimer = null;
    writeNow();
  }, 150);
}

/** A write still waiting for its debounce goes out now (the app is going to the background, where timers stop). */
export function flushState() {
  if (!writeTimer) return;
  clearTimeout(writeTimer);
  writeTimer = null;
  writeNow();
}

export function setState(update: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  const patch = typeof update === "function" ? update(store.get()) : update;
  persist();
  store.set((s) => ({ ...s, ...patch }));
}

export function resetState() {
  recovered = null;
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = null;
  writeGen++;
  AsyncStorage.multiRemove([KEY, LEGACY_KEY, WALLET_KEY]).catch((e: unknown) => console.error("[app-state] no pudimos borrar el estado", e));
  store.set(EMPTY);
}

/** Test helper: back to a fresh launch (nothing hydrated). */
export function resetAppStateForTests() {
  resetState();
  hydrated = false;
  hydrating = null;
}

/** Subscribe to app state. Returns `null` until the saved state is loaded. */
export function useAppState(): AppState | null {
  return useSyncExternalStore(
    store.subscribe,
    () => (hydrated ? store.get() : null),
    () => null,
  );
}
