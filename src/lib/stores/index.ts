import AsyncStorage from "@react-native-async-storage/async-storage";
import { lastReprice } from "../calendar";
import { forget, persist, STORAGE_KEYS } from "../storage";
import type { StoreId } from "../types";
import { cencosudSite, isCencosud } from "./cencosud";
import { COTO_SITE, searchCoto } from "./coto";
import type { StoreSite } from "./site";
import type { SearchOptions, StoreInfo, StoreProduct } from "./types";
import { TtlCache } from "./util";
import { isVtexStore, searchVtex, VTEX_STORES } from "./vtex";
import { endLaAnonimaPause, LA_ANONIMA_HOST, laAnonimaSite, resetLaAnonimaLimit, searchLaAnonima } from "./laanonima";

export const STORES: StoreInfo[] = [
  { id: "coto", name: "Coto Digital", handoff: "list", host: "www.coto.com.ar", color: "#e30613" },
  { id: "carrefour", name: "Carrefour", handoff: "link", host: VTEX_STORES.carrefour.host, color: "#1e4b9b" },
  { id: "dia", name: "Día", handoff: "link", host: VTEX_STORES.dia.host, color: "#e2001a" },
  { id: "jumbo", name: "Jumbo", handoff: "list", host: VTEX_STORES.jumbo.host, color: "#0a7d3b" },
  { id: "disco", name: "Disco", handoff: "list", host: VTEX_STORES.disco.host, color: "#d52b1e" },
  { id: "vea", name: "Vea", handoff: "list", host: VTEX_STORES.vea.host, color: "#e4002b" },
  { id: "changomas", name: "ChangoMás", handoff: "link", host: VTEX_STORES.changomas.host, color: "#00843d" },
  { id: "laanonima", name: "La Anónima", handoff: "list", host: LA_ANONIMA_HOST, color: "#034d8e" },
];

export const storeInfo = (id: StoreId) => STORES.find((s) => s.id === id)!;
/** The person asks a store that turned this phone away to be tried now. */
export function tryAgainNow(id: StoreId) {
  if (id === "laanonima") endLaAnonimaPause();
}
export const isStoreId = (id: unknown): id is StoreId => STORES.some((s) => s.id === id);

/**
 * The site to load the cart in, for stores that have no cart link (`handoff: "list"`). `where`: La Anónima's prices
 * are per branch, and its site is set to the one of the person's postal code (laAnonimaSite).
 */
export function siteFor(id: StoreId, where: { postalCode?: string; laAnonimaSells?: boolean } = {}): StoreSite | null {
  if (id === "coto") return COTO_SITE;
  if (isCencosud(id)) return cencosudSite(id);
  if (id === "laanonima") return laAnonimaSite(where.postalCode, where.laAnonimaSells);
  return null;
}

// Per-device, in-memory (see TtlCache): search answers and every product shown
// this session, so a choice made from a manual search can be honored later.
const cache = new TtlCache<StoreProduct[]>(6 * 3600_000);
const seen = new TtlCache<ChosenEntry>(12 * 3600_000, 20_000);

// ---------------------------------------------------------------------------
// Chosen products, persisted: `seen` dies with the app process, so without
// this a product picked from a manual search would be lost after a restart.
// Products the person picks are also kept in AsyncStorage, loaded once
// at launch with restoreChosenProducts(), and productBySku() falls back to them.

const CHOSEN_KEY = STORAGE_KEYS.chosenProducts;
const CHOSEN_MAX = 200;
/** Older picks are dropped: the product (and its price) has likely changed. */
const CHOSEN_TTL = 90 * 24 * 3600_000;

interface ChosenEntry {
  p: StoreProduct;
  at: number;
}

// Insertion order = recency (re-picking moves a product to the end).
const chosen = new Map<string, ChosenEntry>();
let chosenRestored = false;
let persistTimer: ReturnType<typeof setTimeout> | undefined;

const skuKey = (store: StoreId, skuId: string) => `${store}|${skuId}`;

