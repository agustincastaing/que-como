
// Small session-only UI stores: toasts, "recién cambiada" marks, the swap
// history of each slot and the stores compared on demand. Nothing here needs to survive a reload.

import { createStore, useStore } from "./store";
import type { StoreId } from "./types";

// --- Toasts ----------------------------------------------------------------

export interface Toast {
  id: number;
  message: string;
  action?: { label: string; onClick: () => void };
}

const toasts = createStore<Toast[]>([]);
let toastId = 0;

export function showToast(message: string, action?: Toast["action"]) {
  const id = ++toastId;
  toasts.set([{ id, message, action }]);
  return id;
}

export function dismissToast(id: number) {
  toasts.set((ts) => ts.filter((t) => t.id !== id));
}

export function clearToasts() {
  if (toasts.get().length) toasts.set([]);
}

const NO_TOASTS: Toast[] = [];
export const useToasts = () => useStore(toasts, NO_TOASTS);

// --- Fresh marks (rim until seen) -------------------------------------------

const fresh = createStore<string[]>([]);
const NO_FRESH: string[] = [];

export function markFresh(key: string) {
  fresh.set((f) => (f.includes(key) ? f : [...f, key]));
}
export function clearFresh(key: string) {
  fresh.set((f) => f.filter((k) => k !== key));
}
export const useFresh = () => useStore(fresh, NO_FRESH);

// --- Swap history per slot ("Antes:") ---------------------------------------

const history = createStore<Record<string, string[]>>({});
const NO_HISTORY: Record<string, string[]> = {};

export function pushHistory(slot: string, recipeId: string) {
  history.set((h) => ({ ...h, [slot]: [recipeId, ...(h[slot] ?? []).filter((r) => r !== recipeId)].slice(0, 4) }));
}
export function clearHistory() {
  history.set({});
}
export const useSwapHistory = () => useStore(history, NO_HISTORY);

// --- Stores compared on demand («Cambiar de súper» › Comparar) ----------------
// The two default comparisons run on their own (cart-compare.ts); these are the ones the person asked for.
// Their prices stay in the cart cache (8 h, also saved), so a relaunch still shows them without asking.

const compareAsked = createStore<StoreId[]>([]);
const NO_STORES: StoreId[] = [];

export function askCompare(id: StoreId) {
  compareAsked.set((ids) => (ids.includes(id) ? ids : [...ids, id]));
}
export function clearCompareAsked() {
  compareAsked.set([]);
}
export const useCompareAsked = () => useStore(compareAsked, NO_STORES);

// --- A new week, served -------------------------------------------------------
// What creates a plan (armando, a rebuilt week, the next one, a repeat) marks it; the next time
// Semana shows that plan its days set down in order, once. Launching with a plan, coming back to
// the tab or swapping one dish never marks anything. A store, not a bare variable: render reads it
// through useServing (the React Compiler would cache a plain call), and consuming it re-renders.

export interface Serving {
  planId: string;
  /** No thud of its own: the caller already gave the outcome's haptic (armando's success). */
  quiet: boolean;
}

const serving = createStore<Serving | null>(null);

export function serveWeek(planId: string, opts: { quiet?: boolean } = {}) {
  serving.set({ planId, quiet: !!opts.quiet });
}

/** Is `planId` the week waiting to be served? */
export function servingFor(planId: string): Serving | null {
  const s = serving.get();
  return s?.planId === planId ? s : null;
}

/** Consumes the mark (after the first render that showed it). */
export function takeServing(planId: string): Serving | null {
  const s = servingFor(planId);
  if (s) serving.set(null);
  return s;
}

export const useServing = () => useStore(serving);
