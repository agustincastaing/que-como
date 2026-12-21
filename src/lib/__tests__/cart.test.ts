// resolveCart when the store fails: errors stay errors (never "the store doesn't
// have it"), and storeHealth tells an outage from missing products.

import { estimateLineCost, resolveCart, storeHealth, summarizeLines, type ResolvedLine } from "@/lib/cart";
import { compareStores } from "@/lib/cart-compare";
import { rememberChosenProduct, siteFor } from "@/lib/stores";
import type { StoreProduct } from "@/lib/stores/types";

const mockSearch = jest.fn();
jest.mock("@/lib/stores", () => {
  const actual = jest.requireActual("@/lib/stores");
  return { ...actual, searchStore: (...args: unknown[]) => mockSearch(...args) };
});

const LINES = [
  { ingredientId: "arroz", needed: 500 },
  { ingredientId: "cebolla", needed: 300 },
  { ingredientId: "huevos", needed: 6 },
  { ingredientId: "papa", needed: 1000 },
];

const arroz = (price: number): StoreProduct => ({
  store: "carrefour",
  productId: "1",
  skuId: "1",
  sellerId: "1",
  ean: null,
  name: "Arroz largo fino 1 kg",
  brand: null,
  price,
  listPrice: price,
  unitPrice: price,
  unit: "un",
  cartUnitSize: 1,
  weighable: false,
  content: { amount: 1000, unit: "g" },
  promo: null,
  available: true,
  image: null,
  url: "https://www.carrefour.com.ar/arroz/p",
  aisle: null,
});

beforeEach(() => mockSearch.mockReset());

describe("resolveCart when the store fails", () => {
  it("an unreachable store gives error lines priced with our estimate, and reads as down", async () => {
    mockSearch.mockRejectedValue(new Error("Network request failed"));
    const res = await resolveCart({ store: "carrefour", lines: LINES });
    expect(res.lines.map((l) => l.status)).toEqual(["error", "error", "error", "error"]);
    expect(res.lines.every((l) => typeof l.estCost === "number" && l.estCost > 0)).toBe(true);
    expect(res.total).toBe(0);
    expect(storeHealth(res.lines)).toEqual({ down: true, errored: 4, notFound: 0 });
  });

  it("a store that answers without matches is 'not found', not down", async () => {
    mockSearch.mockResolvedValue([]);
    const res = await resolveCart({ store: "carrefour", lines: LINES });
    expect(storeHealth(res.lines)).toEqual({ down: false, errored: 0, notFound: 4 });
  });

  it("a product with a NaN price is never picked, so the total stays a number", async () => {
    mockSearch.mockImplementation(async (_store: string, term: string) => (/arroz/.test(term) ? [arroz(NaN)] : []));
    const res = await resolveCart({ store: "carrefour", lines: LINES.slice(0, 1) });
    expect(res.lines[0].status).toBe("not-found");
    expect(Number.isFinite(res.total + res.estimatedTotal)).toBe(true);
  });
});

describe("resolveCart once the caller gave up (cart-client's timeout)", () => {
  it("asks the store nothing more: lines not started are failed (our estimate) and nobody is told", async () => {
    let stop = false;
    const onLine = jest.fn();
    mockSearch.mockImplementation(async () => {
      // The first search is the last one: the caller times out while it is on its way.
      stop = true;
      return [arroz(2000)];
    });
    const res = await resolveCart({ store: "carrefour", lines: LINES }, { onLine, concurrency: 1, cancelled: () => stop });
    expect(mockSearch).toHaveBeenCalledTimes(1);
    // The answer that was already on its way still counts.
    expect(res.lines[0].status).toBe("ok");
    expect(onLine).toHaveBeenCalledTimes(1);
    expect(res.lines.slice(1).map((l) => l.status)).toEqual(["error", "error", "error"]);
    expect(res.lines.slice(1).map((l) => l.estCost)).toEqual(LINES.slice(1).map((l) => estimateLineCost(l.ingredientId, l.needed)));
  });
});

describe("storeHealth", () => {
  const l = (...s: ("ok" | "not-found" | "error")[]) => s.map((status) => ({ status }));
  it("is down only when most lines failed", () => {
    expect(storeHealth(l("error", "error", "ok"))).toMatchObject({ down: true, errored: 2 });
    expect(storeHealth(l("error", "error", "ok", "ok"))).toMatchObject({ down: false, errored: 2 });
    expect(storeHealth(l("error", "not-found", "not-found"))).toEqual({ down: false, errored: 1, notFound: 2 });
    expect(storeHealth(l("error"))).toMatchObject({ down: true });
    expect(storeHealth([])).toEqual({ down: false, errored: 0, notFound: 0 });
  });
});

