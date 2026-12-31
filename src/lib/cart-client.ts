
// The cart on the phone: builds requests from the plan and the user's tweaks
// and resolves them against the store directly (resolveCart, no server).
// Answers are cached per LINE (store, postal code, allergens, ingredient,
// amount, chosen product), so the cart for any request is assembled from lines
// we already know: ticking "ya lo tengo" is just a smaller list and needs no
// network, and only lines we never resolved (a re-added one, a new quantity or
// product) are fetched. Lines stay on screen with their last known product
// while a fresh answer loads. Lines are kept in AsyncStorage so the last cart
// still shows offline. A line the store failed on (network, HTTP, timeout) is
// not an answer: it never replaces a real one and is asked again after
// ERROR_RETRY_MS, on the next focus or foreground (revalidateCarts).

import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useEffectEvent, useMemo, useSyncExternalStore } from "react";
import { AppState as RNAppState } from "react-native";
import { lastReprice } from "./calendar";
import { type EventProps, track } from "./analytics";
import { estimateLineCost, resolveCart, storeHealth, summarizeLines, type CartResponse, type ResolvedLine } from "./cart";
import type { AppState } from "./app-state";
import { choiceKey } from "./cart-tweaks";
import { ingredientsById } from "./catalog";
import { estimateFor } from "./derive";
import { cartTotal } from "./planner";
import { forget, persist, STORAGE_KEYS } from "./storage";
import { createStore } from "./store";
import { isWaiting } from "./stores/util";
import type { Allergen, CartLineEstimate, StoreId } from "./types";

export type { CartResponse, ResolvedLine };

export interface CartRequestBody {
  store: StoreId;
  postalCode?: string;
  avoid?: Allergen[];
  lines: { ingredientId: string; needed: number; preferredSku?: string }[];
}

type Entry =
  | { status: "loading"; promise: Promise<CartResponse> }
  | { status: "ok"; data: CartResponse; at: number }
  | { status: "error"; error: string; at: number };

interface CachedLine {
  line: ResolvedLine;
  at: number;
  /** In lastByIng: the signature it answered (same amount, same chosen product). */
  key?: string;
}

const entries = new Map<string, Entry>();
/** Resolved lines by signature (context + ingredient + amount + chosen product). */
const lineCache = new Map<string, CachedLine>();
/** The last line seen per context + ingredient, whatever its amount: what a row keeps showing while a new answer loads. */
const lastByIng = new Map<string, CachedLine>();
/** Request keys being force-refreshed (pull to refresh, retry) while their data stays visible. */
const refreshing = new Set<string>();
const CACHE_KEY = STORAGE_KEYS.carts;
/**
 * Fresh enough to skip a refetch, in memory and for lines saved by an earlier launch: past it a line
 * is asked again (it keeps showing meanwhile, stale, also offline). Shelf prices move daily, not hourly.
 */
export const FRESH_TTL = 8 * 3600_000;
/** An answer still stands: younger than FRESH_TTL and fetched after the last overnight repricing. */
export const isFreshAt = (at: number, now: number) => now - at < FRESH_TTL && at >= lastReprice(now);
/** A failed answer (a rejected fetch, or lines the store failed on) stands for this long; then those lines are asked again. */
export const ERROR_RETRY_MS = 30_000;
const MAX_LINES = 300;
const MAX_PERSISTED_LINES = 200;
const MAX_OK_ENTRIES = 12;
/** Lines arriving one by one repaint the list at most this often. */
const EMIT_EVERY_MS = 250;
/** Store calls at once for a comparison cart (the main list uses resolveCart's 6). */
const BACKGROUND_CONCURRENCY = 2;
/**
 * How long a cart may take before it counts as failed (its answered lines are kept). A comparison
 * cart asks a third as many at once, so a whole list (≈40 searches) takes longer than the main one.
 */
const TIMEOUT_MS = 25_000;
const BACKGROUND_TIMEOUT_MS = 60_000;
/** Line signatures some request is fetching right now (count of requests): not asked for again while they fill in. */
const inflight = new Map<string, number>();
/**
 * Line signatures not to ask for before `until`: a request gave up on them (our timeout: ERROR_RETRY_MS), or we are
 * waiting to ask the store (`wait`, see StoreWait). Whatever else changes: also a line whose last real answer is out
 * of date, which the error line can't replace (lineCache keeps the real answer, and the screen keeps showing its product).
 */
