// Semana's money line and Compras' total are the same number, from the same cart (useCart), also
// right after a swap or a budget change, and it says "estimado" while part of it is our estimate.
// Persona test 2026-11-01 (bug 1): Semana kept «$ 66.710 · te sobran $ 3.290» after a swap while
// Compras said «$ 76.273 · te pasás $ 6.273», until a relaunch.

import { act, useEffect } from "react";
import { createRoot } from "test-renderer";
import type { AppState } from "@/lib/app-state";
import type { CartRequest } from "@/lib/cart";
import { WeekTotal } from "@/features/plan/WeekTotal";
import { type CartView, resetCartCache, useCart } from "@/lib/cart-client";
import { catalog } from "@/lib/catalog";
import { formatArs } from "@/lib/format";
import { generatePlan, replaceMeal, swapCandidates } from "@/lib/planner";
import type { Profile } from "@/lib/types";

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("expo-router", () => ({ router: { navigate: jest.fn(), push: jest.fn() }, useLocalSearchParams: () => ({}), useIsFocused: () => true }));
jest.mock("expo-notifications", () => ({}));
jest.mock("react-native-webview", () => ({ WebView: () => null }));

// The store: every line at $ 1.000 more than our estimate would say, answered when `gate` opens.
let gate: Promise<void> = Promise.resolve();
const mockResolve = jest.fn();
jest.mock("@/lib/cart", () => {
  const actual = jest.requireActual("@/lib/cart");
  return { ...actual, resolveCart: (req: unknown, opts: unknown) => mockResolve(req, opts) };
});
beforeEach(() => {
  resetCartCache();
  gate = Promise.resolve();
  mockResolve.mockImplementation(async (req: CartRequest) => {
    await gate;
    const { summarizeLines } = jest.requireActual("@/lib/cart");
    const lines = req.lines.map((l) => ({
      ingredientId: l.ingredientId,
      needed: l.needed,
      status: "ok",
      product: { store: req.store, skuId: `sku-${l.ingredientId}`, productId: l.ingredientId, name: l.ingredientId, price: 3000, image: null },
      qty: 1,
      cost: 3000,
      covers: l.needed,
    }));
    return { store: req.store, ...summarizeLines(req.store, lines), fetchedAt: new Date().toISOString() };
  });
});

const profile: Profile = { adults: 2, kids: 2, budgetWeekly: 70_000, diet: "omnivoro", avoidAllergens: ["gluten"], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["cena"], days: 5, leftovers: false, store: "coto" };
const plan = generatePlan(profile, catalog, { seed: 99, startDate: new Date(2026, 10, 2, 12) });
const state = (p = plan, over: Partial<AppState> = {}): AppState => ({ profile, plan: p, store: "coto", history: [], wallet: null, capUsage: [], tweaks: { pantry: {}, productChoice: {}, qtyOverride: {} }, ...over });

let shown: CartView | null = null;
const show = (cart: CartView) => (shown = cart);
function Week({ app }: { app: AppState }) {
  const cart = useCart(app);
  // What Compras would show: the same hook over the same state.
  useEffect(() => {
    show(cart);
  });
  return <WeekTotal cart={cart} budget={app.profile!.budgetWeekly} storeName="Coto Digital" />;
}

const settle = async () => {
  for (let i = 0; i < 4; i++) await act(async () => new Promise((r) => setTimeout(r, 350)));
};

function line(root: ReturnType<typeof createRoot>): string {
  const [node] = root.container.queryAll((n) => n.props?.accessibilityHint === "Abre la lista de compras");
  return node.props.accessibilityLabel as string;
}

it("after a swap Semana shows Compras' new total at once, «… · estimado» until the new prices are in", async () => {
  const root = createRoot();
  await act(async () => root.render(<Week app={state()} />));
  await settle();
  const before = shown!.total;
  expect(shown!.estimated).toBe(false);
  expect(line(root)).toBe(`${formatArs(before)} en Coto Digital, ${before > 70_000 ? `te pasás ${formatArs(before - 70_000)}` : `te sobran ${formatArs(70_000 - before)}`}`);

  // A swap that brings new ingredients: their prices are on their way.
  const slot = plan.meals[1];
  const other = swapCandidates(plan, slot.day, slot.meal, profile, catalog, 12).find((r) => r.ingredients.some((ri) => !plan.meals.some((m) => catalog.recipes.find((x) => x.id === m.recipeId)!.ingredients.some((i) => i.ingredientId === ri.ingredientId))))!;
  let open!: () => void;
  gate = new Promise((r) => (open = r));
  await act(async () => root.render(<Week app={state(replaceMeal(plan, slot.day, slot.meal, other.id, true))} />));
  await settle();
  const during = shown!;
  expect(during.status).toBe("loading");
  expect(during.estimated).toBe(true);
  // The number Compras shows (cart.total), not the one from before the swap.
  expect(during.total).not.toBe(before);
  expect(line(root)).toMatch(new RegExp(`^${formatArs(during.total).replace("$", "\\$")} en Coto Digital, estimado, te (sobran|pasás) `));

  await act(async () => open());
  await settle();
  expect(shown!.estimated).toBe(false);
  expect(line(root).startsWith(`${formatArs(shown!.total)} en Coto Digital, `)).toBe(true);
  await act(async () => root.unmount());
});

it("a store that fails on some lines leaves the figure marked «estimado», never passed off as the store's", async () => {
  mockResolve.mockImplementationOnce(async (req: CartRequest) => {
    const { summarizeLines } = jest.requireActual("@/lib/cart");
    const lines = req.lines.map((l, i) => (i === 0 ? { ingredientId: l.ingredientId, needed: l.needed, status: "error", estCost: 2000 } : { ingredientId: l.ingredientId, needed: l.needed, status: "ok", product: { skuId: `s${i}`, name: "x", price: 3000 }, qty: 1, cost: 3000, covers: l.needed }));
    return { store: req.store, ...summarizeLines(req.store, lines), fetchedAt: new Date().toISOString() };
  });
  const root = createRoot();
  await act(async () => root.render(<Week app={state()} />));
  await settle();
  expect(shown!.status).toBe("ok");
  expect(shown!.estimated).toBe(true);
  expect(line(root)).toMatch(/^\$\s[\d.]+ en Coto Digital, estimado, /);
  await act(async () => root.unmount());
});

it("products the store doesn't carry: the store's figure, saying how many are at our estimate (as Compras' notice does)", async () => {
  mockResolve.mockImplementationOnce(async (req: CartRequest) => {
    const { summarizeLines } = jest.requireActual("@/lib/cart");
    const lines = req.lines.map((l, i) => (i < 2 ? { ingredientId: l.ingredientId, needed: l.needed, status: "not-found", estCost: 2000 } : { ingredientId: l.ingredientId, needed: l.needed, status: "ok", product: { skuId: `s${i}`, name: "x", price: 3000 }, qty: 1, cost: 3000, covers: l.needed }));
    return { store: req.store, ...summarizeLines(req.store, lines), fetchedAt: new Date().toISOString() };
  });
  const root = createRoot();
  await act(async () => root.render(<Week app={state()} />));
  await settle();
  expect(shown!.status).toBe("ok");
  expect(shown!.estimated).toBe(false);
  expect(line(root)).toMatch(new RegExp(`^${formatArs(shown!.total).replace("$", "\\$")} en Coto Digital, 2 productos a precio estimado, te (sobran|pasás) `));
  await act(async () => root.unmount());
});
