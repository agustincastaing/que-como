// La Anónima turns away a phone that asks for too many pages (a 200 with «&nbsp;» as its whole body): the app
// asks for 25 every 10 minutes at most, stops for a while once blocked, and none of that reads as the store being
// down. The real cart, adapter and cache, over a faked site and clock.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, useEffect } from "react";
import { createRoot } from "test-renderer";
import type { AppState } from "@/lib/app-state";
import { estimateLineCost, resolveCart, storeHealth } from "@/lib/cart";
import { type CartRequestBody, type CartView, cartState, ERROR_RETRY_MS, expireFailed, fetchCart, resetCartCache, restoreCarts, revalidateCarts, useCart } from "@/lib/cart-client";
import { ingredientsById } from "@/lib/catalog";
import { handoffReady } from "@/features/cart/model";
import { STORAGE_KEYS } from "@/lib/storage";
import { clearStoreCaches, searchStore } from "@/lib/stores";
import type * as LaAnonima from "@/lib/stores/laanonima";
import { parseLaAnonimaSearch } from "@/lib/stores/laanonima";
import { rankProducts } from "@/lib/stores/match";
import type { StoreId } from "@/lib/types";

const mockTrack = jest.fn();
jest.mock("@/lib/analytics", () => ({ ...jest.requireActual("@/lib/analytics"), track: (...a: unknown[]) => mockTrack(...a) }));
let mockEstimate: { ingredientId: string; needed: number; estCost: number }[] = [];
jest.mock("@/lib/derive", () => ({ ...jest.requireActual("@/lib/derive"), estimateFor: () => mockEstimate }));

const MIN = 60_000;
const HOUR = 60 * MIN;
/** Noon in Argentina: no repricing for hours. */
const NOON = Date.UTC(2027, 0, 15, 15);
const KEY = STORAGE_KEYS.laAnonimaLimit;

/** A results page with one product, named as the search. */
const pageOf = (term: string) => {
  const id = [...term].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 1_000_000, 7);
  return `<div id-codigo-producto="${id}" class="producto-item"><button data-cod-anonima="${id}" data-idarticulo="${id}" data-existencia-super="S" data-step="1" data-nombre="${term} x 1 kg" data-marca="NA" data-precio="1500" data-precio_anterior="1500" data-rutacategorias="Almacén">Agregar al Carrito</button></div>`;
};
const res = (body: string, status = 200) => ({ ok: status < 300, status, statusText: "", headers: new Headers(), text: async () => body }) as Response;

/** 45 ingredients the faked site answers on their first search. */
const LINES = [...ingredientsById.values()]
  .map((ing) => ({ ing, needed: ing.pack.size }))
  .filter(({ ing, needed }) => rankProducts(ing, needed, parseLaAnonimaSearch(pageOf(ing.searchTerms[0])), ing.searchTerms[0]).length)
  .filter(({ ing }, i, all) => all.findIndex((o) => o.ing.searchTerms[0] === ing.searchTerms[0]) === i)
  .slice(0, 45)
  .map(({ ing, needed }) => ({ ingredientId: ing.id, needed }));
const req = (store: StoreId = "laanonima", lines = LINES): CartRequestBody => ({ store, lines });

let pages: string[] = [];
let site: (term: string) => Response;
const realFetch = global.fetch;
beforeEach(async () => {
  jest.useFakeTimers({ now: NOON });
  await AsyncStorage.clear();
  resetCartCache();
  clearStoreCaches();
  mockTrack.mockClear();
  pages = [];
  site = (term) => res(pageOf(term));
  global.fetch = jest.fn(async (url: string) => {
    const term = decodeURIComponent(url.split("/buscar/")[1] ?? "");
    pages.push(term);
    return site(term);
  }) as unknown as typeof fetch;
});
afterEach(() => {
  global.fetch = realFetch;
  jest.useRealTimers();
});

const failures = () => mockTrack.mock.calls.filter(([name]) => name === "Store Fetch Failed").map(([, props]) => props);

/** The adapter after closing the app: new module state over what was saved. */
async function launch(): Promise<{ m: typeof LaAnonima; saved: () => Promise<string | null> }> {
  const saved = await AsyncStorage.getItem(KEY);
  let m!: typeof LaAnonima;
  let storage!: typeof AsyncStorage;
  jest.isolateModules(() => {
    const mod = require("@react-native-async-storage/async-storage");
    storage = mod.default ?? mod;
    m = require("@/lib/stores/laanonima");
  });
  if (saved !== null) await storage.setItem(KEY, saved);
  return { m, saved: () => storage.getItem(KEY) };
}
const relaunch = async () => (await launch()).m;

