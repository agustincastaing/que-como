// Store answers run through the real parsers, from trimmed fixtures shaped like
// the live responses (docs/DATA-SOURCES.md, scripts/probe-stores.mjs),
// each with malformed products mixed in. No network.

import { parseCotoSearch } from "../coto";
import { buildVtexCartLink, parseVtexSearch } from "../vtex";
import { isPrice, storeUrl } from "../util";
import cotoFixture from "../__fixtures__/coto-constructor-search.json";
import vtexFixture from "../__fixtures__/vtex-carrefour-search.json";

describe("parseVtexSearch (Carrefour)", () => {
  const products = parseVtexSearch("carrefour", vtexFixture);
  const bySku = (sku: string) => products.find((p) => p.skuId === sku);

  it("keeps the good products and skips the broken ones instead of failing the whole search", () => {
    // No sellers, a text price, price 0, no items, null, no offer: all skipped.
    expect(products.map((p) => p.skuId)).toEqual(["144373", "186436", "305941", "144999", "144998"]);
  });

  it("every product has a finite price above zero", () => {
    for (const p of products) {
      expect(isPrice(p.price)).toBe(true);
      expect(isPrice(p.listPrice)).toBe(true);
      expect(Number.isFinite(p.unitPrice)).toBe(true);
    }
  });

  it("normalizes a packaged product", () => {
    expect(bySku("144373")).toMatchObject({
      store: "carrefour",
      productId: "720719",
      sellerId: "1",
      ean: "7790742363008",
      name: "Leche La serenisima clásica 3% 1L",
      brand: "La Serenísima",
      price: 3030,
      listPrice: 3030,
      unit: "l",
      unitPrice: 3030,
      cartUnitSize: 1,
      weighable: false,
      available: true,
      url: "https://www.carrefour.com.ar/leche-la-serenisima-clasica-3-1l-720719/p",
      aisle: "Lácteos y productos frescos › Leches › Leches enteras",
    });
  });

  it("prices a weighable per cart unit (unitMultiplier) and keeps the promo label", () => {
    expect(bySku("186436")).toMatchObject({ price: 2999.5, unit: "kg", unitPrice: 5999, cartUnitSize: 0.5, weighable: true, promo: "2do al 70%" });
  });

  it("ignores an implausible ListPrice", () => {
    expect(bySku("305941")).toMatchObject({ price: 2050, listPrice: 2050 });
  });

  it("tolerates odd optional fields (non-list teasers, numeric measurement unit, text multiplier)", () => {
    expect(bySku("144999")).toMatchObject({ price: 2890, promo: null, aisle: null, cartUnitSize: 1 });
  });

  it("only keeps product links on the store's own https host, rebuilding the rest from the slug", () => {
    expect(bySku("305941")!.url).toBe("https://www.carrefour.com.ar/leche-entera-1-l/p");
    expect(bySku("144999")!.url).toBe("https://www.carrefour.com.ar/leche-ilolay-entera-1-l-720800/p");
    // No usable link and no slug: the store's home, never javascript:.
    expect(bySku("144998")!.url).toBe("https://www.carrefour.com.ar/");
  });

  it.each([null, "<html>Forbidden</html>", {}, { products: null }, { products: {} }])("throws on a response that isn't a product search (%p)", (json) => {
    expect(() => parseVtexSearch("carrefour", json)).toThrow();
  });

  it("an empty search is just empty", () => {
    expect(parseVtexSearch("jumbo", { products: [] })).toEqual([]);
  });
});