const held = new Map<string, { until: number; wait?: CartWait }>();
const holdOf = (k: string, now = Date.now()) => {
  const h = held.get(k);
  return h && isWaiting(h.until, now) ? h : undefined;
};
/** Why some prices are still to come without having failed: "turn", our own limit; "blocked", the store turned this phone away. */
export type CartWait = "turn" | "blocked";
let restored = false;
/** The saved lines loading at launch (not awaited by the splash): views wait for them instead of fetching lines about to be restored. */
let restoring: Promise<void> | null = null;
/** Bumped on every change of the caches above: what the hooks watch. */
const version = createStore(0);
/** Bumped by resetCartCache: answers to requests made before it are ignored. */
let generation = 0;
/**
 * Per context (store, postal code, allergens): bumped whenever its last-known lines (lastByIng) change.
 * `known` depends on this, not on `version`: an answer from another store (a comparison running behind
 * Semana) doesn't give the current store's `known` a new identity, so what memoizes on it stays put.
 */
const ctxVersion = new Map<string, number>();
let ctxSeq = 0;
const bumpContext = (ctx: string) => ctxVersion.set(ctx, ++ctxSeq);

function emit() {
  version.set((v) => v + 1);
}

let emitTimer: ReturnType<typeof setTimeout> | null = null;
function emitSoon() {
  emitTimer ??= setTimeout(() => {
    emitTimer = null;
    emit();
  }, EMIT_EVERY_MS);
}

/** Grams and millilitres ignore sub-unit noise; counted items keep decimals (1.04 u buys 1 pack, 1.4 u buys 2). */
function keyAmount(ingredientId: string, needed: number) {
  return ingredientsById.get(ingredientId)?.pack.unit === "u" ? Math.round(needed * 100) / 100 : Math.round(needed);
}

/** What the store's answer depends on besides the line itself. */
const contextKey = (req: Pick<CartRequestBody, "store" | "postalCode" | "avoid">) => JSON.stringify([req.store, req.postalCode ?? "", req.avoid ?? []]);
const lineKey = (ctx: string, l: CartRequestBody["lines"][number]) => JSON.stringify([ctx, l.ingredientId, keyAmount(l.ingredientId, l.needed), l.preferredSku ?? ""]);
const ingKey = (ctx: string, ingredientId: string) => `${ctx}|${ingredientId}`;

function remember(map: Map<string, CachedLine>, key: string, value: CachedLine, max: number) {
  map.delete(key); // re-insert so the oldest is the first
  map.set(key, value);
  if (map.size > max) map.delete(map.keys().next().value!);
}

/**
 * False once a line needs asking again: a store failure after ERROR_RETRY_MS, our own wait when it ends, an answer after FRESH_TTL or
 * from before this morning's repricing (shelf prices move; an app kept open for days must not show Monday's). It keeps showing meanwhile.
 */
const isCurrent = (c: CachedLine, now: number) => (c.line.wait ? isWaiting(c.line.wait.until, now) : c.line.status === "error" ? now - c.at < ERROR_RETRY_MS : isFreshAt(c.at, now));

/** The store said something about the line: it has it or it doesn't. Not a failure, nor one still to be asked for. */
const isAnswer = (l: ResolvedLine) => l.status === "ok" || l.status === "not-found";

/** Keep what the store answered for one requested line. A store error never replaces a real answer. */
function ingestLine(ctx: string, l: CartRequestBody["lines"][number], line: ResolvedLine, at = Date.now()) {
  if (line.ingredientId !== l.ingredientId) return;
  const lk = lineKey(ctx, l);
  const ik = ingKey(ctx, l.ingredientId);
  const failed = !isAnswer(line);
  if (line.wait) held.set(lk, { until: line.wait.until, wait: line.wait.blocked ? "blocked" : "turn" });
  else held.delete(lk);
  const last = lastByIng.get(ik);
  // Waiting to ask doesn't hide (nor drop from what's saved) the last answer for this same line, from an earlier launch: deriveCart shows it as old.
  if (line.wait && last?.key === lk && isAnswer(last.line)) remember(lineCache, lk, last, MAX_LINES);
  else if (!failed || !lineCache.get(lk) || !isAnswer(lineCache.get(lk)!.line)) remember(lineCache, lk, { line, at }, MAX_LINES);
  if (!failed || !last || !isAnswer(last.line)) {
    remember(lastByIng, ik, { line, at, key: lk }, MAX_LINES);
    bumpContext(ctx);
  }
}

/** Keep what a response taught us about each of the lines that were asked for. */
function ingest(req: CartRequestBody, data: CartResponse, at = Date.now()) {
  const byId = new Map(data.lines.map((l) => [l.ingredientId, l]));
  const ctx = contextKey(req);
  for (const l of req.lines) {
    const line = byId.get(l.ingredientId);
    if (line) ingestLine(ctx, l, line, at);
  }
}

/**
 * The cached answer for a request key, if it still stands. A failed one (a
 * rejected fetch, or one with lines the store failed on) stops counting after
 * ERROR_RETRY_MS, so those lines get asked again instead of sticking all session.
 */