it("has 45 ingredients to ask for", () => expect(LINES).toHaveLength(45));

describe("blocked", () => {
  it.each<[string, number, () => Response]>([["a 200 with «&nbsp;»", NOON, () => res("&nbsp;")], ["a 403", NOON + 3 * HOUR, () => res("", 403)]])("%s stops every search for half an hour, and is told once", async (_, start, answer) => {
    // Apart: «Store Fetch Failed» goes once every 10 minutes.
    jest.setSystemTime(start);
    site = answer;
    const data = await fetchCart(req());
    // Only the ones already on their way when the first answer came.
    expect(pages.length).toBeLessThanOrEqual(3);
    const asked = pages.length;
    expect(data.lines.every((l) => l.status === "pending" && l.wait?.blocked && l.wait.until === start + 30 * MIN && l.estCost)).toBe(true);
    expect(storeHealth(data.lines)).toEqual({ down: false, errored: 0, notFound: 0 });
    expect(cartState(req())).toMatchObject({ status: "ok", wait: "blocked", missingReq: null, pending: [] });
    expect(failures()).toEqual([expect.objectContaining({ kind: "down", failed_lines: 45 })]);

    jest.setSystemTime(start + 30 * MIN - 1000);
    await fetchCart(req(), { force: true });
    expect(pages).toHaveLength(asked);
    expect(failures()).toHaveLength(1);
  });

  it("each pause ends with a single search: still blocked, 30, 60 and then 120 minutes; answered, the rest follow", async () => {
    site = () => res("&nbsp;");
    await fetchCart(req());
    let now = NOON;
    for (const [pause, next] of [[30, 60], [60, 120], [120, 120]]) {
      now += pause * MIN;
      jest.setSystemTime(now);
      pages = [];
      const data = await fetchCart(req(), { force: true });
      expect(pages).toHaveLength(1);
      expect(data.lines.every((l) => l.wait?.until === now + next * MIN)).toBe(true);
    }
    now += 120 * MIN;
    jest.setSystemTime(now);
    pages = [];
    const answer = global.fetch;
    global.fetch = jest.fn(async (url: string) => {
      await new Promise((ok) => setTimeout(ok, 100));
      return answer(url);
    }) as unknown as typeof fetch;
    site = (term) => res(pageOf(term));
    const done = fetchCart(req(), { force: true });
    await jest.advanceTimersByTimeAsync(99);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(5_000);
    expect((await done).lines.filter((l) => l.status === "ok")).toHaveLength(25);
  });

  it("asking again during a pause does nothing: it neither searches nor makes the pause longer", async () => {
    site = () => res("&nbsp;");
    await fetchCart(req());
    pages = [];
    jest.setSystemTime(NOON + 5 * MIN);
    expect(expireFailed(req())).toBe(false);
    const data = await fetchCart(req(), { force: true });
    expect(pages).toEqual([]);
    expect(data.lines.every((l) => l.wait?.until === NOON + 30 * MIN)).toBe(true);
  });

  it("an empty results page is an answer, not a block", async () => {
    site = () => res('<div id="productos-container"></div>');
    expect(await searchStore("laanonima", "tomate")).toEqual([]);
    expect(await searchStore("laanonima", "papa")).toEqual([]);
  });

  it("the pause survives closing the app, and ends at the same time", async () => {
    site = () => res("&nbsp;");
    await expect(searchStore("laanonima", "tomate")).rejects.toMatchObject({ blocked: true });
    pages = [];
    jest.setSystemTime(NOON + 20 * MIN);
    const after = await relaunch();
    await expect(after.searchLaAnonima("papa")).rejects.toMatchObject({ blocked: true, until: NOON + 30 * MIN });
    expect(pages).toEqual([]);
    site = (term) => res(pageOf(term));
    jest.setSystemTime(NOON + 30 * MIN);
    await expect(after.searchLaAnonima("papa")).resolves.toHaveLength(1);
  });
});

