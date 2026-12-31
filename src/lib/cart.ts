// Cart resolution, on the phone: consolidated ingredient needs -> real
// products at one store, with live prices, alternatives and the checkout
// handoff. There is no server in between, so every request comes from the
// person's own device; a few guards keep one cart from hammering a store.

import { ingredientsById } from "./catalog";
import { estPrice } from "./estimates";
import { isCencosud } from "./stores/cencosud";
import { isPriceOld, isStoreId, productBySku, refreshProduct, searchStore } from "./stores";
import { rankProducts, unitsFor } from "./stores/match";
import type { StoreCartItem } from "./stores/site";
import type { StoreProduct } from "./stores/types";
import { isPrice, mapLimit } from "./stores/util";
import { buildVtexCartLink, isVtexStore } from "./stores/vtex";
import type { Allergen, StoreId } from "./types";

export interface CartRequest {
  store: StoreId;
  postalCode?: string;
  /** The household's restrictions: products that clearly break them are never picked. */
  avoid?: Allergen[];
  lines: { ingredientId: string; needed: number; preferredSku?: string }[];
}

export interface ResolvedLine {
  ingredientId: string;
  needed: number;
  status: "ok" | "not-found" | "error";
  product?: StoreProduct;
  qty?: number;
  cost?: number;
  covers?: number;
  alternatives?: { product: StoreProduct; qty: number; cost: number }[];
  /** Estimated cost when the store gave no usable product. */
  estCost?: number;
}

export interface CartResponse {
  store: StoreId;
  lines: ResolvedLine[];
  total: number;
  /** Lines priced with our estimate because the store had no match. */
  estimatedTotal: number;
  /** "link": VTEX deep link that fills the cart. "list": Coto, Jumbo, Disco and Vea, filled in-app from their own site (stores/site.ts). */
  handoff: { kind: "link"; url: string } | { kind: "list"; items: StoreCartItem[] };
  fetchedAt: string;
}

/** A week of meals never gets near it: a guard against a malformed request, not a product limit. */
export const MAX_CART_LINES = 80;
/**
 * Lines resolved at once, at most, per store. La Anónima serves a 1 MB page per search behind a firewall that blocks
 * an address asking too fast (stores/laanonima.ts): a cart there goes a little slower instead.
 */
const STORE_CONCURRENCY: Partial<Record<StoreId, number>> = { laanonima: 3 };

/** Consecutive failed store calls after which the rest of the request stops asking. */
const MAX_STORE_ERRORS = 2;

export interface ResolveOptions {
  /** Each line as soon as the store answers it (`index` into `input.lines`), so the list fills in instead of waiting for the slowest search. */
  onLine?: (line: ResolvedLine, index: number) => void;
  /** Lines resolved at once. Comparison carts use fewer so they never crowd out the main list. */
  concurrency?: number;
  /**
   * True once the caller gave up on this cart (cart-client's timeout): lines not started yet aren't
   * asked for, and the ones in progress ask no further search terms. A cart that already timed out
   * kept hammering the store in the background, on top of the retry asking the same lines again.
   */
  cancelled?: () => boolean;
}

/**
 * Our estimate for a line, same rounding as the planner's: weight-sold items by 100 g, the rest by
 * pack. What a line costs in the total while the store has no usable answer for it.
 */
export function estimateLineCost(ingredientId: string, needed: number): number | undefined {
  const ing = ingredientsById.get(ingredientId);
  if (!ing) return undefined;
  return ing.soldByWeight && ing.pack.unit === "g"
    ? Math.round((Math.ceil(needed / 100) * 100 * estPrice(ing)) / ing.pack.size)
    : Math.round(Math.max(1, Math.ceil(needed / ing.pack.size - 0.05)) * estPrice(ing));
}