describe("a product picked by hand", () => {
  it("is used even when the store's own search found nothing for the ingredient", async () => {
    // "No lo encontramos" → the person searches and picks one: the line must take it.
    mockSearch.mockResolvedValue([]);
    const picked = { ...arroz(4000), store: "coto" as const, productId: "p1", skuId: "sku-picked", name: "Cebolla morada x kg", url: "https://www.coto.com.ar/" };
    rememberChosenProduct(picked);
    const res = await resolveCart({ store: "coto", lines: [{ ingredientId: "cebolla", needed: 500, preferredSku: "sku-picked" }] });
    expect(res.lines[0].status).toBe("ok");
    expect(res.lines[0].product?.skuId).toBe("sku-picked");
  });

  it("goes first when the store's ranking also has it", async () => {
    const a = { ...arroz(1500), skuId: "a", productId: "a" };
    const b = { ...arroz(1700), skuId: "b", productId: "b", name: "Arroz largo fino Gallo 1 kg" };
    mockSearch.mockResolvedValue([a, b]);
    const res = await resolveCart({ store: "carrefour", lines: [{ ingredientId: "arroz", needed: 500, preferredSku: "b" }] });
    expect(res.lines[0].product?.skuId).toBe("b");
  });
});

describe("compareStores", () => {
  const ok = (ingredientId: string, cost: number): ResolvedLine => ({ ingredientId, needed: 1, status: "ok", cost, product: arroz(cost) });
  const missing = (ingredientId: string): ResolvedLine => ({ ingredientId, needed: 1, status: "not-found", estCost: 1 });
  const ids = ["a", "b", "c", "d", "e"];

  it("compares only what every store found, never our estimate for what one lacks", () => {
    // Día lacks "e" (estimated at $1): by totals it would look cheapest; like for like it isn't.
    const coto = ids.map((id) => ok(id, 100));
    const dia = [...ids.slice(0, 4).map((id) => ok(id, 120)), missing("e")];
    const { cheapest, totals } = compareStores([
      { id: "coto", lines: coto },
      { id: "dia", lines: dia },
    ]);
    expect(cheapest).toBe("coto");
    expect(totals.get("coto")).toBe(400);
    expect(totals.get("dia")).toBe(480);
  });

  it("names no cheapest when a store isn't priced or too little of the list is comparable", () => {
    expect(compareStores([{ id: "coto", lines: ids.map((id) => ok(id, 100)) }, { id: "dia", lines: null }]).cheapest).toBeNull();
    const half = [...ids.slice(0, 2).map((id) => ok(id, 50)), ...ids.slice(2).map(missing)];
    expect(compareStores([{ id: "coto", lines: ids.map((id) => ok(id, 100)) }, { id: "dia", lines: half }]).cheapest).toBeNull();
  });
});

describe("summarizeLines: the handoff", () => {
  // Lentejas and lentejas en lata, both matched to the same pack.
  const lentejas = { ...arroz(900), productId: "7", skuId: "7", name: "Lentejas 400 g" };
  const lines: ResolvedLine[] = [
    { ingredientId: "lentejas", needed: 300, status: "ok", product: lentejas, qty: 1, cost: 900 },
    { ingredientId: "arroz", needed: 500, status: "ok", product: arroz(1000), qty: 1, cost: 1000 },
    { ingredientId: "lentejas-lata", needed: 600, status: "ok", product: lentejas, qty: 2, cost: 1800 },
    { ingredientId: "cebolla", needed: 300, status: "not-found", estCost: 400 },
  ];

  it("sends a product two ingredients share once, with both amounts (Coto's list)", () => {
    const { handoff, total } = summarizeLines("coto", lines.map((l) => (l.product ? { ...l, product: { ...l.product, store: "coto" as const } } : l)));
    expect(handoff.kind).toBe("list");
    if (handoff.kind !== "list") return;
    expect(handoff.items.map((i) => [i.skuId, i.qty])).toEqual([
      ["7", 3],
      ["1", 1],
    ]);
    // The totals still count every line.
    expect(total).toBe(3700);
  });

  it("Jumbo, Disco and Vea load it from their own site: their cart link opens an empty cart", () => {
    for (const store of ["jumbo", "disco", "vea"] as const) {
      const { handoff } = summarizeLines(store, lines);
      expect(handoff).toMatchObject({ kind: "list", items: [{ skuId: "7", qty: 3, sellerId: lentejas.sellerId }, { skuId: "1", qty: 1 }] });
      expect(siteFor(store)?.id).toBe(store);
    }
    expect(siteFor("carrefour")).toBeNull();
  });

  it("and once in the VTEX cart link", () => {
    const { handoff } = summarizeLines("carrefour", lines);
    expect(handoff.kind).toBe("link");
    if (handoff.kind !== "link") return;
    const skus = new URL(handoff.url).searchParams.getAll("sku");
    expect(skus).toEqual(["1", "7"]);
    expect(new URL(handoff.url).searchParams.getAll("qty").map(Number)).toEqual([1, 3]);
  });
});

describe("how fast a cart asks", () => {
  it("La Anónima's cart asks 3 lines at a time at most (its firewall blocks an address asking too fast)", async () => {
    const ids = ["arroz", "cebolla", "huevos", "papa", "zanahoria", "tomate", "leche", "lentejas"];
    for (const [store, most] of [["laanonima", 3], ["carrefour", 6]] as const) {
      let open = 0;
      let peak = 0;
      mockSearch.mockReset().mockImplementation(async () => {
        peak = Math.max(peak, ++open);
        await new Promise((r) => setTimeout(r, 5));
        open--;
        return [];
      });
      await resolveCart({ store, lines: ids.map((ingredientId) => ({ ingredientId, needed: 100 })) });
      expect(peak).toBe(most);
    }
  });
});