/** Load the persisted picks once at launch (root layout, next to restoreCarts). Never throws. */
export async function restoreChosenProducts(): Promise<void> {
  if (chosenRestored) return;
  chosenRestored = true;
  try {
    const raw = await AsyncStorage.getItem(CHOSEN_KEY);
    if (!raw) return;
    const saved: unknown = JSON.parse(raw);
    if (typeof saved !== "object" || saved === null || Array.isArray(saved)) throw new Error("productos elegidos inválidos");
    const now = Date.now();
    for (const [k, e] of Object.entries(saved as Record<string, Partial<ChosenEntry> | null>)) {
      const p = e?.p;
      // A cache of picks: entries an older bundle wrote in another shape are dropped.
      if (!p || typeof p.skuId !== "string" || typeof p.name !== "string" || !isStoreId(p.store) || typeof p.price !== "number" || !Number.isFinite(p.price)) continue;
      if (typeof e.at !== "number" || now - e.at > CHOSEN_TTL || k !== skuKey(p.store, p.skuId)) continue;
      // Picks made before the restore finished are newer: keep them.
      if (!chosen.has(k)) chosen.set(k, { p, at: e.at });
    }
  } catch {
    forget(CHOSEN_KEY);
  }
}

/** Forget every search answer, shown product and pick held in memory ("Borrar todo"), and drop the pending write. */
export function clearStoreCaches() {
  cache.clear();
  seen.clear();
  chosen.clear();
  resetLaAnonimaLimit();
  clearTimeout(persistTimer);
  persistTimer = undefined;
}

function persistChosen() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persist(CHOSEN_KEY, JSON.stringify(Object.fromEntries(chosen)));
  }, 300);
}

/** Remember a product the person picked (from the alternatives or a manual search) across restarts. */
export function rememberChosenProduct(product: StoreProduct) {
  const k = skuKey(product.store, product.skuId);
  seen.set(k, { p: product, at: Date.now() });
  chosen.delete(k);
  chosen.set(k, { p: product, at: Date.now() });
  while (chosen.size > CHOSEN_MAX) chosen.delete(chosen.keys().next().value as string);
  persistChosen();
}

/** A product we showed this session, or one the person picked before (persisted). */
export function productBySku(store: StoreId, skuId: string): StoreProduct | undefined {
  return (seen.get(skuKey(store, skuId)) ?? chosen.get(skuKey(store, skuId)))?.p;
}

/** True when the price productBySku has may be old: the product is from a past session, or was last seen before this morning's repricing. */
export function isPriceOld(store: StoreId, skuId: string): boolean {
  const last = seen.get(skuKey(store, skuId));
  return last ? last.at < lastReprice(Date.now()) : chosen.has(skuKey(store, skuId));
}

/**
 * Fresh data for a product we only know from a past session: search the store
 * for its name and take the same SKU. Returns null when the store doesn't list
 * it under that name anymore; throws when the store fails.
 */
export async function refreshProduct(store: StoreId, product: StoreProduct, opts: SearchOptions = {}): Promise<StoreProduct | null> {
  const results = await searchStore(store, product.name, { ...opts, limit: 12 });
  const fresh = results.find((p) => p.skuId === product.skuId) ?? null;
  const k = skuKey(store, product.skuId);
  if (fresh && chosen.has(k)) {
    chosen.set(k, { p: fresh, at: chosen.get(k)!.at });
    persistChosen();
  }
  return fresh;
}

// Searches on the wire, so two carts asking for the same term at once (the week's total and
// the Compras list, a refresh over a first load) share one request and one JSON parse.
// Safe to share because no caller can cancel it: SearchOptions carries no AbortSignal, and the
// only abort is getJson's own 12 s timeout, a failure every caller of that search should see.
// If a per-caller signal is ever added, don't pass it to the shared fetch: race it per caller.
const inflight = new Map<string, Promise<StoreProduct[]>>();

export async function searchStore(store: StoreId, query: string, opts: SearchOptions = {}): Promise<StoreProduct[]> {
  // An answer from before this morning's repricing must not come back as today's price.
  const key = `${store}|${query.toLowerCase()}|${opts.postalCode ?? ""}|${opts.branch ?? ""}|${opts.limit ?? 8}|${lastReprice(Date.now())}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const pending = inflight.get(key);
  if (pending) return pending;
  const request = (async () => {
    const results =
      store === "coto"
        ? await searchCoto(query, opts)
        : store === "laanonima"
          ? await searchLaAnonima(query, opts)
          : isVtexStore(store)
            ? await searchVtex(store, query, opts)
            : [];
    cache.set(key, results);
    for (const p of results) seen.set(skuKey(store, p.skuId), { p, at: Date.now() });
    return results;
  })();
  inflight.set(key, request);
  try {
    return await request;
  } finally {
    inflight.delete(key);
  }
}

export type { StoreProduct } from "./types";
