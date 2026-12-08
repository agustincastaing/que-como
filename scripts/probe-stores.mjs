#!/usr/bin/env node
// Probe Argentine supermarket catalogs and print normalized product results.
// Dependency-free, Node 22+ (global fetch). Seed of the app's store adapters.
//
//   node scripts/probe-stores.mjs "leche entera"
//   node scripts/probe-stores.mjs "arroz largo fino" --limit 5 --stores coto,carrefour
//   node scripts/probe-stores.mjs "leche entera" --cp 5000          # regional prices (VTEX regionId)
//   node scripts/probe-stores.mjs "leche entera" --verify-cart      # open each cart link anonymously and read the cart back
//   node scripts/probe-stores.mjs "leche entera" --json
//
// See docs/DATA-SOURCES.md for the endpoints and their quirks.

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

/**
 * @typedef {Object} StoreProduct
 * @property {string} store        store key ("coto", "carrefour", ...)
 * @property {string} productId    store product id
 * @property {string} skuId        id used to add to cart
 * @property {string|null} sellerId VTEX seller (always "1" for these chains); null for Coto
 * @property {string|null} ean
 * @property {string} name
 * @property {string|null} brand
 * @property {number} price        ARS per cart unit (what qty=1 costs, before cart-level promos)
 * @property {number} listPrice    ARS per cart unit before discount (== price when no discount)
 * @property {number|null} unitPrice ARS per reference unit (kg, l or un)
 * @property {"kg"|"l"|"un"|null} unit reference unit of unitPrice
 * @property {number} cartUnitSize size of one cart unit in `unit` (e.g. 0.5 kg for a VTEX item with unitMultiplier 0.5)
 * @property {string|null} promo   human-readable promo ("3x2", "2do al 70%"), when the API exposes it
 * @property {boolean} available
 * @property {string|null} image
 * @property {string} url
 */

// ---------------------------------------------------------------- helpers

async function getJson(url, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: { "User-Agent": UA, Accept: "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(20_000),
  });
  // VTEX catalog answers 206 Partial Content for paged results.
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} <- ${url}`);
  return res.json();
}

const round2 = (n) => Math.round(n * 100) / 100;

/** Parse the pack size out of a product name: "Leche ... 1 L", "Arroz 500 g", "x 200 cc.", "Pack 6 x 1,5 Lts". */
export function parseSize(name) {
  const s = name.toLowerCase().replace(",", ".");
  const re = /(?:(\d+)\s*x\s*)?(\d+(?:\.\d+)?)\s*(kg|kgs|kgm|kilo|kilos|g|gr|grs|gramos|l|lt|lts|litro|litros|ml|cc|cm3)\b\.?/g;
  let m, last = null;
  while ((m = re.exec(s))) last = m; // the size is usually at the end of the name
  if (!last) return null;
  const count = last[1] ? Number(last[1]) : 1;
  const qty = Number(last[2]) * count;
  const u = last[3];
  if (["kg", "kgs", "kgm", "kilo", "kilos"].includes(u)) return { amount: qty, unit: "kg" };
  if (["g", "gr", "grs", "gramos"].includes(u)) return { amount: qty / 1000, unit: "kg" };
  if (["l", "lt", "lts", "litro", "litros"].includes(u)) return { amount: qty, unit: "l" };
  return { amount: qty / 1000, unit: "l" }; // ml, cc, cm3
}

/** Price per kg / l, derived from the pack size; falls back to per-unit. */
function unitPriceFrom(pricePerCartUnit, name, sizeHint) {
  const size = sizeHint ?? parseSize(name);
  if (!size || !size.amount) return { unitPrice: pricePerCartUnit, unit: "un" };
  return { unitPrice: round2(pricePerCartUnit / size.amount), unit: size.unit };
}

// ---------------------------------------------------------------- Coto (Constructor.io)

// Public, browser-side search key embedded in coto.com.ar's main bundle.
const COTO_CIO_KEY = "key_r6xzz4IAoTWcipni";
const COTO_DEFAULT_BRANCH = "200"; // online store price list; 3-digit sucursal ids ("061", "200", ...)

const slugify = (t) =>
  t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9\s-]/g, "").trim().replace(/\s+/g, "-").replace(/-+/g, "-");

/** @returns {Promise<StoreProduct[]>} */
async function searchCoto(query, { limit = 5, branch = COTO_DEFAULT_BRANCH } = {}) {
  const params = new URLSearchParams({
    key: COTO_CIO_KEY,
    c: "cio-fe-web-coto",
    i: "que-como-probe", // client id (any stable string)
    s: "1", // session number
    section: "Products",
    num_results_per_page: String(limit),
    // Same pre-filter the site uses: only products sold at this branch.
    pre_filter_expression: JSON.stringify({ name: "store_availability", value: branch }),
  });
  const url = `https://ac.cnstrc.com/search/${encodeURIComponent(query)}?${params}`;
  const json = await getJson(url);
  return json.response.results.map((r) => {
    const d = r.data;
    const branchPrice = d.price?.find((p) => p.store === branch);
    // listPrice = shelf price of the item; formatPrice = price per kg/l of product_format.
    const price = branchPrice?.listPrice ?? d.product_list_price;
    const listPrice = price;
    const weighable = d.product_weighable === 1 || d.product_unit_of_measure === "KGS";
    const name = d.sku_display_name ?? r.value;
    const { unitPrice, unit } = weighable ? { unitPrice: price, unit: "kg" } : unitPriceFrom(price, name);
    const promo = d.discounts?.length
      ? d.discounts.map((x) => [x.discountText, x.takingText].filter(Boolean).join(" ")).join(" | ")
      : null;
    return {
      store: "coto",
      productId: d.id, // "prod00008899"
      skuId: d.sku_id, // "sku00008899" (what cCarritoActor/addOrRemoveItemToOrderV2 expects)
      sellerId: null,
      ean: d.product_main_ean ? String(d.product_main_ean) : null,
      name,
      brand: d.product_brand ?? null,
      price,
      listPrice,
      unitPrice,
      unit,
      cartUnitSize: 1,
      promo,
      available: d.store_availability?.includes(branch) ?? true,
      image: d.image_url ?? d.product_large_image_url ?? null,
      url: `https://www.coto.com.ar/productos/${slugify(name)}/${d.url}`,
    };
  });
}

