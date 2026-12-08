// «Probá de nuevo» on prices that failed asks the store again for those lines only. It used to re-fetch
// the whole cart with force: every tap started a full run and the whole list went to «Actualizando
// precios» for up to 25 s, on top of whatever was still running.

import { act, useEffect } from "react";
import { createRoot } from "test-renderer";
import type { AppState } from "@/lib/app-state";
import type { CartRequest, ResolveOptions, ResolvedLine } from "@/lib/cart";
import { buildRequest, type CartView, resetCartCache, useCart } from "@/lib/cart-client";
import { catalog } from "@/lib/catalog";
import { generatePlan } from "@/lib/planner";
import type { Profile } from "@/lib/types";

const mockResolve = jest.fn();
jest.mock("@/lib/cart", () => {
  const actual = jest.requireActual("@/lib/cart");
  return { ...actual, resolveCart: (req: unknown, opts: unknown) => mockResolve(req, opts) };
});

const profile: Profile = { adults: 2, kids: 0, budgetWeekly: 60000, diet: "omnivoro", avoidAllergens: [], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["cena"], days: 3, leftovers: false, store: "coto" };
const plan = generatePlan(profile, catalog, { seed: 7, startDate: new Date(2026, 10, 2) });
const state: AppState = { profile, plan, store: "coto", history: [], wallet: null, capUsage: [], tweaks: { pantry: {}, productChoice: {}, qtyOverride: {} } };

const ok = (l: CartRequest["lines"][number]): ResolvedLine => ({ ingredientId: l.ingredientId, needed: l.needed, status: "ok", product: { skuId: `s-${l.ingredientId}`, name: l.ingredientId, price: 100 } as ResolvedLine["product"], qty: 1, cost: 100 });

let shown: CartView | null = null;
const show = (cart: CartView) => (shown = cart);
function Cart() {
  const cart = useCart(state);
  useEffect(() => {
    show(cart);
  });
  return null;
}

beforeEach(() => {
  jest.useFakeTimers();
  resetCartCache();
  mockResolve.mockReset();
});
afterEach(() => jest.useRealTimers());

it("asks again for the lines that failed only, and the rest of the list doesn't go back to loading", async () => {
  const lines = buildRequest(state)!.lines;
  expect(lines.length).toBeGreaterThan(4);
  const stuck = new Set(lines.slice(0, 2).map((l) => l.ingredientId));
  // The store answers every line but two, then hangs: the cart times out at 25 s.
  mockResolve.mockImplementationOnce((req: CartRequest, opts: ResolveOptions = {}) => {
    req.lines.forEach((l, i) => {
      if (!stuck.has(l.ingredientId)) setTimeout(() => opts.onLine?.(ok(l), i), 100);
    });
    return new Promise(() => {});
  });
  const root = createRoot();
  await act(async () => root.render(<Cart />));
  await act(async () => jest.advanceTimersByTimeAsync(26_000));
  expect(shown!.status).toBe("error");
  expect(shown!.data!.lines.filter((l) => l.status === "error").map((l) => l.ingredientId).sort()).toEqual([...stuck].sort());
  expect(mockResolve).toHaveBeenCalledTimes(1);

  // «Probá de nuevo»: the store is back.
  let answer!: () => void;
  mockResolve.mockImplementationOnce((req: CartRequest, opts: ResolveOptions = {}) => {
    const { summarizeLines } = jest.requireActual("@/lib/cart");
    return new Promise((resolve) => {
      answer = () => {
        req.lines.forEach((l, i) => opts.onLine?.(ok(l), i));
        resolve({ store: req.store, ...summarizeLines(req.store, req.lines.map(ok)), fetchedAt: new Date().toISOString() });
      };
    });
  });
  await act(async () => shown!.retryFailed());
  await act(async () => jest.advanceTimersByTimeAsync(400));
  expect(mockResolve).toHaveBeenCalledTimes(2);
  expect((mockResolve.mock.calls[1][0] as CartRequest).lines.map((l) => l.ingredientId).sort()).toEqual([...stuck].sort());
  // Only those two show as loading; the list keeps its prices.
  expect(shown!.refreshing).toBe(false);
  expect([...shown!.pending].sort()).toEqual([...stuck].sort());
  await act(async () => answer());
  await act(async () => jest.advanceTimersByTimeAsync(400));
  expect(shown!.status).toBe("ok");
  expect(shown!.estimated).toBe(false);
  await act(async () => root.unmount());
});

it("with nothing failed it asks for the whole list again (a refresh that failed offline)", async () => {
  const lines = buildRequest(state)!.lines;
  mockResolve.mockImplementation((req: CartRequest) => {
    const { summarizeLines } = jest.requireActual("@/lib/cart");
    return Promise.resolve({ store: req.store, ...summarizeLines(req.store, req.lines.map(ok)), fetchedAt: new Date().toISOString() });
  });
  const root = createRoot();
  await act(async () => root.render(<Cart />));
  await act(async () => jest.advanceTimersByTimeAsync(400));
  expect(shown!.status).toBe("ok");
  await act(async () => shown!.retryFailed());
  await act(async () => jest.advanceTimersByTimeAsync(400));
  expect(mockResolve).toHaveBeenCalledTimes(2);
  expect((mockResolve.mock.calls[1][0] as CartRequest).lines).toHaveLength(lines.length);
  await act(async () => root.unmount());
});
