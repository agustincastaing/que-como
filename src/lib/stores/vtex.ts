// VTEX chains (Carrefour, Jumbo, Disco, Vea, Día, ChangoMás): public
// Intelligent Search for products, anonymous cart deep link for the handoff.
// See docs/DATA-SOURCES.md.

import type { StoreId } from "../types";
import type { SearchOptions, StoreProduct } from "./types";
import { asArray, isRecord } from "../guards";
import { getJson, idOf, isPrice, normalizeEach, parseContent, round2, storeUrl, textOf, TtlCache, unitPriceFrom } from "./util";

export const VTEX_STORES = {
  carrefour: { host: "www.carrefour.com.ar", sc: 1 },
  jumbo: { host: "www.jumbo.com.ar", sc: 32 },
  disco: { host: "www.disco.com.ar", sc: 33 },
  vea: { host: "www.vea.com.ar", sc: 34 },
  dia: { host: "diaonline.supermercadosdia.com.ar", sc: 1 },
  changomas: { host: "www.masonline.com.ar", sc: 1 },
} as const satisfies Partial<Record<StoreId, { host: string; sc: number }>>;

export type VtexStoreId = keyof typeof VTEX_STORES;

export function isVtexStore(s: StoreId): s is VtexStoreId {
  return s in VTEX_STORES;
}

const regionCache = new TtlCache<string | null>(24 * 3600_000);
/**
 * A failed lookup is remembered for a few minutes only: long enough that a cart's searches don't each
 * wait on an endpoint that is down, short enough that prices go back to the person's region soon.
 */
const REGION_RETRY_MS = 5 * 60_000;
const regionFailed = new TtlCache<true>(REGION_RETRY_MS);

async function regionId(store: VtexStoreId, postalCode: string): Promise<string | null> {
  const key = `${store}:${postalCode}`;
  const cached = regionCache.get(key);
  if (cached !== undefined) return cached;
  if (regionFailed.get(key)) return null;
  const { host, sc } = VTEX_STORES[store];
  try {
    const regions = await getJson<{ id: string }[]>(
      `https://${host}/api/checkout/pub/regions?country=ARG&postalCode=${encodeURIComponent(postalCode)}&sc=${sc}`,
    );
    const id = (Array.isArray(regions) && textOf(regions[0]?.id)) || null;
    // "No region for this postal code" is an answer worth keeping; a failed call is not.
    regionCache.set(key, id);
    return id;
  } catch {
    // These searches go out with the national prices; the lookup is tried again after REGION_RETRY_MS.
    regionFailed.set(key, true);
    return null;
  }
}

interface VtexOffer {
  Price: number;
  ListPrice?: number;
  PriceWithoutDiscount?: number;
  AvailableQuantity?: number;
  teasers?: { name?: string }[];
  discountHighlights?: { name?: string }[];
}
interface VtexProduct {
  productId: string;
  productName: string;
  brand?: string;
  link?: string;
  linkText?: string;
  categories?: string[];
  items: {
    itemId: string;
    ean?: string;
    measurementUnit?: string;
    unitMultiplier?: number;
    images?: { imageUrl: string }[];
    sellers: { sellerId: string; sellerDefault?: boolean; commertialOffer: VtexOffer }[];
  }[];
}

export async function searchVtex(store: VtexStoreId, query: string, opts: SearchOptions = {}): Promise<StoreProduct[]> {
  const { host, sc } = VTEX_STORES[store];
  const params = new URLSearchParams({
    query,
    count: String(opts.limit ?? 8),
    page: "1",
    locale: "es-AR",
    hideUnavailableItems: "true",
    sc: String(sc),
  });
  if (opts.postalCode) {
    const rid = await regionId(store, opts.postalCode);
    if (rid) params.set("regionId", rid);
  }
  const json = await getJson<unknown>(`https://${host}/api/io/_v/api/intelligent-search/product_search/?${params}`);
  return parseVtexSearch(store, json);
}

/**
 * VTEX serves any size from the same asset: /arquivos/ids/884562/x.jpg is the 1000 px original
 * (~55 KB); /arquivos/ids/884562-216-216/x.jpg is ~7 KB. Packshots show at 36–68 pt (≤ 204 px @3x).
 */