// ---------------------------------------------------------------- VTEX chains

/** sc = default sales channel ("trade policy"); Cencosud banners each have their own. */
export const VTEX_STORES = {
  carrefour: { host: "www.carrefour.com.ar", sc: 1 },
  jumbo: { host: "www.jumbo.com.ar", sc: 32 },
  disco: { host: "www.disco.com.ar", sc: 33 },
  vea: { host: "www.vea.com.ar", sc: 34 },
  dia: { host: "diaonline.supermercadosdia.com.ar", sc: 1 },
  changomas: { host: "www.masonline.com.ar", sc: 1 },
  cordiez: { host: "www.cordiez.com.ar", sc: 1 },
  toledo: { host: "www.toledodigital.com.ar", sc: 1 },
};

/** Resolve a postal code to a VTEX regionId (regionalized price/availability). null if the store doesn't regionalize. */
async function vtexRegionId(store, postalCode) {
  const { host, sc } = VTEX_STORES[store];
  try {
    const regions = await getJson(`https://${host}/api/checkout/pub/regions?country=ARG&postalCode=${postalCode}&sc=${sc}`);
    return regions?.[0]?.id ?? null;
  } catch {
    return null;
  }
}

/** @returns {Promise<StoreProduct[]>} */
async function searchVtex(store, query, { limit = 5, postalCode } = {}) {
  const { host, sc } = VTEX_STORES[store];
  const params = new URLSearchParams({
    query,
    count: String(limit),
    page: "1",
    locale: "es-AR",
    hideUnavailableItems: "true",
    sc: String(sc),
  });
  if (postalCode) {
    const regionId = await vtexRegionId(store, postalCode);
    if (regionId) params.set("regionId", regionId);
  }
  const json = await getJson(`https://${host}/api/io/_v/api/intelligent-search/product_search/?${params}`);
  return json.products.map((p) => normalizeVtexProduct(store, host, p));
}

