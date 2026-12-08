// Compras in the hand: one haptic per tap on a row's checkbox. The tap that leaves an aisle all ticked is a
// success instead of the tick; a row back on the list that takes the total over the budget is a warning
// instead of the tick; nothing buzzes on load; a pulled refresh lands with one soft tick.
// Renders the real CartView over a faked store answer ($ 1.000 per line) and counts expo-haptics calls.

import * as Haptics from "expo-haptics";
import { act } from "react";
import { createRoot, type Root } from "test-renderer";
import { CartView } from "@/features/cart/CartView";
import { hydrateAppState, setState } from "@/lib/app-state";
import { resetCartCache } from "@/lib/cart-client";
import { catalog, ingredientsById } from "@/lib/catalog";
import { estimateFor, shortIngredientName } from "@/lib/derive";
import { generatePlan } from "@/lib/planner";
import type { Profile } from "@/lib/types";

jest.mock("expo-haptics", () => ({
  selectionAsync: jest.fn(() => Promise.resolve()),
  impactAsync: jest.fn(() => Promise.resolve()),
  notificationAsync: jest.fn(() => Promise.resolve()),
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" },
  NotificationFeedbackType: { Success: "success", Warning: "warning", Error: "error" },
}));
jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("expo-router", () => ({ router: { push: jest.fn() }, useIsFocused: () => true, useFocusEffect: () => {}, useSegments: () => ["(tabs)", "compras"] }));
jest.mock("expo-notifications", () => ({}));
jest.mock("react-native-webview", () => ({ WebView: () => null }));
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  const Image = (props: object) => <View {...props} />;
  Image.prefetch = () => Promise.resolve(true);
  return { Image };
});
// The store answers every line at once (one product each).
jest.mock("@/lib/cart", () => {
  const actual = jest.requireActual("@/lib/cart");
  const answer = (req: { store: string; lines: { ingredientId: string; needed: number }[] }) => {
    const lines = req.lines.map((l) => ({
      ingredientId: l.ingredientId,
      needed: l.needed,
      status: "ok",
      product: { store: req.store, skuId: `sku-${l.ingredientId}`, productId: l.ingredientId, name: `Producto ${l.ingredientId}`, price: 1000, listPrice: 1000, image: null },
      qty: 1,
      cost: 1000,
      covers: l.needed,
    }));
    return { store: req.store, ...actual.summarizeLines(req.store, lines), fetchedAt: new Date().toISOString() };
  };
  return { ...actual, resolveCart: async (req: never) => answer(req) };
});

const profile: Profile = {
  adults: 2,
  kids: 1,
  budgetWeekly: 10_000_000,
  diet: "omnivoro",
  avoidAllergens: [],
  dislikedProteins: [],
  dislikedIngredients: [],
  time: "normal",
  meals: ["almuerzo", "cena"],
  days: 7,
  leftovers: false,
  store: "coto",
};
const plan = generatePlan(profile, catalog, { seed: 42, startDate: new Date(2026, 10, 2) });
const lines = estimateFor(plan);
// An aisle with at least two rows, to complete it.
const byAisle = new Map<string, string[]>();
for (const l of lines) {
  const cat = ingredientsById.get(l.ingredientId)?.category ?? "almacen";
  byAisle.set(cat, [...(byAisle.get(cat) ?? []), l.ingredientId]);
}
const aisle = [...byAisle.values()].find((ids) => ids.length >= 2)!;

jest.setTimeout(30_000);

const taps = () => (Haptics.selectionAsync as jest.Mock).mock.calls.length;
const notes = (kind: string) => (Haptics.notificationAsync as jest.Mock).mock.calls.filter(([k]) => k === kind).length;
const softs = () => (Haptics.impactAsync as jest.Mock).mock.calls.filter(([k]) => k === "light").length;

const settle = async () => {
  for (let i = 0; i < 4; i++) await act(async () => new Promise((r) => setTimeout(r, 400)));
};

async function open(budget: number) {
  resetCartCache();
  await hydrateAppState();
  setState({ profile: { ...profile, budgetWeekly: budget }, plan, store: "coto", tweaks: { pantry: {}, productChoice: {}, qtyOverride: {} } as never });
  const root = createRoot();
  await act(async () => root.render(<CartView />));
  await settle();
  return root;
}

/** The handler of the row's checkbox («Ya tengo …»), as a tap calls it. */
async function tick(root: Root, id: string) {
  const label = `Ya tengo ${shortIngredientName(id).toLowerCase()}`;
  const host = root.container.queryAll((n) => n.props.accessibilityLabel === label && n.props.accessibilityRole === "checkbox")[0];
  let fiber = host?.unstable_fiber ?? null;
  while (fiber && typeof fiber.memoizedProps?.onPress !== "function") fiber = fiber.return;
  if (!fiber) throw new Error(`no «${label}»`);
  await act(async () => fiber.memoizedProps.onPress());
  await settle();
}

beforeEach(() => jest.clearAllMocks());

it("nothing buzzes while Compras loads, even over the budget", async () => {
  const root = await open(1000);
  expect([taps(), notes("warning"), notes("success"), softs()]).toEqual([0, 0, 0, 0]);
  await act(async () => root.unmount());
});

it("the tap that completes an aisle is a success instead of the tick", async () => {
  const root = await open(10_000_000);
  for (const id of aisle.slice(0, -1)) await tick(root, id);
  expect([taps(), notes("success")]).toEqual([aisle.length - 1, 0]);
  await tick(root, aisle[aisle.length - 1]);
  expect([taps(), notes("success")]).toEqual([aisle.length - 1, 1]);
  // Un-ticking one: a plain tick.
  await tick(root, aisle[0]);
  expect([taps(), notes("success")]).toEqual([aisle.length, 1]);
  await act(async () => root.unmount());
});

it("a row back on the list that takes the total over the budget warns instead of ticking; back under says nothing", async () => {
  // $ 1.000 a line: all of them is over by 500 once one is left out.
  const root = await open(lines.length * 1000 - 500);
  const id = aisle[0];
  // Over the budget at load: nothing.
  expect(notes("warning")).toBe(0);
  await tick(root, id); // under now: a tick
  expect([taps(), notes("warning")]).toEqual([1, 0]);
  await tick(root, id); // back on the list: over
  expect([taps(), notes("warning")]).toEqual([1, 1]);
  await tick(root, id); // under again: a tick, nothing else
  expect([taps(), notes("warning")]).toEqual([2, 1]);
  await act(async () => root.unmount());
});

const pullable = (root: Root) => root.container.queryAll((n) => typeof n.props.refreshControl === "object" && n.props.refreshControl !== null)[0];

it("a pulled refresh lands with one soft tick", async () => {
  const root = await open(10_000_000);
  await act(async () => pullable(root).props.refreshControl.props.onRefresh());
  await act(async () => pullable(root).props.onScrollEndDrag());
  await settle();
  expect(softs()).toBe(1);
  await act(async () => root.unmount());
});

// iOS drops an end of refreshing that comes while the finger is still down: the spinner would turn for good.
it("the pull's spinner waits for the finger to let go, even when the answer is already in", async () => {
  const root = await open(10_000_000);
  await act(async () => pullable(root).props.refreshControl.props.onRefresh());
  await settle(); // the store answered
  expect(pullable(root).props.refreshControl.props.refreshing).toBe(true);
  await act(async () => pullable(root).props.onScrollEndDrag());
  expect(pullable(root).props.refreshControl.props.refreshing).toBe(false);
  await act(async () => root.unmount());
});