function liveEntry(key: string, now = Date.now()): Entry | undefined {
  const e = entries.get(key);
  if (!e || e.status === "loading") return e;
  const live = e.status === "error" ? now - e.at < ERROR_RETRY_MS : e.data.lines.every((line) => isCurrent({ line, at: e.at }, now));
  return live ? e : undefined;
}

const isFailed = (l: ResolvedLine) => l.status === "error";

/**
 * «Probá de nuevo» on what failed: the lines of this request the store failed on or a timeout gave up on
 * (and the failed answers that hold them back) stop counting now, so the cart asks for those lines again
 * and only those. The rest of the list stays as it is: no full run, nothing else goes back to loading.
 * False when nothing of this request had failed.
 */
export function expireFailed(req: CartRequestBody): boolean {
  const ctx = contextKey(req);
  let any = false;
  for (const l of req.lines) {
    const k = lineKey(ctx, l);
    const h = held.get(k);
    if (h && !h.wait) {
      held.delete(k);
      any = true;
    }
    if (lineCache.get(k)?.line.status === "error") {
      lineCache.delete(k);
      any = true;
    }
  }
  const prefix = `${ctx.slice(0, -1)},`;
  for (const [k, e] of entries) {
    if (!k.startsWith(prefix) || e.status === "loading") continue;
    if (e.status === "error" || e.data.lines.some(isFailed)) {
      entries.delete(k);
      any = true;
    }
  }
  if (any) emit();
  return any;
}

/**
 * Re-check the carts on screen when the person comes back (app foreground,
 * Compras focused): lines the store failed on a while ago are fetched again.
 * Free when nothing failed.
 */
export function revalidateCarts() {
  const now = Date.now();
  const lineDue = [...lineCache.values()].some((c) => !isCurrent(c, now));
  let entryDue = false;
  for (const [k, e] of entries) {
    if (e.status === "loading" || liveEntry(k, now)) continue;
    entryDue = true;
    // An expired failure is just a missing answer; kept, it would make every focus look due forever.
    if (e.status === "error") entries.delete(k);
  }
  if (lineDue || entryDue) emit();
}

/** Load saved lines once at launch (root layout). Fresh ones count as hits; all of them can show while a new answer loads. */
export function restoreCarts(): Promise<void> {
  if (restored) return restoring ?? Promise.resolve();
  restored = true;
  restoring = loadSavedLines().finally(() => {
    restoring = null;
    emit();
  });
  return restoring;
}

async function loadSavedLines() {
  forget(STORAGE_KEYS.legacyCarts);
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    if (!raw) return;
    const saved: unknown = JSON.parse(raw);
    // A cache: anything an older bundle wrote that doesn't look right is simply dropped.
    if (!Array.isArray(saved)) throw new Error("cache de carritos inválido");
    for (const entry of saved) {
      const ok = parseSavedLine(entry);
      if (!ok) continue;
      const { key, ctx, id, at, line } = ok;
      if (isFreshAt(at, Date.now()) && !lineCache.has(key)) lineCache.set(key, { line, at });
      const prev = lastByIng.get(ingKey(ctx, id));
      if (!prev || prev.at < at) {
        lastByIng.set(ingKey(ctx, id), { line, at, key });
        bumpContext(ctx);
      }
    }
  } catch {
    forget(CACHE_KEY);
  }
}

const LINE_STATUS = new Set(["ok", "not-found", "error"]);
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** One saved [key, at, line] entry, checked: null when its shape isn't what this bundle reads. */
function parseSavedLine(entry: unknown): { key: string; ctx: string; id: string; at: number; line: ResolvedLine } | null {
  if (!Array.isArray(entry) || entry.length !== 3) return null;
  const [key, at, line] = entry as [unknown, unknown, unknown];
  if (typeof key !== "string" || !isNum(at) || typeof line !== "object" || line === null) return null;
  let parts: unknown;
  try {
    parts = JSON.parse(key);
  } catch {
    return null;
  }
  if (!Array.isArray(parts) || typeof parts[0] !== "string" || typeof parts[1] !== "string") return null;
  const l = line as Partial<ResolvedLine>;
  if (l.ingredientId !== parts[1] || !ingredientsById.has(l.ingredientId) || !LINE_STATUS.has(l.status as string)) return null;
  const p = l.product;
  if (p !== undefined && (typeof p !== "object" || p === null || typeof p.skuId !== "string" || typeof p.name !== "string" || !isNum(p.price))) return null;
  if (l.status === "ok" && !p) return null;
  return { key, ctx: parts[0], id: parts[1], at, line: l as ResolvedLine };
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;
function persistSoon() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    // Only answers are worth keeping.
    const out = [...lineCache.entries()].filter(([, c]) => isAnswer(c.line)).slice(-MAX_PERSISTED_LINES).map(([k, c]) => [k, c.at, c.line]);
    persist(CACHE_KEY, JSON.stringify(out));
  }, 800);
}