function normalizeVtexProduct(store, host, p) {
  const item = p.items[0];
  const seller = item.sellers.find((s) => s.sellerDefault) ?? item.sellers.find((s) => s.commertialOffer?.AvailableQuantity > 0) ?? item.sellers[0];
  const offer = seller.commertialOffer;
  // VTEX prices are per measurementUnit; one cart unit is unitMultiplier of it
  // (e.g. tomato: Price 5999/kg, unitMultiplier 0.5 -> qty 1 = 0.5 kg = $2999.50). Verified with orderForms/simulation.
  const mult = item.unitMultiplier || 1;
  const price = round2(offer.Price * mult);
  // Cencosud returns garbage ListPrice (e.g. 169421 for a $2050 item): only trust a plausible one.
  const rawList = offer.ListPrice ?? offer.PriceWithoutDiscount ?? offer.Price;
  const listPrice = rawList >= offer.Price && rawList <= offer.Price * 3 ? round2(rawList * mult) : price;
  const mu = (item.measurementUnit || "un").toLowerCase();
  let unitInfo;
  if (mu === "kg") unitInfo = { unitPrice: offer.Price, unit: "kg" };
  else if (mu === "l" || mu === "lt") unitInfo = { unitPrice: offer.Price, unit: "l" };
  else unitInfo = unitPriceFrom(price, p.productName);
  const teasers = [...(offer.teasers ?? []), ...(offer.discountHighlights ?? [])].map((t) => t.name).filter(Boolean);
  const link = p.link?.startsWith("http") ? p.link : `https://${host}${p.link ?? `/${p.linkText}/p`}`;
  return {
    store,
    productId: String(p.productId),
    skuId: String(item.itemId),
    sellerId: String(seller.sellerId),
    ean: item.ean || null,
    name: p.productName,
    brand: p.brand ?? null,
    price,
    listPrice,
    ...unitInfo,
    cartUnitSize: mu === "kg" || mu === "l" ? mult : 1,
    promo: teasers.length ? [...new Set(teasers)].join(" | ") : null,
    available: (offer.AvailableQuantity ?? 0) > 0,
    image: item.images?.[0]?.imageUrl ?? null,
    url: link,
  };
}

/**
 * Build a VTEX "add to cart" link: /checkout/cart/add?sku=..&qty=..&seller=..&sc=..
 *
 * Carrefour's edge sorts query parameters alphabetically by "key=value", which
 * breaks the sku/qty/seller triples (verified 2026-10-29: sku 144373 qty 5 +
 * sku 24239 qty 2 arrived as 144373 x2, 24239 x5). Workaround that is harmless
 * elsewhere: emit items sorted by skuId (string order) and left-pad quantities
 * with zeros so their string order matches ("005" < "01" < "2"); VTEX parses
 * "005" as 5. Requires every item to use the same seller (true for these chains).
 *
 * @param {keyof typeof VTEX_STORES} store
 * @param {{skuId: string, qty: number, sellerId?: string}[]} items qty = cart units (see cartUnitSize)
 */
export function buildVtexCartLink(store, items) {
  const { host, sc } = VTEX_STORES[store];
  const sellers = new Set(items.map((i) => i.sellerId ?? "1"));
  if (sellers.size > 1) throw new Error("mixed sellers: use the orderForm hand-off instead (see doc)");
  const sorted = [...items].sort((a, b) => (a.skuId < b.skuId ? -1 : a.skuId > b.skuId ? 1 : 0));
  const n = sorted.length;
  const qs = sorted
    .map((it, i) => `sku=${it.skuId}&qty=${"0".repeat(n - 1 - i)}${Math.max(1, Math.round(it.qty))}&seller=${it.sellerId ?? "1"}`)
    .join("&");
  return `https://${host}/checkout/cart/add?${qs}&sc=${sc}`;
}

/** Open a cart link with a fresh anonymous session and read the resulting cart back. */
async function verifyVtexCartLink(store, link) {
  const { host } = VTEX_STORES[store];
  const res = await fetch(link, { redirect: "manual", headers: { "User-Agent": UA } });
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const of = await getJson(`https://${host}/api/checkout/pub/orderForm`, {
    method: "POST",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: "{}",
  });
  return {
    status: res.status,
    location: res.headers.get("location"),
    items: of.items.map((i) => ({ skuId: i.id, qty: i.quantity, sellingPrice: i.sellingPrice / 100 })),
    messages: of.messages.map((m) => m.text),
  };
}

// ---------------------------------------------------------------- CLI

