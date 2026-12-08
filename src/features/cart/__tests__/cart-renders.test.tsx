// Compras' rows: ticking "ya lo tengo" re-renders the ticked row, not the whole list (memo(CartLine,
// sameRow) with stable callbacks), and none are built at launch while the tab isn't open (NativeTabs
// mounts every tab). Renders the real CartView over a faked store answer and counts CartLine renders.

import { act } from "react";
import { createRoot } from "test-renderer";
import { hydrateAppState, setState } from "@/lib/app-state";
import { resetCartCache } from "@/lib/cart-client";
import { catalog } from "@/lib/catalog";
import { estimateFor } from "@/lib/derive";
import { withHave } from "@/lib/pantry";
import { generatePlan } from "@/lib/planner";
import type { Profile } from "@/lib/types";

const mockRenders = new Map<string, number>();
let mockFocused = true;

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("expo-router", () => ({ router: { push: jest.fn() }, useIsFocused: () => mockFocused, useFocusEffect: () => {}, useSegments: () => ["(tabs)", "compras"] }));
jest.mock("expo-notifications", () => ({}));
jest.mock("react-native-webview", () => ({ WebView: () => null }));
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  const Image = (props: object) => <View {...props} />;
  Image.prefetch = () => Promise.resolve(true);
  return { Image };
});
// The real memo(CartLine, sameRow), with a counter: same props comparison, counts every time its body runs.
jest.mock("@/features/cart/CartLine", () => {
  const actual = jest.requireActual("@/features/cart/CartLine");
  const { memo: m } = require("react");
  const Inner = actual.CartLine.type;
  return {
    ...actual,
    CartLine: m(function CountedCartLine(props: { line: { ingredientId: string } }) {
      "use no memo";
      mockRenders.set(props.line.ingredientId, (mockRenders.get(props.line.ingredientId) ?? 0) + 1);
      return Inner(props);
    }, actual.CartLine.compare),
  };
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
  budgetWeekly: 120000,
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

// The first test pays for loading the whole CartView tree cold: over 5 s on the CI runner.
jest.setTimeout(30_000);

beforeEach(() => {
  mockRenders.clear();
  mockFocused = true;
});

it("builds no rows at launch while Compras isn't the open tab", async () => {
  resetCartCache();
  await hydrateAppState();
  setState({ profile, plan, store: "coto" });
  mockFocused = false;
  const { CartView } = require("@/features/cart/CartView");
  const root = createRoot();
  await act(async () => root.render(<CartView />));
  for (let i = 0; i < 3; i++) await act(async () => new Promise((r) => setTimeout(r, 400)));
  const rendered = [...mockRenders.values()].reduce((a, b) => a + b, 0);
  await act(async () => root.unmount());
  expect(rendered).toBe(0);
});

it("ticking one row re-renders that row only", async () => {
  resetCartCache();
  await hydrateAppState();
  setState({ profile, plan, store: "coto" });
  const { CartView } = require("@/features/cart/CartView");
  const root = createRoot();
  await act(async () => root.render(<CartView />));
  // Let the (faked) store answer and the list settle.
  for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 400)));
  const rows = mockRenders.size;
  // Without rows on screen, "no more than two renders" would pass on an empty list.
  expect(rows).toBeGreaterThan(0);
  mockRenders.clear();

  const id = estimateFor(plan)[0].ingredientId;
  await act(async () => setState((st) => ({ tweaks: { ...st.tweaks, pantry: withHave(st.tweaks.pantry, id, true) } })));
  for (let i = 0; i < 3; i++) await act(async () => new Promise((r) => setTimeout(r, 400)));

  const rendered = [...mockRenders.values()].reduce((a, b) => a + b, 0);
  await act(async () => root.unmount());
  expect(rendered).toBeLessThanOrEqual(2);
});
