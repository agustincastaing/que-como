// Jumbo, Disco and Vea: the script injected into their site, actually run (in a vm, against a faked VTEX cart
// that, like the real one, only raises an item that is already there to the amount asked), and where the WebView may go.

import vm from "node:vm";
import { buildCencosudInjection, cencosudSite } from "../cencosud";
import type { StoreCartItem } from "../site";

type Row = { id: string; quantity: number; availability: string };

/** The site: a cart, and the most of each sku it lets in (default: any amount). */
function page(cart: Row[] = [], { max = {}, fail = false }: { max?: Record<string, number>; fail?: boolean } = {}) {
  const calls: string[] = [];
  const fetch = async (url: string, init?: { method: string; body?: string }) => {
    calls.push(`${init?.method ?? "GET"} ${url}`);
    if (fail) return { ok: false, status: 500 };
    const { orderItems = [] } = init?.body ? JSON.parse(init.body) : {};
    if (url.includes("/items/update")) {
      for (const { index, quantity } of orderItems) cart[index].quantity = quantity;
      cart = cart.filter((r) => r.quantity > 0);
    } else
      for (const { id, quantity } of orderItems) {
        const n = Math.min(quantity, max[id] ?? Infinity);
        const row = cart.find((r) => r.id === id);
        if (row) row.quantity = Math.max(row.quantity, n);
        else if (n) cart.push({ id, quantity: n, availability: "available" });
      }
    return { ok: true, status: 200, json: async () => ({ orderFormId: "of1", items: cart.map((r) => ({ ...r })) }) };
  };
  return {
    calls,
    cart: () => cart.map((r) => [r.id, r.quantity]),
    async load(items: StoreCartItem[], before: Record<string, number> = {}, hostname = "www.jumbo.com.ar") {
      const posted: Record<string, unknown>[] = [];
      const window = { ReactNativeWebView: { postMessage: (m: string) => posted.push(JSON.parse(m)) } };
      vm.runInNewContext(buildCencosudInjection("jumbo", items, "r1", before), { window, location: { hostname }, fetch, JSON, Array, String, Error });
      await new Promise((r) => setTimeout(r, 10));
      return posted;
    },
  };
}

const item = (skuId: string, qty = 1, name = `Producto ${skuId}`): StoreCartItem => ({ skuId, productId: skuId, sellerId: "1", qty, name });

it("puts the list in the site's cart and reports what is in it", async () => {
  const p = page();
  expect(await p.load([item("1", 2), item("2")])).toEqual([{ qc: "r1", type: "done", added: 2, total: 2, failed: [], loaded: { 1: 2, 2: 1 }, extra: 0 }]);
  expect(p.cart()).toEqual([["1", 2], ["2", 1]]);
  expect(p.calls.every((c) => c.endsWith("?sc=32"))).toBe(true);
});

it("loading again sets the amounts and takes out what left the list, never what the person added", async () => {
  const p = page([{ id: "own", quantity: 1, availability: "available" }]);
  await p.load([item("1", 2), item("limon")]);
  await p.load([item("1", 3)], { "1": 2, limon: 1 });
  expect(p.cart()).toEqual([["own", 1], ["1", 3]]);
  await p.load([item("1", 1)], { "1": 3 });
  expect(p.cart()).toEqual([["own", 1], ["1", 1]]);
});

it("an amount the person set on the site is theirs: neither lowered nor taken out", async () => {
  // Six milks of their own before the first load, and four limones where we had put one.
  const p = page([{ id: "leche", quantity: 6, availability: "available" }, { id: "limon", quantity: 4, availability: "available" }]);
  expect(await p.load([item("leche", 2)], { limon: 1 })).toEqual([expect.objectContaining({ type: "done", added: 1 })]);
  expect(p.cart()).toEqual([["leche", 6], ["limon", 4]]);
  // Nor is an amount they already had what the next list may take out.
  const q = page([{ id: "leche", quantity: 2, availability: "available" }]);
  const [done] = await q.load([item("leche", 2), item("pan")]);
  expect(done).toMatchObject({ loaded: { pan: 1 } });
  await q.load([item("pan")], done.loaded as Record<string, number>);
  expect(q.cart()).toEqual([["leche", 2], ["pan", 1]]);
});

it("says how many products of the cart aren't on the list, and what actually went in", async () => {
  const p = page([{ id: "old", quantity: 2, availability: "available" }], { max: { few: 10 } });
  const [done] = await p.load([item("a"), item("few", 33)]);
  expect(done).toMatchObject({ extra: 1, loaded: { a: 1, few: 10 } });
  // What it took less of comes out with the next list all the same.
  await p.load([item("a")], done.loaded as Record<string, number>);
  expect(p.cart()).toEqual([["old", 2], ["a", 1]]);
});

it("says what the store didn't take, and what it took less of", async () => {
  const p = page([], { max: { gone: 0, few: 10 } });
  const [done] = await p.load([item("1"), item("gone", 1, "Leche de coco"), item("few", 33, "Cebolla")]);
  expect(done).toMatchObject({ added: 1, total: 3, failed: ["Leche de coco", "Cebolla (entraron 10 de 33)"] });
});

it("a cart that doesn't answer is an error, not a loaded cart", async () => {
  expect(await page([], { fail: true }).load([item("1")])).toEqual([{ qc: "r1", type: "error" }]);
});

it("never runs off the chain's own page", async () => {
  const p = page();
  expect(await p.load([item("1")], {}, "www.jumbo.com.ar.evil.example")).toEqual([{ qc: "r1", type: "wrong-host" }]);
  expect(p.calls).toEqual([]);
});

it("the WebView stays on the chain and its checkout; nothing else takes the screen without a tap", () => {
  const site = cencosudSite("vea");
  expect(site.navigation({ url: "https://checkout.vea.com.ar/" })).toBe("load");
  expect(site.isOwn("https://www.vea.com.ar/")).toBe(true);
  expect(site.isOwn("https://www.jumbo.com.ar/")).toBe(false);
  expect(site.navigation({ url: "https://evil.example/login" })).toBe("block");
  expect(site.navigation({ url: "https://evil.example/", navigationType: "click" })).toBe("browser");
});
