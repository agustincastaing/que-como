// The two ways into «Ir al súper con la lista»: under «Llevar al carrito», and in the sheet that asks for the
// store's account. A double tap opens it once, and «Cart Viewed» says how much of it is ticked.

import { act } from "react";
import { createRoot, type Root } from "test-renderer";
import { hydrateAppState, resetAppStateForTests, setState } from "@/lib/app-state";
import { resetCartCache } from "@/lib/cart-client";
import { catalog } from "@/lib/catalog";
import { generatePlan } from "@/lib/planner";
import { shoppingLines, tweakPicked } from "@/lib/shopping-list";
import type { Profile } from "@/lib/types";
import { CartView } from "../CartView";

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
const mockPush = jest.fn();
/** Runs what the screen does each time it comes to the front. */
let mockFocus = () => {};
jest.mock("expo-router", () => {
  const { useEffect } = require("react");
  return {
    router: { push: (to: string) => mockPush(to) },
    useIsFocused: () => true,
    useFocusEffect: (run: () => void) =>
      useEffect(() => {
        const before = mockFocus;
        mockFocus = () => (before(), run());
        run();
      }, [run]),
    useSegments: () => ["(tabs)", "compras"],
  };
});
jest.mock("expo-notifications", () => ({ IosAuthorizationStatus: { PROVISIONAL: 3, EPHEMERAL: 4 } }));
jest.mock("react-native-webview", () => ({ WebView: () => null }));
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  const Image = (props: object) => <View {...props} />;
  Image.prefetch = () => Promise.resolve(true);
  return { Image };
});
const mockTrack = jest.fn();
jest.mock("@/lib/analytics", () => ({ ...jest.requireActual("@/lib/analytics"), track: (...a: unknown[]) => mockTrack(...a) }));
// The store answers every line at once: Coto hands off as a list, through its own sheet.
jest.mock("@/lib/cart", () => {
  const actual = jest.requireActual("@/lib/cart");
  return {
    ...actual,
    resolveCart: async (req: { store: string; lines: { ingredientId: string; needed: number }[] }) => {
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
    },
  };
});

const profile: Profile = {
  adults: 2,
  kids: 0,
  budgetWeekly: 120000,
  diet: "omnivoro",
  avoidAllergens: [],
  dislikedProteins: [],
  dislikedIngredients: [],
  time: "normal",
  meals: ["cena"],
  days: 5,
  leftovers: false,
  store: "coto",
};
const plan = generatePlan(profile, catalog, { seed: 7, startDate: new Date() });

const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function press(root: Root, label: string, times = 1) {
  const host = root.container.queryAll((n) => n.props.accessibilityLabel === label && n.props.accessibilityRole === "button").at(-1);
  let fiber = host?.unstable_fiber ?? null;
  while (fiber && !(fiber.memoizedProps?.label === label && typeof fiber.memoizedProps.onPress === "function")) fiber = fiber.return;
  if (!fiber) throw new Error(`no «${label}»`);
  const onPress = fiber.memoizedProps.onPress as () => void;
  await act(async () => {
    for (let i = 0; i < times; i++) onPress();
  });
}

// The first test pays for loading the whole CartView tree cold: over 5 s on the CI runner.
jest.setTimeout(30_000);

let root: Root;
beforeEach(async () => {
  resetAppStateForTests();
  resetCartCache();
  mockPush.mockClear();
  mockTrack.mockClear();
  mockFocus = () => {};
  await hydrateAppState();
  const clean = { pantry: {}, productChoice: {}, qtyOverride: {} };
  const [a, b] = shoppingLines(plan, clean);
  setState({ profile, plan, store: "coto", tweaks: tweakPicked(tweakPicked(clean, plan, a, true), plan, b, true) });
  root = createRoot();
  await act(async () => root.render(<CartView />));
  await wait(20);
});
afterEach(async () => {
  await act(async () => root.unmount());
});

const label = `Seguir con la lista: faltan ${shoppingLines(plan, { pantry: {}, qtyOverride: {} }).length - 2}`;

it("under «Llevar al carrito»: opens once for a double tap, and again after coming back", async () => {
  await press(root, label, 2);
  expect(mockPush.mock.calls).toEqual([["/lista"]]);
  await act(async () => mockFocus());
  await press(root, label);
  expect(mockPush).toHaveBeenCalledTimes(2);
  expect(mockTrack.mock.calls.find(([n]) => n === "Cart Viewed")?.[1]).toMatchObject({ picked: 2 });
});

it("in Coto's sheet: the sheet closes first, then the list opens", async () => {
  await press(root, "Llevar al carrito de Coto");
  await press(root, "Ir al súper con la lista", 2);
  expect(mockPush).not.toHaveBeenCalled();
  await wait(450);
  expect(mockPush.mock.calls).toEqual([["/lista?desde=llevar"]]);
});

describe("«Sumar otras cosas»", () => {
  const extra = (name: string, picked = false) => ({ id: name.toLowerCase(), name, picked });
  const row = () => root.container.queryAll((n) => n.props.accessibilityHint === "Abre la lista para sumar")[0];
  const buttons = () => root.container.queryAll((n) => n.props.accessibilityRole === "button").map((n) => n.props.accessibilityLabel);
  async function open() {
    let fiber = row().unstable_fiber ?? null;
    while (fiber && typeof fiber.memoizedProps?.onPress !== "function") fiber = fiber.return;
    await act(async () => (fiber!.memoizedProps.onPress as () => void)());
  }

  it("is always there, leads to the field, and says what was added and that it isn't in the total", async () => {
    expect(row().props.accessibilityLabel).toBe("Sumar otras cosas. Yerba, sal, lavandina: lo que no sale de las recetas. No va al carrito de Coto.");
    await open();
    expect(mockPush.mock.calls).toEqual([["/lista?sumar=1"]]);
    await act(async () => setState((st) => ({ tweaks: { ...st.tweaks, extras: [extra("Yerba"), extra("Lavandina", true), extra("Pan")] } })));
    expect(row().props.accessibilityLabel).toBe("Otras cosas · 3. Yerba, lavandina y pan. No entran en el total ni van al carrito de Coto.");
    // Two of the recipes' and one of these ticked.
    const total = shoppingLines(plan, { pantry: {}, qtyOverride: {} }).length + 3;
    expect(buttons()).toContain(`Seguir con la lista: faltan ${total - 3}`);
  });

  it("with everything at home it's there too, and with something added the list can be opened to shop", async () => {
    const pantry = Object.fromEntries(shoppingLines(plan, { pantry: {}, qtyOverride: {} }).map((l) => [l.ingredientId, { since: plan.startDate }]));
    await act(async () => setState({ tweaks: { pantry, productChoice: {}, qtyOverride: {} } }));
    expect(row()).toBeDefined();
    expect(buttons()).not.toContain("Ir al súper con la lista");
    await act(async () => setState((st) => ({ tweaks: { ...st.tweaks, extras: [extra("Yerba")] } })));
    await press(root, "Ir al súper con la lista");
    expect(mockPush.mock.calls).toEqual([["/lista"]]);
  });
});