const ADAPTERS = {
  coto: (q, o) => searchCoto(q, o),
  ...Object.fromEntries(Object.keys(VTEX_STORES).map((k) => [k, (q, o) => searchVtex(k, q, o)])),
};

function parseArgs(argv) {
  const opts = { query: [], limit: 3, stores: Object.keys(ADAPTERS), json: false, verifyCart: false, cp: undefined, branch: COTO_DEFAULT_BRANCH };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--limit") opts.limit = Number(argv[++i]);
    else if (a === "--stores") opts.stores = argv[++i].split(",");
    else if (a === "--json") opts.json = true;
    else if (a === "--verify-cart") opts.verifyCart = true;
    else if (a === "--cp") opts.cp = argv[++i];
    else if (a === "--coto-branch") opts.branch = argv[++i];
    else opts.query.push(a);
  }
  opts.query = opts.query.join(" ") || "leche entera";
  return opts;
}

const fmt = (n) => (n == null ? "-" : `$${n.toLocaleString("es-AR", { maximumFractionDigits: 2 })}`);

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const results = await Promise.all(
    opts.stores.map(async (store) => {
      const t0 = Date.now();
      try {
        const products = await ADAPTERS[store](opts.query, { limit: opts.limit, postalCode: opts.cp, branch: opts.branch });
        return { store, ms: Date.now() - t0, products };
      } catch (err) {
        return { store, ms: Date.now() - t0, error: String(err.message ?? err) };
      }
    }),
  );

  for (const r of results) {
    if (r.products && VTEX_STORES[r.store] && r.products.length >= 2) {
      const items = r.products.slice(0, 2).map((p, i) => ({ skuId: p.skuId, sellerId: p.sellerId, qty: i === 0 ? 2 : 1 }));
      r.cartLink = buildVtexCartLink(r.store, items);
      r.cartWanted = items.map(({ skuId, qty }) => ({ skuId, qty }));
      if (opts.verifyCart) {
        try {
          r.cartCheck = await verifyVtexCartLink(r.store, r.cartLink);
        } catch (err) {
          r.cartCheck = { error: String(err.message ?? err) };
        }
      }
    }
  }

  if (opts.json) {
    console.log(JSON.stringify(results, null, 2));
    return;
  }

  console.log(`query: "${opts.query}"${opts.cp ? `  cp: ${opts.cp}` : ""}  (coto branch ${opts.branch})\n`);
  for (const r of results) {
    console.log(`== ${r.store} (${r.ms} ms)`);
    if (r.error) {
      console.log(`   ERROR ${r.error}\n`);
      continue;
    }
    for (const p of r.products) {
      const disc = p.listPrice > p.price ? ` (lista ${fmt(p.listPrice)})` : "";
      console.log(`   ${p.name}  [${p.brand ?? "-"}]`);
      console.log(
        `     ${fmt(p.price)}${disc}  ${fmt(p.unitPrice)}/${p.unit}${p.cartUnitSize !== 1 ? `  cart unit=${p.cartUnitSize}${p.unit}` : ""}${p.promo ? `  promo: ${p.promo}` : ""}`,
      );
      console.log(`     productId=${p.productId} skuId=${p.skuId}${p.sellerId ? ` seller=${p.sellerId}` : ""} ean=${p.ean ?? "-"}`);
      console.log(`     img ${p.image}`);
      console.log(`     ${p.url}`);
    }
    if (r.cartLink) {
      console.log(`   cart link (want ${r.cartWanted.map((w) => `${w.skuId}x${w.qty}`).join(", ")}):`);
      console.log(`     ${r.cartLink}`);
      if (r.cartCheck) {
        const c = r.cartCheck;
        if (c.error) console.log(`     verify: ERROR ${c.error}`);
        else {
          const got = c.items.map((i) => `${i.skuId}x${i.qty}`).join(", ") || "(empty)";
          const ok = r.cartWanted.every((w) => c.items.some((i) => i.skuId === w.skuId && i.qty === w.qty));
          console.log(`     verify: ${c.status} -> ${c.location}; cart = ${got} ${ok ? "OK" : "MISMATCH"}${c.messages.length ? ` msgs: ${c.messages.join(" / ")}` : ""}`);
        }
      }
    } else if (r.store === "coto") {
      console.log("   cart link: n/a (Coto cart API requires a logged-in session; see docs/DATA-SOURCES.md)");
    }
    console.log();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