describe("nobody waits for good", () => {
  it.each(["no es json", "[]", '{"until":"mañana","asked":[]}', '{"until":0}', "null"])("a damaged save (%s) is dropped", async (raw) => {
    await AsyncStorage.setItem(KEY, raw);
    const m = await relaunch();
    await expect(m.searchLaAnonima("papa")).resolves.toHaveLength(1);
  });

  it("a pause longer than any of ours (the clock was set back) is ignored", async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify({ until: NOON + 2 * HOUR + 1000, blocks: 3, asked: [], side: [] }));
    await expect((await relaunch()).searchLaAnonima("papa")).resolves.toHaveLength(1);
  });

  it("searches dated ahead of now hold the next ones 10 minutes at most", async () => {
    await AsyncStorage.setItem(KEY, JSON.stringify({ until: 0, asked: Array(25).fill(NOON + 9000 * HOUR) }));
    const { m, saved } = await launch();
    await expect(m.searchLaAnonima("papa")).rejects.toMatchObject({ blocked: false, until: NOON + 10 * MIN });
    // Saved as counted from now: closing the app doesn't start the wait over.
    await AsyncStorage.setItem(KEY, (await saved())!);
    jest.setSystemTime(NOON + 10 * MIN);
    await expect((await relaunch()).searchLaAnonima("cebolla")).resolves.toHaveLength(1);
    await expect(m.searchLaAnonima("papa")).resolves.toHaveLength(1);
  });

  it("with the clock set back mid-wait, the cart asks again instead of waiting for the old time", async () => {
    await fetchCart(req());
    expect(cartState(req()).wait).toBe("turn");
    jest.setSystemTime(NOON - 24 * HOUR);
    expect(cartState(req())).toMatchObject({ wait: null, status: "loading" });
  });
});

describe("25 searches every 10 minutes", () => {
  it("the window survives closing the app", async () => {
    await fetchCart(req());
    pages = [];
    const m = await relaunch();
    await expect(m.searchLaAnonima("algo nuevo")).rejects.toMatchObject({ blocked: false });
    expect(pages).toEqual([]);
  });

  it("what is in the cache doesn't count, and still answers with the limit reached", async () => {
    await fetchCart(req());
    pages = [];
    resetCartCache();
    const again = await fetchCart(req());
    expect(pages).toEqual([]);
    expect(again.lines.filter((l) => l.status === "ok")).toHaveLength(25);
    expect(again.lines.filter((l) => l.wait)).toHaveLength(20);
  });

  it("the lines that weigh most in the total go first", async () => {
    await fetchCart(req());
    const cost = (l: (typeof LINES)[number]) => estimateLineCost(l.ingredientId, l.needed)!;
    const asked = LINES.filter((l) => pages.includes(ingredientsById.get(l.ingredientId)!.searchTerms[0]));
    const rest = LINES.filter((l) => !asked.includes(l));
    expect(asked).toHaveLength(25);
    expect(Math.min(...asked.map(cost))).toBeGreaterThanOrEqual(Math.max(...rest.map(cost)));
  });

  it("«Cambiar» and searches typed by hand can't use up the list's searches", async () => {
    for (let i = 0; i < 8; i++) await searchStore("laanonima", `algo ${"abcdefgh"[i]}`, { side: true });
    await expect(searchStore("laanonima", "algo más", { side: true })).rejects.toMatchObject({ blocked: false });
    const swap = await resolveCart(req("laanonima", LINES.slice(0, 5)), { side: true });
    expect(swap.lines.every((l) => l.status === "pending")).toBe(true);
    expect(pages).toHaveLength(8);
    const list = await fetchCart(req());
    expect(list.lines.filter((l) => l.status === "ok")).toHaveLength(17);
  });

  it("a redirect's page counts too", async () => {
    site = (term) => (term ? ({ ...res("", 302), headers: new Headers({ location: "/leches/n3_722/" }) } as Response) : res(pageOf("leche")));
    for (let i = 0; i < 13; i++) await searchStore("laanonima", `leche ${"abcdefghijklm"[i]}`);
    await expect(searchStore("laanonima", "otra")).rejects.toMatchObject({ blocked: false });
    expect(pages).toHaveLength(26);
  });

  it("every ingredient's first search goes before any second one", async () => {
    site = () => res('<div id="productos-container"></div>');
    const ings = [...ingredientsById.values()].filter((i) => i.searchTerms.length > 1).slice(0, 6);
    await resolveCart(req("laanonima", ings.map((i) => ({ ingredientId: i.id, needed: i.pack.size }))));
    expect(pages.slice(0, 6).sort()).toEqual(ings.map((i) => i.searchTerms[0]).sort());
    expect(pages.length).toBeGreaterThan(6);
  });

  it("a wait says nothing of the store: a real failure is still one", async () => {
    site = () => res("", 500);
    const data = await fetchCart(req());
    expect(storeHealth(data.lines).down).toBe(true);
    expect(cartState(req()).wait).toBeNull();
  });

  it("another store asks for everything at once, as before", async () => {
    global.fetch = jest.fn(async (url: string) => {
      pages.push(url);
      return { ...res(""), json: async () => ({ products: [] }) } as Response;
    }) as unknown as typeof fetch;
    const data = await fetchCart(req("carrefour"));
    expect(pages.length).toBeGreaterThanOrEqual(45);
    expect(data.lines.some((l) => l.wait)).toBe(false);
    expect(await AsyncStorage.getItem(KEY)).toBeNull();
  });
});