export function requestKey(req: CartRequestBody) {
  return JSON.stringify([req.store, req.postalCode ?? "", req.avoid ?? [], req.lines.map((l) => [l.ingredientId, keyAmount(l.ingredientId, l.needed), l.preferredSku ?? ""])]);
}

/**
 * A store that stays down is asked again every 30 s: «Store Fetch Failed» goes once per store, kind
 * and background in this window. Background (comparison carts) apart, so a failed prefetch never
 * hides, for 10 minutes, the failure of the cart the person is looking at.
 */
export const FETCH_FAILED_EVERY_MS = 10 * 60_000;
const fetchFailedAt = new Map<string, number>();

function reportFetchFailed(props: EventProps["Store Fetch Failed"]) {
  const key = `${props.store}:${props.kind}:${props.background}`;
  const now = Date.now();
  const last = fetchFailedAt.get(key);
  if (last !== undefined && now - last < FETCH_FAILED_EVERY_MS) return;
  fetchFailedAt.set(key, now);
  track("Store Fetch Failed", props);
}

/**
 * Resolve a cart, sharing in-flight requests and cached answers. Each line is kept (and shown)
 * as soon as the store answers it. `background`: fewer store calls at once (comparison carts).
 */
export function fetchCart(req: CartRequestBody, { force = false, background = false } = {}): Promise<CartResponse> {
  const key = requestKey(req);
  const hit = liveEntry(key);
  if (!force && hit?.status === "ok") return Promise.resolve(hit.data);
  if (!force && hit?.status === "loading") return hit.promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), background ? BACKGROUND_TIMEOUT_MS : TIMEOUT_MS);
  });
  const gen = generation;
  // Set when the request fails (our timeout): the store calls it hasn't started yet aren't made.
  let stopped = false;
  const ctx = contextKey(req);
  // Signatures still waiting on this request: in flight until answered (or the request ends).
  const waiting = new Set(req.lines.map((l) => lineKey(ctx, l)));
  for (const k of waiting) inflight.set(k, (inflight.get(k) ?? 0) + 1);
  const settle = (k: string) => {
    if (!waiting.delete(k) || gen !== generation) return;
    const n = (inflight.get(k) ?? 0) - 1;
    if (n > 0) inflight.set(k, n);
    else inflight.delete(k);
  };
  // Lines land in the cache (and on screen) as they are answered: a cart that runs past the timeout
  // keeps what it got (the rest is asked again as missing lines), and answers that arrive after it still count.
  const onLine = (line: ResolvedLine, index: number) => {
    const l = req.lines[index];
    if (!l || gen !== generation) return;
    ingestLine(ctx, l, line);
    settle(lineKey(ctx, l));
    persistSoon();
    emitSoon();
  };
  const cancelled = () => stopped || gen !== generation;
  const promise = Promise.race([resolveCart(req, { onLine, cancelled, concurrency: background ? BACKGROUND_CONCURRENCY : undefined }), timeout])
    .then((data) => {
      // Answered after "Borrar todo": don't bring the old cart back.
      if (gen !== generation) return data;
      const at = Date.now();
      // Supply health: one event per fetch that lost lines (the store down, or some lines failing).
      const health = storeHealth(data.lines);
      // The store turning this phone away is told once, by the request that met it; our own waits never are.
      const blocked = data.lines.some((l) => l.wait?.seen) ? data.lines.filter((l) => l.wait).length : 0;
      if (blocked) reportFetchFailed({ store: req.store, kind: "down", failed_lines: health.errored + blocked, lines: req.lines.length, background });
      else if (health.errored) reportFetchFailed({ store: req.store, kind: health.down ? "down" : "lines_failed", failed_lines: health.errored, lines: req.lines.length, background });
      entries.set(key, { status: "ok", data, at });
      ingest(req, data, at);
      trimEntries();
      refreshing.delete(key);
      persistSoon();
      emit();
      return data;
    })
    .catch((err: unknown) => {
      stopped = true;
      if (gen !== generation) throw err;
      const error = { status: "error" as const, error: err instanceof Error ? err.message : "error", at: Date.now() };
      entries.set(key, error);
      // The lines answered before the timeout are kept (and shown, and saved). The ones still unanswered
      // failed with this request, each on its own: a store error line (our estimate, "estimado" on screen)
      // that stands for ERROR_RETRY_MS like any other, and never replaces a real answer. Kept only on the
      // request key, they went back to «Cargando precio» (and were asked again at once, on top of this
      // run) as soon as the set of missing lines changed: a late answer, a swap, another screen.
      const rest = req.lines.filter((l) => waiting.has(lineKey(ctx, l)));
      reportFetchFailed({ store: req.store, kind: error.error === "timeout" ? "timeout" : "down", failed_lines: rest.length, lines: req.lines.length, background });
      for (const k of held.keys()) if (!holdOf(k, error.at)) held.delete(k);
      for (const l of rest) {
        ingestLine(ctx, l, { ingredientId: l.ingredientId, needed: l.needed, status: "error", estCost: estimateLineCost(l.ingredientId, l.needed) }, error.at);
        held.set(lineKey(ctx, l), { until: error.at + ERROR_RETRY_MS });
      }
      if (rest.length && rest.length < req.lines.length) entries.set(requestKey({ ...req, lines: rest }), error);
      persistSoon();
      refreshing.delete(key);
      emit();
      throw err;
    })
    .finally(() => {
      clearTimeout(timer);
      for (const k of [...waiting]) settle(k);
    });
  // A forced refresh keeps showing the lines we have (it only flags the key); a first load needs the loading entry.
  if (force) refreshing.add(key);
  else entries.set(key, { status: "loading", promise });
  emit();
  return promise;
}

