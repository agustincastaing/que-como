// ComparePrefetch (root layout): the two default comparisons start behind Semana, but only after
// the current store's whole list is in, in background mode (2 store calls at once), and once.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { act } from "react";
import { createRoot } from "test-renderer";
import { ComparePrefetch } from "@/features/cart/ComparePrefetch";
import { getState, hydrateAppState, setState, useAppState } from "@/lib/app-state";
import { buildRequest, FRESH_TTL, requestKey, resetCartCache, restoreCarts, useCart } from "@/lib/cart-client";
import { catalog } from "@/lib/catalog";
import { generatePlan } from "@/lib/planner";
import { STORAGE_KEYS } from "@/lib/storage";
import type { Profile } from "@/lib/types";

// React Native has it; jest's environment doesn't.
const g = globalThis as unknown as { requestIdleCallback?: (cb: () => void) => number; cancelIdleCallback?: (h: number) => void };
g.requestIdleCallback ??= (cb) => setTimeout(cb, 0) as unknown as number;
g.cancelIdleCallback ??= (h) => clearTimeout(h);

type Req = { store: string; lines: { ingredientId: string; needed: number }[] };
const mockCalls: { store: string; lines: number; concurrency?: number }[] = [];
let mockReleaseMain: (() => void) | null = null;

jest.mock("@/lib/cart", () => {
  const actual = jest.requireActual("@/lib/cart");
  const answer = (req: Req) => {
    const lines = req.lines.map((l) => ({ ingredientId: l.ingredientId, needed: l.needed, status: "ok", product: { store: req.store, skuId: `sku-${l.ingredientId}`, productId: l.ingredientId, name: l.ingredientId, price: 100, listPrice: 100, image: null }, qty: 1, cost: 100 }));
    return { store: req.store, ...actual.summarizeLines(req.store, lines), fetchedAt: new Date().toISOString() };
  };
  return {
    ...actual,
    resolveCart: (req: Req, opts: { concurrency?: number } = {}) => {
      mockCalls.push({ store: req.store, lines: req.lines.length, concurrency: opts.concurrency });
      // The current store's list answers when the test says so.
      if (req.store === "coto") return new Promise((r) => (mockReleaseMain = () => r(answer(req))));
      return Promise.resolve(answer(req));
    },
  };
});

const profile: Profile = { adults: 2, kids: 1, budgetWeekly: 120000, diet: "omnivoro", avoidAllergens: ["gluten"], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["cena"], days: 5, leftovers: false, store: "coto" };
const plan = generatePlan(profile, catalog, { seed: 3, startDate: new Date(2026, 10, 2) });

/** Semana: asks for the current store's list. */
function Semana() {
  const app = useAppState();
  useCart(app);
  return null;
}

// Short act() windows: React applies the state set inside one only when it ends.
async function wait(ms: number) {
  for (let t = 0; t < ms; t += 100) await act(async () => new Promise((r) => setTimeout(r, 100)));
}

jest.setTimeout(20_000);

it("starts Día and Carrefour once Coto's list is in, without Compras open", async () => {
  resetCartCache();
  await hydrateAppState();
  setState({ profile, plan, store: "coto" });
  const root = createRoot();
  await act(async () =>
    root.render(
      <>
        <Semana />
        <ComparePrefetch />
      </>,
    ),
  );
  await wait(2500);
  // Only the list on screen while it loads.
  expect(mockCalls.map((c) => c.store)).toEqual(["coto"]);

  await act(async () => mockReleaseMain?.());
  await wait(3500);
  const others = mockCalls.filter((c) => c.store !== "coto");
  expect(others.map((c) => c.store).sort()).toEqual(["carrefour", "dia"]);
  // Background mode: fewer store calls at once than the list itself.
  for (const c of others) expect(c.concurrency).toBe(2);
  // The whole list at each store, asked once.
  for (const c of others) expect(c.lines).toBe(mockCalls[0].lines);

  // Nothing more while nothing changes.
  const n = mockCalls.length;
  await wait(1500);
  expect(mockCalls.length).toBe(n);
  await act(async () => root.unmount());
});

it("old lines from a previous session: waits for the list asked again, not for the saved one", async () => {
  // A relaunch the next day: every Coto line is saved but past FRESH_TTL, so the whole list is asked again.
  resetCartCache();
  mockCalls.length = 0;
  mockReleaseMain = null;
  await hydrateAppState();
  setState({ profile, plan, store: "coto" });
  const req = buildRequest(getState())!;
  const ctx = JSON.stringify(JSON.parse(requestKey(req)).slice(0, 3));
  const amount = (id: string, needed: number) => (catalog.ingredients.get(id)?.pack.unit === "u" ? Math.round(needed * 100) / 100 : Math.round(needed));
  const saved = req.lines.map((l) => [
    JSON.stringify([ctx, l.ingredientId, amount(l.ingredientId, l.needed), ""]),
    Date.now() - FRESH_TTL - 3600_000,
    { ingredientId: l.ingredientId, needed: l.needed, status: "ok", product: { skuId: `old-${l.ingredientId}`, name: l.ingredientId, price: 90 }, qty: 1, cost: 90 },
  ]);
  await AsyncStorage.setItem(STORAGE_KEYS.carts, JSON.stringify(saved));
  await act(async () => restoreCarts());
  const root = createRoot();
  await act(async () =>
    root.render(
      <>
        <Semana />
        <ComparePrefetch />
      </>,
    ),
  );
  await wait(3500);
  // The saved list is complete, but it is being re-fetched whole: the comparisons don't compete with it.
  expect(mockCalls.map((c) => c.store)).toEqual(["coto"]);

  await act(async () => mockReleaseMain?.());
  await wait(3500);
  expect(mockCalls.filter((c) => c.store !== "coto").map((c) => c.store).sort()).toEqual(["carrefour", "dia"]);
  await act(async () => root.unmount());
  await AsyncStorage.clear();
});
