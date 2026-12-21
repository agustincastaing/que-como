// The carts and chosen-products caches are rebuilt from the network, so a
// stored copy an older (or newer) bundle wrote in another shape is dropped.

import type AsyncStorageType from "@react-native-async-storage/async-storage";
import type * as CartClient from "@/lib/cart-client";
import type * as Stores from "@/lib/stores";

const CARTS = "que-como:carts:v2";
const CHOSEN = "que-como:chosen-products";
const ctx = JSON.stringify(["coto", "", []]);
const lineKey = (id: string) => JSON.stringify([ctx, id, 500, ""]);
const product = { store: "coto", productId: "p1", skuId: "sku-1", sellerId: null, ean: null, name: "Arroz 1 kg", brand: null, price: 1000, listPrice: 1000, unitPrice: 1000, unit: "kg", cartUnitSize: 1, weighable: false };
const goodLine = { ingredientId: "arroz", needed: 500, status: "ok", product, qty: 1, cost: 1000 };

/** A fresh launch: new module state (nothing restored yet) over an empty storage. */
function launch() {
  let m!: { storage: typeof AsyncStorageType; cart: typeof CartClient; stores: typeof Stores };
  jest.isolateModules(() => {
    const mod = require("@react-native-async-storage/async-storage");
    m = { storage: mod.default ?? mod, cart: require("@/lib/cart-client"), stores: require("@/lib/stores") };
  });
  return m;
}

describe("restoreCarts", () => {
  it("keeps good lines and skips malformed ones", async () => {
    const now = Date.now();
    const { storage, cart } = launch();
    await storage.setItem(
      CARTS,
      JSON.stringify([
        [lineKey("arroz"), now, goodLine],
        [lineKey("ingrediente-viejo"), now, { ...goodLine, ingredientId: "ingrediente-viejo" }],
        [lineKey("arroz"), "ayer", goodLine],
        ["no es json", now, goodLine],
        [lineKey("arroz"), now, { ...goodLine, product: { skuId: 1 } }],
        [lineKey("arroz"), now, { ...goodLine, status: "raro" }],
        "basura",
      ]),
    );
    await cart.restoreCarts();
    expect(cart.knownLine({ store: "coto" }, "arroz")).toEqual(goodLine);
    expect(cart.knownLine({ store: "coto" }, "ingrediente-viejo")).toBeUndefined();
  });

  it("lines saved earlier today are fresh after a relaunch (no refetch); older ones show while they reload", async () => {
    // Noon in Argentina: two hours ago is after this morning's 06:00 repricing.
    const now = Date.UTC(2027, 0, 15, 15);
    jest.spyOn(Date, "now").mockReturnValue(now);
    const { storage, cart } = launch();
    const old = { ...goodLine, ingredientId: "fideos-spaghetti", needed: 500 };
    await storage.setItem(
      CARTS,
      JSON.stringify([
        [lineKey("arroz"), now - 2 * 3600_000, goodLine],
        [lineKey("fideos-spaghetti"), now - cart.FRESH_TTL - 60_000, old],
      ]),
    );
    await cart.restoreCarts();
    const derived = cart.deriveCart({ store: "coto", lines: [{ ingredientId: "arroz", needed: 500 }, { ingredientId: "fideos-spaghetti", needed: 500 }] });
    expect(derived.missing.map((l) => l.ingredientId)).toEqual(["fideos-spaghetti"]);
    expect(derived.data?.lines).toEqual([goodLine, old]);
    jest.restoreAllMocks();
  });

  it("lines saved before this morning's 06:00 (Argentina) are asked again, even within FRESH_TTL", async () => {
    const now = Date.UTC(2027, 0, 15, 10); // 07:00 in Argentina
    jest.spyOn(Date, "now").mockReturnValue(now);
    const { storage, cart } = launch();
    const old = { ...goodLine, ingredientId: "fideos-spaghetti", needed: 500 };
    await storage.setItem(
      CARTS,
      JSON.stringify([
        [lineKey("arroz"), now - 30 * 60_000, goodLine], // 06:30: after the repricing
        [lineKey("fideos-spaghetti"), now - 2 * 3600_000, old], // 05:00: before it
      ]),
    );
    await cart.restoreCarts();
    const derived = cart.deriveCart({ store: "coto", lines: [{ ingredientId: "arroz", needed: 500 }, { ingredientId: "fideos-spaghetti", needed: 500 }] });
    expect(derived.missing.map((l) => l.ingredientId)).toEqual(["fideos-spaghetti"]);
    expect(derived.data?.lines).toEqual([goodLine, old]);
    jest.restoreAllMocks();
  });

  it("discards a cache that isn't a list", async () => {
    for (const raw of ["{nope", JSON.stringify({ a: 1 })]) {
      const { storage, cart } = launch();
      await storage.setItem(CARTS, raw);
      await cart.restoreCarts();
      expect(await storage.getItem(CARTS)).toBeNull();
    }
  });
});

describe("restoreChosenProducts", () => {
  it("keeps valid picks and skips malformed ones", async () => {
    const now = Date.now();
    const { storage, stores } = launch();
    await storage.setItem(
      CHOSEN,
      JSON.stringify({
        "coto|sku-1": { p: product, at: now },
        "coto|sku-2": { p: { ...product, skuId: "sku-2", price: "mil" }, at: now },
        "lidl|sku-3": { p: { ...product, store: "lidl", skuId: "sku-3" }, at: now },
        "coto|sku-4": { p: { ...product, skuId: "sku-4" }, at: "hoy" },
        "coto|otra": { p: product, at: now },
        "coto|sku-5": null,
      }),
    );
    await stores.restoreChosenProducts();
    expect(stores.productBySku("coto", "sku-1")).toEqual(product);
    for (const sku of ["sku-2", "sku-4", "sku-5"]) expect(stores.productBySku("coto", sku)).toBeUndefined();
  });

  it("discards an unreadable copy", async () => {
    const { storage, stores } = launch();
    await storage.setItem(CHOSEN, "[[[");
    await stores.restoreChosenProducts();
    expect(await storage.getItem(CHOSEN)).toBeNull();
  });
});