function trimEntries() {
  const ok = [...entries.entries()].filter(([, e]) => e.status === "ok");
  for (const [k] of ok.slice(0, Math.max(0, ok.length - MAX_OK_ENTRIES))) entries.delete(k);
}

let foregroundSub: { remove: () => void } | null = null;

function subscribe(l: () => void) {
  // Back from the background (offline in the subway, the store came back): retry what failed.
  foregroundSub ??= RNAppState.addEventListener("change", (s) => {
    if (s === "active") revalidateCarts();
  });
  return version.subscribe(l);
}

export function buildRequest(state: AppState, store: StoreId = state.store): CartRequestBody | null {
  if (!state.plan) return null;
  const lines = estimateFor(state.plan, state.tweaks.pantry).map((l) => {
    const preferredSku = state.tweaks.productChoice[choiceKey(store, l.ingredientId)];
    // qtyOverride holds the amount (ingredient unit) the person asked for with the quantity stepper.
    const needed = state.tweaks.qtyOverride[l.ingredientId] ?? l.needed;
    return { ingredientId: l.ingredientId, needed: Math.round(needed * 100) / 100, ...(preferredSku ? { preferredSku } : {}) };
  });
  // A vegan household avoids egg and dairy in products too ("fideos al huevo"), a pescetarian or vegetarian one doesn't.
  const dietAvoid: Allergen[] = state.profile?.diet === "vegano" ? ["huevo", "lacteos"] : [];
  const all = [...new Set([...(state.profile?.avoidAllergens ?? []), ...dietAvoid])];
  const avoid = all.length ? all : undefined;
  const cp = state.profile?.postalCode;
  return { store, postalCode: cp && /^\d{4}$/.test(cp) ? cp : undefined, ...(avoid ? { avoid } : {}), lines };
}

/**
 * What the store cart buys per ingredient (the matched products' `covers`, in
 * the ingredient's unit), from the answers we already have for this state's
 * request. Lines without a current answer for the amount asked are left out:
 * the caller falls back to the estimate's packs.
 */
export function boughtByCart(state: AppState): Map<string, number> {
  const out = new Map<string, number>();
  const req = buildRequest(state);
  if (!req) return out;
  const ctx = contextKey(req);
  for (const l of req.lines) {
    const line = lineCache.get(lineKey(ctx, l))?.line;
    if (line?.status === "ok" && line.covers && line.covers >= l.needed) out.set(l.ingredientId, line.covers);
  }
  return out;
}

/** Live total including lines priced with our estimate. */
export function liveTotal(data: CartResponse) {
  return data.total + data.estimatedTotal;
}

export interface Derived {
  /** The cart for this request, built from the lines we know (null when we know none). */
  data: CartResponse | null;
  /** Requested lines with no up-to-date answer: the only ones that need the network. */
  missing: CartRequestBody["lines"];
  /** Of those, the ones we have never seen at all (no product to keep showing). */
  unknown: string[];
}

/**
 * Assemble the cart for a request from known lines, no network. A line whose
 * answer is current comes from the cache; one that isn't (new amount, new
 * product choice, never fetched) is `missing`, and shows its last known answer
 * if there is one.
 */