describe("parseCotoSearch (Constructor)", () => {
  const products = parseCotoSearch(cotoFixture, "200");
  const bySku = (sku: string) => products.find((p) => p.skuId === sku);

  it("keeps the good results and skips the broken ones", () => {
    // No price anywhere, a text price, no data, no sku: skipped.
    expect(products.map((p) => p.skuId)).toEqual(["sku00008899", "sku00012345", "sku00004321", "sku00000777"]);
    for (const p of products) expect(isPrice(p.price)).toBe(true);
  });

  it("normalizes a packaged product with the sucursal's price; a multi-buy promo stays a label", () => {
    expect(bySku("sku00008899")).toMatchObject({
      store: "coto",
      productId: "prod00008899",
      sellerId: null,
      ean: "7798039600034",
      name: "Leche Larga Vida Entera COTO Ttb 1 L",
      brand: "COTO",
      price: 2499,
      listPrice: 2499,
      unit: "l",
      unitPrice: 2499,
      available: true,
      promo: "3x2 Llevando 3",
      image: "https://static.cotodigital3.com.ar/sitios/fotos/large/00008800/00008899.jpg",
      url: "https://www.coto.com.ar/productos/leche-larga-vida-entera-coto-ttb-1-l/_/R-00008899-00008899-200",
      aisle: "Frescos › Lácteos › Leches",
    });
  });

  it("buys weighables in 250 g steps", () => {
    expect(bySku("sku00012345")).toMatchObject({ weighable: true, cartUnitSize: 0.25, price: 1249.75, unit: "kg", unitPrice: 4999, aisle: "Frescos › Verduras" });
  });

  it("a single-unit offer lowers the shelf price", () => {
    expect(bySku("sku00004321")).toMatchObject({ price: 2999, listPrice: 3649, unit: "kg", unitPrice: 18245 });
  });

  it("drops an offer price that reads far below the shelf price (a thousands separator read as a decimal point)", () => {
    const withOffer = (discountPrice: string) => {
      const json = structuredClone(cotoFixture) as { response: { results: { data?: { sku_id?: string; discounts?: { discountPrice?: string }[] } }[] } };
      json.response.results.find((r) => r.data?.sku_id === "sku00004321")!.data!.discounts![0].discountPrice = discountPrice;
      return parseCotoSearch(json, "200").find((p) => p.skuId === "sku00004321");
    };
    expect(withOffer("$2.999")).toMatchObject({ price: 3649, listPrice: 3649 });
    expect(withOffer("$2.999,00")).toMatchObject({ price: 3649, listPrice: 3649 });
    expect(withOffer("$1824.50")).toMatchObject({ price: 1824.5, listPrice: 3649 });
  });

  it("survives fields with the wrong type, and keeps its link on www.coto.com.ar", () => {
    const p = bySku("sku00000777")!;
    expect(p).toMatchObject({ price: 1890, promo: null, image: null, available: true, aisle: "Pastas secas" });
    expect(new URL(p.url).hostname).toBe("www.coto.com.ar");
  });

  it("marks a product not sold at the sucursal as unavailable", () => {
    expect(parseCotoSearch(cotoFixture, "061").find((p) => p.skuId === "sku00008899")).toMatchObject({ available: false, price: 2199 });
  });

  it.each([null, "Bad gateway", {}, { response: {} }, { response: { results: "nope" } }])("throws on a response that isn't a search (%p)", (json) => {
    expect(() => parseCotoSearch(json)).toThrow();
  });
});

describe("storeUrl", () => {
  const host = "www.carrefour.com.ar";
  it.each([
    ["/leche/p", "https://www.carrefour.com.ar/leche/p"],
    ["https://www.carrefour.com.ar/leche/p?x=1", "https://www.carrefour.com.ar/leche/p?x=1"],
  ])("accepts %s", (raw, out) => {
    expect(storeUrl(raw, host)).toBe(out);
  });
  it.each([
    "http://www.carrefour.com.ar/leche/p",
    "https://evil.example/leche/p",
    "https://www.carrefour.com.ar.evil.example/",
    "https://evil.example\\@www.carrefour.com.ar/",
    "https://user:pw@www.carrefour.com.ar/",
    "https://www.carrefour.com.ar:8443/",
    "//evil.example/x",
    "javascript:alert(1)",
    "itms-apps://apps.apple.com/app/id1",
    "",
    42,
    null,
  ])("rejects %p", (raw) => {
    expect(storeUrl(raw, host)).toBeNull();
  });
});

describe("buildVtexCartLink", () => {
  it("URL-encodes sku and seller so a bad id can't add parameters", () => {
    const url = buildVtexCartLink("carrefour", [{ skuId: "1&sku=999", qty: 2, sellerId: "1#x" }]);
    const q = new URL(url).searchParams;
    expect(q.getAll("sku")).toEqual(["1&sku=999"]);
    expect(q.getAll("seller")).toEqual(["1#x"]);
    expect(q.get("sc")).toBe("1");
  });

  it("keeps the sorted, zero-padded layout for normal ids", () => {
    expect(buildVtexCartLink("jumbo", [{ skuId: "24239", qty: 2 }, { skuId: "144373", qty: 5, sellerId: "1" }])).toBe(
      "https://www.jumbo.com.ar/checkout/cart/add?sku=144373&qty=05&seller=1&sku=24239&qty=2&seller=1&sc=32",
    );
  });
});