function vtexImage(url: string | undefined, px = 216): string | null {
  return url ? url.replace(/\/arquivos\/ids\/(\d+)\//, `/arquivos/ids/$1-${px}-${px}/`) : null;
}

/**
 * The products of an Intelligent Search answer. A changed schema throws (the
 * store failing, so the line shows as an error, not as "no products"); a bad
 * product is skipped and the rest of the search survives.
 */
export function parseVtexSearch(store: VtexStoreId, json: unknown): StoreProduct[] {
  if (!isRecord(json) || !Array.isArray(json.products)) throw new Error(`${store}: unexpected search response`);
  const { host } = VTEX_STORES[store];
  return normalizeEach(json.products, (p) => normalize(store, host, p as VtexProduct));
}

/** One product, or null when it can't be priced or bought (no item, no seller, no usable price). */
function normalize(store: VtexStoreId, host: string, p: VtexProduct): StoreProduct | null {
  if (!isRecord(p)) return null;
  const item = asArray(p.items)[0] as VtexProduct["items"][number] | undefined;
  if (!isRecord(item)) return null;
  const sellers = asArray(item.sellers).filter(isRecord) as VtexProduct["items"][number]["sellers"];
  const seller =
    sellers.find((s) => s.sellerDefault) ??
    sellers.find((s) => (s.commertialOffer?.AvailableQuantity ?? 0) > 0) ??
    sellers[0];
  const offer = seller?.commertialOffer;
  const productId = idOf(p.productId);
  const skuId = idOf(item.itemId);
  const sellerId = idOf(seller?.sellerId);
  const name = textOf(p.productName);
  if (!isRecord(offer) || !isPrice(offer.Price) || !productId || !skuId || !sellerId || !name) return null;
  // Price is per measurementUnit; one cart unit is unitMultiplier of it.
  const mult = isPrice(item.unitMultiplier) ? item.unitMultiplier : 1;
  const price = round2(offer.Price * mult);
  if (!isPrice(price)) return null;
  // Cencosud returns garbage ListPrice; only trust a plausible one.
  const rawList = offer.ListPrice ?? offer.PriceWithoutDiscount ?? offer.Price;
  const listPrice = isPrice(rawList) && rawList >= offer.Price && rawList <= offer.Price * 3 ? round2(rawList * mult) : price;
  const mu = (textOf(item.measurementUnit) ?? "un").toLowerCase();
  const weighable = mu === "kg";
  const content = weighable
    ? { amount: mult * 1000, unit: "g" as const }
    : mu === "l" || mu === "lt"
      ? { amount: mult * 1000, unit: "ml" as const }
      : parseContent(name);
  const up =
    mu === "kg"
      ? { unitPrice: offer.Price, unit: "kg" as const }
      : mu === "l" || mu === "lt"
        ? { unitPrice: offer.Price, unit: "l" as const }
        : unitPriceFrom(price, content);
  const teasers = [...asArray(offer.teasers), ...asArray(offer.discountHighlights)]
    .map((t) => (isRecord(t) ? textOf(t.name) : null))
    .filter((n): n is string => Boolean(n));
  // Only a link on the store's own https host; anything else is rebuilt from the slug.
  const slug = textOf(p.linkText);
  const link = storeUrl(p.link, host) ?? (slug && storeUrl(`/${encodeURIComponent(slug)}/p`, host)) ?? `https://${host}/`;
  const category = asArray(p.categories)[0];
  const cat = typeof category === "string" ? category.split("/").filter(Boolean) : null;
  return {
    store,
    productId,
    skuId,
    sellerId,
    ean: idOf(item.ean),
    name,
    brand: textOf(p.brand),
    price,
    listPrice,
    ...up,
    cartUnitSize: weighable || mu === "l" || mu === "lt" ? mult : 1,
    weighable,
    content,
    promo: teasers.length ? [...new Set(teasers)].join(" · ") : null,
    available: (offer.AvailableQuantity ?? 0) > 0,
    image: vtexImage(item.images?.[0]?.imageUrl),
    url: link,
    aisle: cat?.length ? cat.join(" › ") : null,
  };
}

/**
 * /checkout/cart/add deep link. Carrefour's edge sorts query params
 * alphabetically, which scrambles sku/qty/seller triples; emitting items
 * sorted by skuId with zero-padded quantities keeps them aligned and is
 * harmless elsewhere (VTEX parses "005" as 5). Verified 2026-10-29.
 * It relies on every item having the same seller (all of these chains sell as seller "1"):
 * with mixed sellers the sorted `seller` values would no longer line up with their skus.
 */
export function buildVtexCartLink(store: VtexStoreId, items: { skuId: string; qty: number; sellerId?: string | null }[]) {
  const { host, sc } = VTEX_STORES[store];
  const sorted = [...items].sort((a, b) => (a.skuId < b.skuId ? -1 : a.skuId > b.skuId ? 1 : 0));
  const n = sorted.length;
  const qs = sorted
    .map((it, i) => `sku=${encodeURIComponent(it.skuId)}&qty=${"0".repeat(n - 1 - i)}${Math.max(1, Math.round(it.qty))}&seller=${encodeURIComponent(it.sellerId ?? "1")}`)
    .join("&");
  return `https://${host}/checkout/cart/add?${qs}&sc=${sc}`;
}