export function deriveCart(req: CartRequestBody): Derived {
  const ctx = contextKey(req);
  const lines: ResolvedLine[] = [];
  const missing: CartRequestBody["lines"] = [];
  const unknown: string[] = [];
  let oldest = Infinity;
  const now = Date.now();
  for (const l of req.lines) {
    const fresh = lineCache.get(lineKey(ctx, l));
    // A store error stands for ERROR_RETRY_MS; after that the line is missing again (and keeps showing meanwhile).
    if (fresh && isCurrent(fresh, now)) {
      lines.push(fresh.line);
      oldest = Math.min(oldest, fresh.at);
      continue;
    }
    missing.push(l);
    const last = lastByIng.get(ingKey(ctx, l.ingredientId));
    if (last) {
      lines.push(last.line);
      oldest = Math.min(oldest, last.at);
    } else unknown.push(l.ingredientId);
  }
  if (!lines.length) return { data: null, missing, unknown };
  const data: CartResponse = { store: req.store, ...summarizeLines(req.store, lines), fetchedAt: new Date(oldest).toISOString() };
  return { data, missing, unknown };
}

/**
 * Lines of this request the store answered (found or not, not failed) at or after `since`: whether it is
 * responding at all, while the rest of the cart still fills in.
 */
export function answeredSince(req: CartRequestBody, since: number): number {
  const ctx = contextKey(req);
  let n = 0;
  for (const l of req.lines) {
    const c = lineCache.get(lineKey(ctx, l));
    if (c && c.at >= since && isAnswer(c.line)) n++;
  }
  return n;
}

/** The last answer for one ingredient at this request's store (even one ticked "ya lo tengo", which isn't in the request). */
export function knownLine(req: Pick<CartRequestBody, "store" | "postalCode" | "avoid">, ingredientId: string): ResolvedLine | undefined {
  return lastByIng.get(ingKey(contextKey(req), ingredientId))?.line;
}

/** knownLine for one context, as one function per version of that context (see ctxVersion). */
const knownFns = new Map<string, { v: number; fn: (ingredientId: string) => ResolvedLine | undefined }>();

function knownFor(ctx: string): (ingredientId: string) => ResolvedLine | undefined {
  const v = ctxVersion.get(ctx) ?? 0;
  const hit = knownFns.get(ctx);
  if (hit && hit.v === v) return hit.fn;
  const fn = (ingredientId: string) => lastByIng.get(ingKey(ctx, ingredientId))?.line;
  knownFns.set(ctx, { v, fn });
  return fn;
}

/** Forget everything in memory ("Borrar todo", tests): cached lines, answers in flight and the pending write. */
export function resetCartCache() {
  generation++;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = null;
  if (emitTimer) clearTimeout(emitTimer);
  emitTimer = null;
  inflight.clear();
  held.clear();
  entries.clear();
  lineCache.clear();
  lastByIng.clear();
  // Every context's known lines are gone: each gets a new `known` (the map isn't cleared, so a version never repeats).
  for (const ctx of ctxVersion.keys()) bumpContext(ctx);
  knownFns.clear();
  refreshing.clear();
  lastData.clear();
  restored = false;
  restoring = null;
  version.set((v) => v + 1);
}

export interface CartView {
  request: CartRequestBody | null;
  estimate: CartLineEstimate[];
  estimateTotal: number;
  /** The cart for this request, built from every line we know (some may be stale while `pending`). Null until we know any. */
  data: CartResponse | null;
  status: "idle" | "loading" | "ok" | "error";
  /** True while showing answers that may be out of date because the new ones are loading or failed (offline). */
  stale: boolean;
  /** Ingredient ids whose answer is being fetched right now (re-added, new quantity or product): their price shows as loading, nothing else does. */
  pending: ReadonlySet<string>;
  /** Everything is being re-fetched (pull to refresh, retry) while the previous answer stays on screen. */
  refreshing: boolean;
  /** Last known answer for any ingredient of this plan at this store, including ones ticked "ya lo tengo". */
  known: (ingredientId: string) => ResolvedLine | undefined;
  total: number;
  isLive: boolean;
  /**
   * Part of `total` is our estimate, not this store's current price: a line it hasn't answered (or
   * answered for another amount, or long ago) or one it failed on. Semana and Compras say "estimado"
   * then, and show the store's figure once every price is in.
   */
  estimated: boolean;
  /** Some prices haven't failed: we are waiting to ask for them (they come on their own). */
  wait: CartWait | null;
  /** Asks for the whole list again (pull to refresh, a refresh that failed offline), keeping it on screen meanwhile. */
  retry: () => void;
  /** «Probá de nuevo» on failed prices: asks again for those lines only (expireFailed); the whole list if none had failed. */
  retryFailed: () => void;
}

const NONE: ReadonlySet<string> = new Set();

