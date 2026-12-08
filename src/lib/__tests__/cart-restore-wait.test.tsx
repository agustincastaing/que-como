// The splash no longer waits for the saved carts: a cart on screen waits for them before asking
// the store, so a launch with fresh saved lines makes no requests.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { act } from "react";
import { createRoot } from "test-renderer";
import type { AppState } from "@/lib/app-state";
import { buildRequest, requestKey, resetCartCache, restoreCarts, useCart } from "@/lib/cart-client";
import { catalog } from "@/lib/catalog";
import { generatePlan } from "@/lib/planner";
import type { Profile } from "@/lib/types";

const mockResolve = jest.fn();
jest.mock("@/lib/cart", () => {
  const actual = jest.requireActual("@/lib/cart");
  return { ...actual, resolveCart: (req: unknown) => mockResolve(req) };
});

const profile: Profile = { adults: 2, kids: 0, budgetWeekly: 60000, diet: "omnivoro", avoidAllergens: [], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["cena"], days: 3, leftovers: false, store: "coto" };
const plan = generatePlan(profile, catalog, { seed: 7, startDate: new Date(2026, 10, 2) });
const state: AppState = { profile, plan, store: "coto", history: [], wallet: null, capUsage: [], tweaks: { pantry: {}, productChoice: {}, qtyOverride: {} } };

function Cart() {
  useCart(state);
  return null;
}

it("doesn't fetch lines that are still being restored", async () => {
  resetCartCache();
  const req = buildRequest(state)!;
  const ctx = JSON.parse(requestKey(req)).slice(0, 3);
  const amount = (id: string, needed: number) => (catalog.ingredients.get(id)?.pack.unit === "u" ? Math.round(needed * 100) / 100 : Math.round(needed));
  const saved = req.lines.map((l) => [
    JSON.stringify([JSON.stringify(ctx), l.ingredientId, amount(l.ingredientId, l.needed), ""]),
    Date.now() - 3600_000,
    { ingredientId: l.ingredientId, needed: l.needed, status: "ok", product: { skuId: `s-${l.ingredientId}`, name: l.ingredientId, price: 100 }, qty: 1, cost: 100 },
  ]);
  // A slow read: the screen is up before the saved lines are.
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  jest.spyOn(AsyncStorage, "getItem").mockImplementation(async () => {
    await gate;
    return JSON.stringify(saved);
  });
  const restoring = restoreCarts();
  const root = createRoot();
  await act(async () => root.render(<Cart />));
  await act(async () => new Promise((r) => setTimeout(r, 50)));
  expect(mockResolve).not.toHaveBeenCalled();
  release();
  await act(async () => restoring);
  await act(async () => new Promise((r) => setTimeout(r, 50)));
  expect(mockResolve).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

it("asks the store once the saved lines are in, when none of them were for this cart", async () => {
  resetCartCache();
  mockResolve.mockReset();
  // Held until the end of the test, then answered: a promise that never settles would leave fetchCart's 25 s timeout running after the test.
  let answer!: () => void;
  mockResolve.mockImplementation((req: { store: string }) => new Promise((r) => (answer = () => r({ store: req.store, lines: [], total: 0, estimatedTotal: 0, handoff: { kind: "list", items: [] }, fetchedAt: new Date().toISOString() }))));
  // Nothing saved, read slowly: the cart is on screen, waiting, before the read ends.
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  jest.spyOn(AsyncStorage, "getItem").mockImplementation(async () => {
    await gate;
    return null;
  });
  const restoring = restoreCarts();
  const root = createRoot();
  await act(async () => root.render(<Cart />));
  await act(async () => new Promise((r) => setTimeout(r, 50)));
  expect(mockResolve).not.toHaveBeenCalled();
  // Same lines missing before and after: only the end of the wait can start the fetch (it isn't a constant to the React Compiler).
  release();
  await act(async () => restoring);
  await act(async () => new Promise((r) => setTimeout(r, 50)));
  expect(mockResolve).toHaveBeenCalledTimes(1);
  await act(async () => answer());
  await act(async () => root.unmount());
  resetCartCache();
});
