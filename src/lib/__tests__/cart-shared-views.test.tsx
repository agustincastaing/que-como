// Two screens on the same cart (Semana's WeekTotal and Compras both call useCart(app)) must end on the
// same total once the store answers, whichever of them asked. Bug: after «Cambiar», Semana stayed on
// «Unos $ 42.331 · estimado» while Compras, opened later, said «$ 43.898»: under the React Compiler
// (on in app.json, and in this suite through jest.config.js) the cart's memo dropped the cache
// version it never read, so a mounted useCart re-derived only when its request changed.

import { act } from "react";
import { createRoot } from "test-renderer";
import type { AppState } from "@/lib/app-state";
import { type CartRequestBody, type CartView, resetCartCache, useCart } from "@/lib/cart-client";
import { catalog } from "@/lib/catalog";
import { generatePlan, replaceMeal } from "@/lib/planner";
import type { Profile } from "@/lib/types";

/** Every line found at $ 1.000 a pack, one pack. */
function answer(req: CartRequestBody) {
  const { summarizeLines } = jest.requireActual("@/lib/cart");
  const lines = req.lines.map((l) => ({ ingredientId: l.ingredientId, needed: l.needed, status: "ok", product: { skuId: `s-${l.ingredientId}`, name: l.ingredientId, price: 1000 }, qty: 1, cost: 1000, covers: l.needed }));
  return { store: req.store, ...summarizeLines(req.store, lines), fetchedAt: new Date().toISOString() };
}

let gate: Promise<void> = Promise.resolve();
const mockResolve = jest.fn(async (req: CartRequestBody) => {
  await gate;
  return answer(req);
});
jest.mock("@/lib/cart", () => {
  const actual = jest.requireActual("@/lib/cart");
  return { ...actual, resolveCart: (req: CartRequestBody) => mockResolve(req) };
});

const profile: Profile = { adults: 2, kids: 0, budgetWeekly: 55000, diet: "omnivoro", avoidAllergens: [], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["cena"], days: 7, leftovers: false, store: "coto" };
const plan = generatePlan(profile, catalog, { seed: 7, startDate: new Date(2026, 10, 2) });
const base: AppState = { profile, plan, store: "coto", history: [], wallet: null, capUsage: [], tweaks: { pantry: {}, productChoice: {}, qtyOverride: {} } };

const seen: Record<string, CartView> = {};
const report = (name: string, cart: CartView) => {
  seen[name] = cart;
};
function Probe({ name, app }: { name: string; app: AppState }) {
  report(name, useCart(app));
  return null;
}

const settle = () => act(async () => new Promise((r) => setTimeout(r, 400)));

it("a cart already on screen catches up with prices that arrive later (swap on Semana, then Compras)", async () => {
  resetCartCache();
  const root = createRoot();
  await act(async () => root.render(<Probe name="semana" app={base} />));
  await settle();
  expect(seen.semana.estimated).toBe(false);
  expect(seen.semana.status).toBe("ok");

  // «Cambiar» the last dinner for a dish with ingredients the week didn't have.
  const last = plan.meals[plan.meals.length - 1];
  const swapped: AppState = { ...base, plan: replaceMeal(plan, last.day, last.meal, "merluza-al-horno", true) };
  let release!: () => void;
  gate = new Promise((r) => (release = r));
  await act(async () => root.render(<Probe name="semana" app={swapped} />));
  await settle();
  expect(seen.semana.estimated).toBe(true);
  expect(mockResolve).toHaveBeenCalledTimes(2);

  // The new prices come in; then the person opens Compras.
  release();
  await settle();
  await act(async () => root.render(<><Probe name="semana" app={swapped} /><Probe name="compras" app={swapped} /></>));
  await settle();

  expect(seen.compras.estimated).toBe(false);
  expect(seen.semana.estimated).toBe(false);
  expect(seen.semana.status).toBe("ok");
  expect(seen.semana.total).toBe(seen.compras.total);
  expect(seen.semana.data).toBe(seen.compras.data);
  await act(async () => root.unmount());
});

it("a second screen that didn't ask sees the answer to the first one's request", async () => {
  resetCartCache();
  gate = Promise.resolve();
  mockResolve.mockClear();
  const root = createRoot();
  let release!: () => void;
  gate = new Promise((r) => (release = r));
  await act(async () => root.render(<><Probe name="semana" app={base} /><Probe name="compras" app={base} /></>));
  await settle();
  // One request for both.
  expect(mockResolve).toHaveBeenCalledTimes(1);
  expect(seen.semana.status).toBe("loading");
  release();
  await settle();
  for (const name of ["semana", "compras"]) {
    expect(seen[name].status).toBe("ok");
    expect(seen[name].estimated).toBe(false);
  }
  expect(seen.semana.total).toBe(seen.compras.total);
  await act(async () => root.unmount());
});