export interface CartState {
  derived: Derived | null;
  /** The sub-request for the lines we don't know (null when we know them all). */
  missingReq: CartRequestBody | null;
  missingKey: string | null;
  status: CartView["status"];
  /** Everything is re-fetching while the previous answer stays on screen. */
  reloading: boolean;
  /** Ingredient ids whose own price is loading. */
  pending: string[];
  /** The saved lines are still loading at launch: nothing is fetched until they are in (they may be all we need). */
  waiting: boolean;
  /** Why some lines are waiting to be asked for, and when the first of them can be. */
  wait: CartWait | null;
  wakeAt: number | null;
  /** Last known answer per ingredient at this request's store (see knownLine): a new function only when that store's known lines change. */
  known: (ingredientId: string) => ResolvedLine | undefined;
}

const NOTHING_KNOWN = () => undefined;

/**
 * The last cart assembled per request key. A new one with the same line objects is the same
 * cart: callers get the previous object, so the list doesn't re-render for other stores' answers.
 */
const lastData = new Map<string, CartResponse>();
const MAX_KEPT = 12;

function stableDerived(key: string, derived: Derived): Derived {
  const next = derived.data;
  const prev = lastData.get(key);
  if (next && prev && prev.store === next.store && prev.fetchedAt === next.fetchedAt && prev.lines.length === next.lines.length && prev.lines.every((l, i) => l === next.lines[i])) {
    return { ...derived, data: prev };
  }
  if (next) {
    lastData.delete(key);
    lastData.set(key, next);
    if (lastData.size > MAX_KEPT) lastData.delete(lastData.keys().next().value!);
  }
  return derived;
}

/**
 * What a request looks like right now, from what we know and what is in flight. Pure over the module's caches,
 * so `_version` (the caches' version, see `version`) is what tells a memoized call they changed: useCart passes
 * it. The React Compiler (on in app.json, so in every build) memoizes a call on its arguments only and drops a
 * useMemo dependency the callback doesn't read; without it the cart never saw the store's answers.
 */
export function cartState(request: CartRequestBody | null, enabled = true, _version = version.get()): CartState {
  const waiting = restoring !== null;
  const key = request && request.lines.length ? requestKey(request) : null;
  if (!request || !key) return { derived: null, missingReq: null, missingKey: null, status: "idle", reloading: false, pending: [], waiting, wait: null, wakeAt: null, known: NOTHING_KNOWN };
  const derived = stableDerived(key, deriveCart(request));
  // Lines a request is already fetching (a cart filling in line by line) aren't asked for again, nor lines a
  // request gave up on less than ERROR_RETRY_MS ago (they show their last answer, or our estimate, meanwhile).
  const ctx = contextKey(request);
  const now = Date.now();
  const free = derived.missing.filter((l) => !holdOf(lineKey(ctx, l), now));
  const toFetch = free.filter((l) => !inflight.has(lineKey(ctx, l)));
  const loadingIds = free.map((l) => l.ingredientId);
  let wait: CartWait | null = null;
  let wakeAt: number | null = null;
  for (const l of request.lines) {
    const k = lineKey(ctx, l);
    const h = holdOf(k, now);
    const known = lineCache.get(k);
    if (!h?.wait || (known && isAnswer(known.line) && isCurrent(known, now))) continue;
    if (wait !== "blocked") wait = h.wait;
    wakeAt = Math.min(wakeAt ?? Infinity, h.until);
  }
  const missingReq = toFetch.length ? { ...request, lines: toFetch } : null;
  const missingKey = missingReq ? requestKey(missingReq) : null;
  const isRefreshing = refreshing.has(key);
  const settled = missingKey ? liveEntry(missingKey) : undefined;
  let status: CartView["status"];
  if (isRefreshing) status = "loading";
  else if (missingKey) status = settled?.status === "error" ? "error" : settled?.status === "ok" ? "ok" : enabled ? "loading" : "idle";
  // Nothing to ask: missing lines are on their way, failed a moment ago (a failure) or only waiting (settled for now).
  else if (derived.missing.length) status = loadingIds.length ? "loading" : derived.missing.every((l) => holdOf(lineKey(ctx, l), now)?.wait) ? "ok" : "error";
  else status = liveEntry(key)?.status === "error" ? "error" : "ok";
  // A refresh of everything (pull to refresh, retry, or answers all out of date) is a proper loading state; one line's change is not.
  const reloading = status === "loading" && !!derived.data && (isRefreshing || derived.missing.length === request.lines.length);
  const pending = status === "loading" && !reloading ? loadingIds : [];
  return { derived, missingReq, missingKey, status, reloading, pending, waiting, wait, wakeAt, known: knownFor(ctx) };
}

/**
 * The cart for one store, kept in sync with the plan and tweaks.
 * `enabled: false` shows what we know without hitting the network.
 */
