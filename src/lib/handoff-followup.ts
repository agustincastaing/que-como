// «¿Llegó todo al carrito?»: the one question after taking the list to the
// store. A store with a cart link (VTEX: Carrefour, Día, Jumbo…) opens outside
// the app; when the person comes back (the app went to the background and is
// active again) Compras asks once. Coto loads its cart in our own WebView, so
// its handoff sheet asks when that closes after loading something
// (`askAfterCoto`).
//
// The pending question lives in memory only: if the phone kills the app while
// the person is in the store, there's no question, and one coming back hours
// later isn't asked either. While a question is pending or on screen the app
// holds an OTA reload off (mid-task.ts), so coming back after ≥10 min with an
// update downloaded doesn't restart the app over it.
//
// - Back in under MIN_AWAY_MS (checking something mid-purchase), the question
//   waits for the next return.
// - The store opened in the in-app browser instead (the system couldn't take
//   the link): the app never leaves, so it asks when that browser closes
//   (`browserClosed`).
// - «Después lo veo» puts it back once, for the next return (`laterFollowUp`).

import { useEffect } from "react";
import { AppState as RNAppState, type AppStateStatus } from "react-native";
import { holdMidTask } from "./mid-task";
import { createStore, useStore } from "./store";
import type { StoreId } from "./types";

export interface Handoff {
  /** Short store name ("Carrefour"). */
  short: string;
  /** Products we already know didn't go into the cart (not found at this store, Coto couldn't add, never tried). */
  missing: string[];
  /** Ingredient ids of `missing`, when known: their packs never reach the pantry (pantry.ts `carryOver`). */
  missingIds?: string[];
  /** Products Coto never got to try (the load stopped partway): also in `missing`. */
  left?: string[];
  /** The whole list as text, for «Copiar la lista». */
  listText: string;
  /** The plan whose list went to the store: «Sí, ya está» marks only that one. */
  planId?: string;
  /** When the store was opened (epoch ms). */
  at: number;
  /** «Después lo veo» already put it back once. */
  again?: boolean;
}

export interface Pending extends Handoff {
  /** The app went to the background after opening the store. */
  away: boolean;
}

/** Past this, coming back isn't "after loading the cart" any more. */
export const FOLLOW_UP_MAX_MS = 3 * 60 * 60 * 1000;
/** Back sooner than this, the person is only checking something (the list, a code): ask on the next return. Long enough to have seen the store's cart, so an empty one gets asked about. */
export const MIN_AWAY_MS = 30 * 1000;

/**
 * One app-state change for a pending handoff: going to the background marks it
 * away; coming back active after that asks (once) and clears it. A brief
 * "inactive" (the "Open in…?" alert, Control Center) changes nothing. Back too
 * soon, it waits for the next return; too late, it's forgotten.
 */
export function followUpStep(pending: Pending | null, state: AppStateStatus, now: number): { pending: Pending | null; ask: Handoff | null } {
  if (!pending) return { pending: null, ask: null };
  if (state === "background") return { pending: pending.away ? pending : { ...pending, away: true }, ask: null };
  if (state !== "active" || !pending.away) return { pending, ask: null };
  const since = now - pending.at;
  if (since > FOLLOW_UP_MAX_MS) return { pending: null, ask: null };
  if (since < MIN_AWAY_MS) return { pending: { ...pending, away: false }, ask: null };
  const { away: _, ...handoff } = pending;
  return { pending: null, ask: handoff };
}

/** After Coto's WebView closes: ask only if something went into the cart. */
export function askAfterCoto(result: { added: number } | null | undefined): boolean {
  return !!result && result.added > 0;
}

/** What didn't make it, without repeats (the sheet's "not found", what Coto failed to add, what it never tried). */
export function missingNames(...lists: readonly (readonly string[])[]): string[] {
  return [...new Set(lists.flat().filter(Boolean))];
}

// ---------------------------------------------------------------------------
// The pending handoff and the question on screen.

let pending: Pending | null = null;
const asking = createStore<Handoff | null>(null);
/** The in-app browser closed: the question waits for the handoff sheet to finish closing. */
let soon: ReturnType<typeof setTimeout> | undefined;
let release: (() => void) | null = null;

/** Hold OTA reloads off while there is something to ask (or it's on screen). */
function sync() {
  const busy = !!pending || !!asking.get();
  if (busy && !release) release = holdMidTask("handoff");
  else if (!busy && release) {
    release();
    release = null;
  }
}

/** The store was opened outside the app: ask when the person comes back. */
export function startHandoff(h: Omit<Handoff, "at">, now = Date.now()) {
  clearTimeout(soon);
  pending = { ...h, at: now, away: false };
  if (asking.get()) asking.set(null);
  sync();
}

/** The store didn't open after all: nothing to ask about. */
export function cancelHandoff() {
  clearTimeout(soon);
  pending = null;
  sync();
}