export async function resolveCart(input: CartRequest, { onLine, concurrency = 6, cancelled }: ResolveOptions = {}): Promise<CartResponse> {
  if (!isStoreId(input.store) || !Array.isArray(input.lines)) throw new Error("Pedido inválido");
  const postalCode = input.postalCode && /^\d{4}$/.test(input.postalCode) ? input.postalCode : undefined;
  const avoid = Array.isArray(input.avoid) ? input.avoid.filter((a) => typeof a === "string") : undefined;
  const req: CartRequest = { ...input, postalCode, avoid };

  // Circuit breaker for this request: once the store fails twice in a row
  // (blocked, down, offline), stop asking it and price the rest with our estimate.
  let consecutiveErrors = 0;
  const ask = async <T>(call: () => Promise<T>): Promise<T> => {
    if (consecutiveErrors >= MAX_STORE_ERRORS) throw new Error("store-unavailable");
    try {
      const out = await call();
      consecutiveErrors = 0;
      return out;
    } catch (err) {
      consecutiveErrors++;
      throw err;
    }
  };

  const resolveLine = async (line: CartRequest["lines"][number], index: number): Promise<ResolvedLine> => {
    const ing = ingredientsById.get(line.ingredientId);
    if (!ing) return { ingredientId: line.ingredientId, needed: line.needed, status: "not-found" };
    const estCost = estimateLineCost(ing.id, line.needed)!;
    // Over the limit is our cap, not the store failing: it must not read as an outage or be retried.
    if (index >= MAX_CART_LINES) return { ingredientId: ing.id, needed: line.needed, status: "not-found", estCost };
    try {
      let ranked: ReturnType<typeof rankProducts> = [];
      for (const term of ing.searchTerms.slice(0, 3)) {
        if (cancelled?.()) throw new Error("cancelled");
        const products = await ask(() => searchStore(req.store, term, { postalCode: req.postalCode, limit: 16 }));
        ranked = rankProducts(ing, line.needed, products, term, req.avoid);
        if (ranked.length) break;
      }
      // A product picked by hand wins, also (above all) when the store's own search found nothing for the ingredient.
      if (line.preferredSku) {
        const i = ranked.findIndex((p) => p.product.skuId === line.preferredSku);
        if (i > 0) ranked = [ranked[i], ...ranked.slice(0, i), ...ranked.slice(i + 1)];
        if (i < 0) {
          // Picked from a manual search: trust the person's choice, just size the quantity.
          const chosen = await chosenProduct(req, line.preferredSku, ask);
          const u = chosen && isPrice(chosen.price) && unitsFor(chosen, ing, line.needed);
          if (chosen && u) ranked = [{ product: chosen, qty: u.qty, cost: u.qty * chosen.price, covers: u.covers, score: 1 }, ...ranked];
        }
      }
      if (!ranked.length) return { ingredientId: ing.id, needed: line.needed, status: "not-found", estCost };
      const [best, ...alts] = ranked;
      return {
        ingredientId: ing.id,
        needed: line.needed,
        status: "ok",
        product: best.product,
        qty: best.qty,
        cost: Math.round(best.cost),
        covers: best.covers,
        alternatives: alts.slice(0, 4).map((a) => ({ product: a.product, qty: a.qty, cost: Math.round(a.cost) })),
      };
    } catch {
      return { ingredientId: ing.id, needed: line.needed, status: "error", estCost };
    }
  };
  const lines = await mapLimit(req.lines, Math.min(concurrency, STORE_CONCURRENCY[req.store] ?? concurrency), async (line, index) => {
    // Given up on: no store call. The caller already counts it as failed.
    if (cancelled?.()) return { ingredientId: line.ingredientId, needed: line.needed, status: "error" as const, estCost: estimateLineCost(line.ingredientId, line.needed) };
    const out = await resolveLine(line, index);
    // A real answer that lands after the caller gave up still counts; a failure from stopping doesn't need telling.
    if (out.status !== "error" || !cancelled?.()) onLine?.(out, index);
    return out;
  });

  return { store: req.store, ...summarizeLines(req.store, lines), fetchedAt: new Date().toISOString() };
}

export interface StoreHealth {
  /** Most lines failed with an error (network, HTTP, timeout, the circuit breaker): the store is down or we're offline. */
  down: boolean;
  /** Lines the store failed on: priced with our estimate, retried soon (see cart-client). */
  errored: number;
  /** Lines the store answered without a usable product: it doesn't have them. */
  notFound: number;
}

/**
 * How the store answered a set of lines. An error is not an answer: when most
 * lines come back as errors, saying "Coto doesn't have these" would be wrong,
 * the store is unavailable.
 */
export function storeHealth(lines: readonly Pick<ResolvedLine, "status">[]): StoreHealth {
  const errored = lines.filter((l) => l.status === "error").length;
  const notFound = lines.filter((l) => l.status === "not-found").length;
  return { down: errored > 0 && errored * 2 > lines.length, errored, notFound };
}

/**
 * Totals and checkout handoff for a set of resolved lines. The phone also uses
 * it to rebuild a cart from lines it already knows (a line was removed: no
 * network needed).
 */
export function summarizeLines(store: StoreId, lines: ResolvedLine[]): Pick<CartResponse, "lines" | "total" | "estimatedTotal" | "handoff"> {
  const found = lines.filter((l) => l.status === "ok" && l.product);
  const total = found.reduce((s, l) => s + (l.cost ?? 0), 0);
  const estimatedTotal = lines.filter((l) => l.status !== "ok").reduce((s, l) => s + (l.estCost ?? 0), 0);

  // Two ingredients can land on the same product (lentejas and lentejas en lata): one item, both amounts.
  const items = mergeBySku(found);
  const handoff: CartResponse["handoff"] = isVtexStore(store) && !isCencosud(store)
    ? {
        kind: "link",
        url: buildVtexCartLink(
          store,
          items.map(({ product, qty }) => ({ skuId: product.skuId, qty, sellerId: product.sellerId })),
        ),
      }
    : {
        kind: "list",
        items: items.map(({ product, qty }) => ({
          skuId: product.skuId,
          productId: product.productId,
          sellerId: product.sellerId,
          qty,
          name: product.name,
          weighable: product.weighable,
          cartUnitSize: product.cartUnitSize,
        })),
      };
  return { lines, total, estimatedTotal, handoff };
}

/** Found lines as one entry per product (and seller), in the order they first appear, with their cart units added up. */
function mergeBySku(found: ResolvedLine[]): { product: StoreProduct; qty: number }[] {
  const bySku = new Map<string, { product: StoreProduct; qty: number }>();
  for (const l of found) {
    const key = `${l.product!.skuId}|${l.product!.sellerId ?? ""}`;
    const seen = bySku.get(key);
    if (seen) seen.qty += l.qty!;
    else bySku.set(key, { product: l.product!, qty: l.qty! });
  }
  return [...bySku.values()];
}

/**
 * The product behind a manual pick. Seen since this morning's repricing: as is.
 * Older, or only known from a past session (persisted): refreshed from the store
 * so price and stock are current; if the store no longer lists it under that
 * name we keep the saved one, and if it's now out of stock we drop the pick
 * (the sheet then says "No pudimos usar el que elegiste").
 */
async function chosenProduct(req: CartRequest, skuId: string, ask: <T>(call: () => Promise<T>) => Promise<T>): Promise<StoreProduct | undefined> {
  const known = productBySku(req.store, skuId);
  if (!known || !isPriceOld(req.store, skuId)) return known;
  try {
    const fresh = await ask(() => refreshProduct(req.store, known, { postalCode: req.postalCode }));
    if (!fresh) return known;
    return fresh.available && isPrice(fresh.price) ? fresh : undefined;
  } catch {
    return known;
  }
}