export function useCart(state: AppState | null, store?: StoreId, { enabled = true, debounceMs = 300, background = false } = {}): CartView {
  const activeStore = store ?? state?.store ?? "coto";
  const request = useMemo(() => (state ? buildRequest(state, activeStore) : null), [state, activeStore]);
  const ver = useSyncExternalStore(subscribe, version.get, () => 0);

  // `ver` goes in as an argument, not only as a dependency: see cartState.
  const { derived, missingReq, missingKey, status, reloading, pending: pendingIds, waiting, wait, wakeAt, known } = useMemo(() => cartState(request, enabled, ver), [request, enabled, ver]);

  // Fetch only the lines we don't know. A first load has nothing on screen to protect, so it goes right away;
  // later changes wait a beat so toggling several lines fires one request.
  const hasData = !!derived?.data;
  // Reads the latest render's sub-request when the timer fires. A failure is recorded in the cache (status "error").
  const fetchMissing = useEffectEvent((key: string) => {
    if (missingReq && !liveEntry(key)) fetchCart(missingReq, { background }).catch(() => {});
  });
  // `status` re-runs it when a failed answer expires (the same lines go from "error" back to "loading").
  // Nothing is fetched while the saved lines are still loading at launch (`waiting`, from cartState: a module
  // variable read here would be a constant to the React Compiler, and the effect would never re-run once they are in).
  useEffect(() => {
    if (!enabled || waiting || !missingKey || liveEntry(missingKey)) return;
    const t = setTimeout(() => fetchMissing(missingKey), hasData ? debounceMs : 0);
    return () => clearTimeout(t);
  }, [enabled, waiting, missingKey, hasData, debounceMs, status]);

  // Failed lines are asked again after ERROR_RETRY_MS even if the person just stays on the screen
  // (focus and foreground also revalidate). Re-armed on every change, so it never fires early.
  const hasFailures = status === "error" || !!derived?.data?.lines.some(isFailed);
  useEffect(() => {
    if (!enabled || !hasFailures) return;
    const t = setTimeout(revalidateCarts, ERROR_RETRY_MS + 100);
    return () => clearTimeout(t);
  }, [enabled, hasFailures, ver]);

  // Lines that wait are asked for once, when they can be: `emit` makes them missing again (and re-arms this if they still wait).
  useEffect(() => {
    if (!enabled || wakeAt === null) return;
    const t = setTimeout(emit, Math.max(0, wakeAt - Date.now()) + 100);
    return () => clearTimeout(t);
  }, [enabled, wakeAt, ver]);

  const estimate = useMemo(() => (state?.plan ? estimateFor(state.plan, state.tweaks.pantry) : []), [state]);
  const estTotal = cartTotal(estimate);

  const data = derived?.data ?? null;

  const stale = (status === "loading" || status === "error") && !!data;
  const pending = useMemo<ReadonlySet<string>>(() => (pendingIds.length ? new Set(pendingIds) : NONE), [pendingIds]);

  // A line we've never seen is priced with our estimate until the store answers.
  const unseen = new Set(derived?.unknown);
  const extra = unseen.size ? cartTotal(estimate.filter((e) => unseen.has(e.ingredientId))) : 0;

  const estimated = !data || unseen.size > 0 || !!derived?.missing.length || data.lines.some((l) => !isAnswer(l));

  const retry = useCallback(() => {
    if (request && request.lines.length) fetchCart(request, { force: true }).catch(() => {});
  }, [request]);
  const retryFailed = useCallback(() => {
    if (request && request.lines.length && !expireFailed(request)) fetchCart(request, { force: true }).catch(() => {});
  }, [request]);

  return {
    request,
    estimate,
    estimateTotal: estTotal,
    data,
    status,
    stale,
    pending,
    refreshing: reloading,
    known,
    total: data ? liveTotal(data) + extra : estTotal,
    isLive: !!data,
    estimated,
    wait,
    retry,
    retryFailed,
  };
}

/** Text version of the list, for WhatsApp or the clipboard. `extras`: what was added by hand, which has no price. */
export function listAsText(
  storeName: string,
  groups: { label: string; items: { name: string; detail: string; price?: number }[] }[],
  total: number,
  formatArs: (n: number) => string,
  extras: readonly string[] = [],
) {
  const out = [`Lista de compras · Qué Como · ${storeName}`, ""];
  for (const g of groups) {
    if (!g.items.length) continue;
    out.push(g.label.toUpperCase());
    for (const it of g.items) out.push(`- ${it.name}${it.detail ? ` (${it.detail})` : ""}${it.price ? ` · ${formatArs(it.price)}` : ""}`);
    out.push("");
  }
  if (extras.length) out.push("OTRAS COSAS", ...extras.map((name) => `- ${name}`), "");
  if (!extras.length) out.push(`Total aproximado: ${formatArs(total)}`);
  else if (groups.some((g) => g.items.length)) out.push(`Total aproximado, sin las otras cosas: ${formatArs(total)}`);
  return out.join("\n").trimEnd();
}