describe("Compras open the whole time", () => {
  let shown: CartView | null = null;
  const show = (c: CartView) => (shown = c);
  const state = { profile: null, plan: {}, store: "laanonima", history: [], wallet: null, capUsage: [], tweaks: { pantry: {}, productChoice: {}, qtyOverride: {} } } as unknown as AppState;
  function Cart() {
    const cart = useCart(state);
    useEffect(() => {
      show(cart);
    });
    return null;
  }
  const advance = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));

  it("25 prices come first and the rest on their own 10 minutes later, with no retry in between and no failure", async () => {
    mockEstimate = LINES.map((l) => ({ ...l, estCost: 100 }));
    const root = createRoot();
    await act(async () => root.render(<Cart />));
    await advance(2_000);
    expect(pages).toHaveLength(25);
    expect(shown).toMatchObject({ status: "ok", wait: "turn", estimated: true, stale: false });
    expect(shown!.pending.size).toBe(0);
    const ok = () => shown!.data!.lines.filter((l) => l.status === "ok").length;
    expect(ok()).toBe(25);

    await advance(5 * MIN);
    await act(async () => revalidateCarts());
    await advance(4 * MIN);
    expect(pages).toHaveLength(25);
    expect(global.fetch).toHaveBeenCalledTimes(25);

    await advance(MIN + 2_000);
    expect(pages).toHaveLength(45);
    expect(new Set(pages).size).toBe(45);
    expect(ok()).toBe(45);
    expect(shown).toMatchObject({ status: "ok", wait: null, estimated: false });
    expect(failures()).toEqual([]);
    await act(async () => root.unmount());
  });

  it("yesterday's prices stay on screen while today's wait their turn, without asking every 30 s", async () => {
    mockEstimate = LINES.map((l) => ({ ...l, estCost: 100 }));
    // Every price known since yesterday.
    await fetchCart(req("laanonima", LINES.slice(0, 25)));
    jest.setSystemTime(NOON + 11 * MIN);
    await fetchCart(req("laanonima", LINES.slice(25)));
    jest.setSystemTime(NOON + 24 * HOUR);
    pages = [];
    const root = createRoot();
    await act(async () => root.render(<Cart />));
    await advance(2_000);
    expect(pages).toHaveLength(25);
    expect(shown).toMatchObject({ status: "ok", wait: "turn", estimated: true });
    expect(shown!.data!.lines.filter((l) => l.status === "ok")).toHaveLength(45);
    await advance(ERROR_RETRY_MS * 10);
    expect(pages).toHaveLength(25);
    await advance(5 * MIN + 2_000);
    expect(pages).toHaveLength(45);
    expect(shown).toMatchObject({ status: "ok", wait: null, estimated: false });
    await act(async () => root.unmount());
  });

  it("reopened another day with the store not answering, yesterday's products stay and can be taken to the cart, as estimated", async () => {
    const lines = LINES.slice(0, 20);
    mockEstimate = lines.map((l) => ({ ...l, estCost: 100 }));
    await fetchCart(req("laanonima", lines));
    await jest.advanceTimersByTimeAsync(1_000);
    // Closed and opened the next day, with one amount changed.
    jest.setSystemTime(NOON + 24 * HOUR);
    resetCartCache();
    clearStoreCaches();
    mockEstimate[0] = { ...mockEstimate[0], needed: mockEstimate[0].needed * 3 };
    site = () => res("&nbsp;");
    await restoreCarts();
    const root = createRoot();
    await act(async () => root.render(<Cart />));
    await advance(2_000);
    expect(shown).toMatchObject({ status: "ok", wait: "blocked" });
    // The other amount has no answer to show: our estimate.
    expect(shown!.data!.lines.map((l) => l.status)).toEqual(["pending", ...Array(19).fill("ok")]);
    expect(handoffReady(shown!)).toBe(true);
    expect(shown!.data!.handoff).toMatchObject({ kind: "list", items: { length: 19 } });
    // Said as old: «estimado» by the total, and yesterday's date under the list.
    expect(shown!.estimated).toBe(true);
    expect(Date.parse(shown!.data!.fetchedAt)).toBeLessThan(NOON + HOUR);
    await act(async () => root.unmount());
    // Closed again while it waits: they are still saved.
    resetCartCache();
    await restoreCarts();
    expect(cartState(req("laanonima", lines)).derived!.data!.lines.filter((l) => l.status === "ok")).toHaveLength(19);
  });
});