/**
 * The store opened in the in-app browser and it just closed: the app never went
 * to the background, so ask now (once the handoff sheet is out of the way).
 */
export function browserClosed(now = Date.now()) {
  const p = pending;
  if (!p) return;
  clearTimeout(soon);
  const { away: _, ...handoff } = p;
  if (now - p.at > FOLLOW_UP_MAX_MS) return cancelHandoff();
  soon = setTimeout(() => {
    if (pending !== p) return;
    pending = null;
    asking.set(handoff);
    sync();
  }, SETTLE_MS);
}

/** The question was answered. */
export function endFollowUp() {
  if (asking.get()) asking.set(null);
  sync();
}

/** «Después lo veo» (or the sheet closed without an answer): asked once more on the next return, within the same 3 h. */
export function laterFollowUp(h: Handoff | null = asking.get(), now = Date.now()) {
  if (asking.get()) asking.set(null);
  if (h && !h.again && now - h.at <= FOLLOW_UP_MAX_MS) pending = { ...h, again: true, away: false };
  sync();
}

/** The handoff being asked about, if any. */
export function currentFollowUp(): Handoff | null {
  return asking.get();
}

// ---------------------------------------------------------------------------
// What we already put in each store's cart, so sending the list again can deal with what it no longer has. A cart link
// can only add: the person has to take it out, and is told. Loading from inside the site (cencosud.ts) takes it out.
// In memory, like the question: it covers sending the list again while shopping, not a cart left for days.

const sent = new Map<StoreId, Map<string, SentProduct>>();

export interface SentProduct {
  sku: string;
  name: string;
  /** Cart units. */
  qty: number;
}

/** Past this, the cart was bought or is long forgotten: nothing in it is ours to mention. */
export const SENT_MAX_MS = 24 * 60 * 60 * 1000;
const sentAt = new Map<StoreId, number>();

function sentTo(store: StoreId, now: number): Map<string, SentProduct> | undefined {
  return now - (sentAt.get(store) ?? -Infinity) <= SENT_MAX_MS ? sent.get(store) : undefined;
}

/** The list was sent to the store's cart by its link, which only ever raises an amount. */
export function noteSent(store: StoreId, products: readonly SentProduct[], now = Date.now()) {
  const all = new Map(sentTo(store, now));
  for (const p of products) all.set(p.sku, { ...p, qty: Math.max(p.qty, all.get(p.sku)?.qty ?? 0) });
  sent.set(store, all);
  sentAt.set(store, now);
}

/** What the store's cart may hold of last time that the list no longer asks for: products that left it, or fewer of one. */
export function leftInCart(store: StoreId, products: readonly SentProduct[], now = Date.now()): string[] {
  const wanted = new Map(products.map((p) => [p.sku, p.qty]));
  return [...(sentTo(store, now)?.values() ?? [])].flatMap((p) => {
    const qty = wanted.get(p.sku);
    if (qty === undefined) return [p.name];
    return qty < p.qty ? [`${p.name} (ahora ${qty} en vez de ${p.qty})`] : [];
  });
}

/** The amounts we put in, per sku. */
export function sentAmounts(store: StoreId, now = Date.now()): Record<string, number> {
  return Object.fromEntries([...(sentTo(store, now) ?? [])].map(([sku, p]) => [sku, p.qty]));
}

/** The store's cart holds exactly this list now (loaded from inside its site, which replaces the last one). */
export function setSent(store: StoreId, products: readonly SentProduct[], now = Date.now()) {
  sent.delete(store);
  noteSent(store, products, now);
}

/** «Borrar mis datos» (and tests): nothing pending, nothing on screen, nothing held. */
export function resetFollowUp() {
  sent.clear();
  clearTimeout(soon);
  pending = null;
  asking.set(null);
  sync();
}

/** Feed an app-state change (exported for tests; the hook does it). */
export function onAppStateChange(state: AppStateStatus, now = Date.now()) {
  // A question nobody saw (Compras never came into view) doesn't outlive the handoff.
  const shown = asking.get();
  if (shown && now - shown.at > FOLLOW_UP_MAX_MS) asking.set(null);
  const next = followUpStep(pending, state, now);
  pending = next.pending;
  if (next.ask) asking.set(next.ask);
  sync();
}

/** Back in the app, the question waits this long: the handoff sheet dismissed in the background may still be finishing. */
export const SETTLE_MS = 600;

/** Mount where the handoff starts (Compras): the handoff to ask about, or null. */
export function useHandoffFollowUp(): Handoff | null {
  useEffect(() => {
    let settle: ReturnType<typeof setTimeout> | undefined;
    const sub = RNAppState.addEventListener("change", (st) => {
      clearTimeout(settle);
      if (st === "active") settle = setTimeout(() => onAppStateChange("active"), SETTLE_MS);
      else onAppStateChange(st);
    });
    return () => {
      clearTimeout(settle);
      sub.remove();
    };
  }, []);
  return useStore(asking, null);
}
