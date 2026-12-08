// What this phone remembers about promos besides the wallet: promos the person
// reported ("¿No te lo aplicaron?" → counted as low confidence here), the
// cards and warnings they already dismissed, and a reminder they asked for
// ("Recordámelo el lunes a la noche"). AsyncStorage, one key, read at launch.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { isRecord } from "../guards";
import { warnInDev } from "../log";
import { persist, STORAGE_KEYS } from "../storage";
import { createStore, useStore } from "../store";

const KEY = STORAGE_KEYS.promosLocal;

export interface PromoReminder {
  /** ISO date-time. */
  date: string;
  title: string;
  body: string;
  url: string;
}

export interface PromoLocal {
  /** Promo ids reported as "no me lo aplicaron". */
  reported: string[];
  /** Week (Monday, "YYYY-MM-DD") the "¿Con qué pagás?" card was put away for. */
  walletCardDismissed?: string;
  /** "<store>:<monday>": the "te arriesgás" sheet already shown that week for that store. */
  riskShown: string[];
  /** A reminder asked for from the "te arriesgás" sheet. */
  reminder?: PromoReminder;
}

const EMPTY: PromoLocal = { reported: [], riskShown: [] };
const store = createStore<PromoLocal>(EMPTY);
let restored: Promise<void> | null = null;

function set(update: (s: PromoLocal) => PromoLocal) {
  store.set(update);
  persist(KEY, JSON.stringify(store.get()));
}

const strings = (x: unknown, max: number) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string" && s.length < 120).slice(-max) : []);

export function sanitizeLocal(raw: unknown): PromoLocal {
  if (!isRecord(raw)) return EMPTY;
  const r = raw;
  const out: PromoLocal = { reported: strings(r.reported, 200), riskShown: strings(r.riskShown, 20) };
  if (typeof r.walletCardDismissed === "string") out.walletCardDismissed = r.walletCardDismissed;
  const rem = isRecord(r.reminder) ? r.reminder : undefined;
  if (rem && typeof rem.date === "string" && !Number.isNaN(Date.parse(rem.date)) && typeof rem.title === "string" && typeof rem.body === "string" && typeof rem.url === "string" && rem.url.startsWith("/")) {
    out.reminder = { date: rem.date, title: rem.title, body: rem.body, url: rem.url };
  }
  return out;
}

/** Load once at launch. Never throws. */
export function restorePromoLocal(): Promise<void> {
  restored ??= AsyncStorage.getItem(KEY)
    .then((raw) => {
      if (!raw) return;
      store.set(sanitizeLocal(JSON.parse(raw)));
    })
    .catch(warnInDev("no pudimos leer lo guardado de promos"));
  return restored;
}

export function getPromoLocal() {
  return store.get();
}

export function usePromoLocal(): PromoLocal {
  return useStore(store);
}

export function reportPromo(id: string) {
  if (!store.get().reported.includes(id)) set((s) => ({ ...s, reported: [...s.reported, id] }));
}

export function unreportPromo(id: string) {
  set((s) => ({ ...s, reported: s.reported.filter((x) => x !== id) }));
}

export function dismissWalletCard(week: string) {
  set((s) => ({ ...s, walletCardDismissed: week }));
}

export function markRiskShown(key: string) {
  if (!store.get().riskShown.includes(key)) set((s) => ({ ...s, riskShown: [...s.riskShown, key] }));
}

export function setPromoReminder(reminder: PromoReminder | null) {
  set(({ reminder: _, ...rest }) => (reminder ? { ...rest, reminder } : rest));
}

/** "Borrar mis datos" and tests. */
export function resetPromoLocal() {
  restored = null;
  store.set(EMPTY);
}
