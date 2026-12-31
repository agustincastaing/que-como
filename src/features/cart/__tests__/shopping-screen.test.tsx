// «Ir al súper con la lista»: ticking rows, what stays untouched, and the events that say it was used.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { act } from "react";
import { createRoot, type Root } from "test-renderer";
import { getState, hydrateAppState, resetAppStateForTests, setState } from "@/lib/app-state";
import { catalog } from "@/lib/catalog";
import { generatePlan } from "@/lib/planner";
import { onAppStateChange, resetFollowUp, startHandoff, currentFollowUp } from "@/lib/handoff-followup";
import { shoppingLines } from "@/lib/shopping-list";
import type { Profile } from "@/lib/types";
import { shopLabel } from "../CartView";
import { ShoppingScreen } from "../ShoppingScreen";

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
const mockParams: { desde?: string } = {};
jest.mock("expo-router", () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true },
  useIsFocused: () => true,
  useFocusEffect: () => {},
  useSegments: () => ["lista"],
  useLocalSearchParams: () => mockParams,
}));
jest.mock("expo-notifications", () => ({ IosAuthorizationStatus: { PROVISIONAL: 3, EPHEMERAL: 4 } }));
jest.mock("expo-keep-awake", () => ({ activateKeepAwakeAsync: jest.fn(async () => {}), deactivateKeepAwake: jest.fn(async () => {}) }));
jest.mock("react-native-webview", () => ({ WebView: () => null }));
const mockToasts: string[] = [];
jest.mock("@/lib/ui-store", () => ({ ...jest.requireActual("@/lib/ui-store"), showToast: (m: string) => void mockToasts.push(m) }));
const mockTrack = jest.fn();
jest.mock("@/lib/analytics", () => ({ ...jest.requireActual("@/lib/analytics"), track: (...a: unknown[]) => mockTrack(...a) }));
const events = (name: string) => mockTrack.mock.calls.filter(([n]) => n === name).map(([, p]) => p);

const profile: Profile = {
  adults: 2,
  kids: 0,
  budgetWeekly: 90000,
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
const planFor = (p: Profile) => ({ ...generatePlan(p, catalog, { seed: 3, startDate: new Date() }), createdAt: new Date(Date.now() - 40 * 60_000).toISOString() });

const rows = (root: Root) => root.container.queryAll((n) => n.props.accessibilityRole === "checkbox");
const checked = (root: Root) => rows(root).filter((n) => (n.props.accessibilityState as { checked?: boolean }).checked).length;

async function tap(root: Root, i: number) {
  let fiber = rows(root)[i].unstable_fiber ?? null;
  while (fiber && typeof fiber.memoizedProps?.onPress !== "function") fiber = fiber.return;
  await act(async () => (fiber!.memoizedProps.onPress as () => void)());
}

// Unmounted after each test: one left on screen would answer the next one's state.
const mounted: Root[] = [];
async function mount() {
  const root = createRoot();
  mounted.push(root);
  await act(async () => root.render(<ShoppingScreen />));
  return root;
}

beforeEach(async () => {
  await AsyncStorage.clear();
  resetAppStateForTests();
  resetFollowUp();
  await hydrateAppState();
  mockTrack.mockClear();
  mockToasts.length = 0;
  delete mockParams.desde;
  setState({ profile, plan: planFor(profile) });
});

afterEach(async () => {
  for (const root of mounted.splice(0)) await act(async () => root.unmount());
});

it("a tick is «lo agarré»: it's saved, and the pantry stays as it was", async () => {
  const root = await mount();
  expect(events("Shopping List Opened")).toEqual([{ store: "coto", source: "cart", lines: rows(root).length, picked: 0 }]);
  await tap(root, 0);
  expect(checked(root)).toBe(1);
  expect(getState().tweaks.pantry).toEqual({});
  await act(async () => root.unmount());
  // Back from the pocket: where it was left.
  expect(checked(await mount())).toBe(1);
});

it("«Used» goes once per visit, at the fifth tick, with how old the week is; ticking the same row twice isn't two", async () => {
  mockParams.desde = "llevar";
  const root = await mount();
  expect(events("Shopping List Opened")[0]).toMatchObject({ source: "handoff" });
  for (const i of [0, 0, 0, 1, 2, 3]) await tap(root, i);
  expect(checked(root)).toBe(4);
  expect(events("Shopping List Used")).toHaveLength(0);
  await tap(root, 4);
  await tap(root, 5);
  expect(events("Shopping List Used")).toEqual([{ store: "coto", lines: rows(root).length, picked: 5, min_since_plan: 40, ticking_s: expect.any(Number) }]);
  await act(async () => root.unmount());
  // Another day's visit counts on its own: trying it at home doesn't use up the shopping.
  const again = await mount();
  for (const i of [6, 7, 8, 9, 10]) await tap(again, i);
  expect(events("Shopping List Used")).toHaveLength(2);
});

it("the last one says so, and a short errand counts as used", async () => {
  const all = shoppingLines(getState().plan!, getState().tweaks);
  setState((st) => ({ tweaks: { ...st.tweaks, picked: { week: st.plan!.startDate, items: Object.fromEntries(all.slice(1).map((l) => [l.ingredientId, l.buys])) } } }));
  const root = await mount();
  const left = rows(root).findIndex((n) => !(n.props.accessibilityState as { checked?: boolean }).checked);
  await tap(root, left);
  expect(mockToasts).toEqual(["Listo, tenés todo."]);
  expect(events("Shopping List Used")).toHaveLength(1);
});

it("a celiac household is told on every packaged product, with no store answer at all", async () => {
  const celiac: Profile = { ...profile, avoidAllergens: ["gluten", "mani"] };
  setState({ profile: celiac, plan: planFor(celiac) });
  const root = await mount();
  const labels = rows(root).map((n) => String(n.props.accessibilityLabel));
  expect(labels.some((l) => l.includes("Fijate que diga Sin TACC"))).toBe(true);
  expect(labels.filter((l) => l.startsWith("Cebolla,")).every((l) => !l.includes("TACC"))).toBe(true);
  expect(JSON.stringify(root.container.toJSON())).toContain("maní");
});

it("nearly all of it ticked is a week bought, minus what wasn't; half of it isn't", async () => {
  const root = await mount();
  const n = rows(root).length;
  const enough = Math.ceil(n * 0.8);
  for (let i = 0; i < enough - 1; i++) await tap(root, i);
  expect(getState().tweaks.shoppedFor).toBeUndefined();
  await tap(root, enough - 1);
  const { shoppedFor, notBought } = getState().tweaks;
  expect(shoppedFor).toBe(getState().plan!.id);
  const left = shoppingLines(getState().plan!, getState().tweaks).filter((l) => !l.picked).map((l) => l.ingredientId);
  expect(left).toHaveLength(n - enough);
  expect(new Set(notBought)).toEqual(new Set(left));
  // What's bought after that counts too, and what goes back on the shelf doesn't.
  for (let i = enough; i < n; i++) await tap(root, i);
  expect(getState().tweaks).not.toHaveProperty("notBought");
  await tap(root, 0);
  expect(getState().tweaks.notBought).toHaveLength(1);
});

it("the app left on the list: ticks of another day are another visit", async () => {
  const now = jest.spyOn(Date, "now");
  const t0 = Date.parse("2027-01-04T20:00:00Z");
  now.mockReturnValue(t0);
  const root = await mount();
  for (const i of [0, 1, 2, 3, 4]) await tap(root, i);
  now.mockReturnValue(t0 + 20 * 3600_000);
  for (const i of [5, 6, 7, 8]) await tap(root, i);
  now.mockReturnValue(t0 + 20 * 3600_000 + 600_000);
  await tap(root, 9);
  now.mockRestore();
  expect(events("Shopping List Used").map((e) => [e.picked, e.ticking_s])).toEqual([
    [5, 0],
    [10, 600],
  ]);
});

it("the screen stays on while the list is in use, and goes back to normal when it's left", async () => {
  const { activateKeepAwakeAsync, deactivateKeepAwake } = jest.requireMock("expo-keep-awake");
  activateKeepAwakeAsync.mockClear();
  deactivateKeepAwake.mockClear();
  const root = await mount();
  expect(activateKeepAwakeAsync).toHaveBeenCalledTimes(1);
  expect(deactivateKeepAwake).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  expect(deactivateKeepAwake).toHaveBeenCalledTimes(1);
});

it("left alone for five minutes the screen may go off, and a touch keeps it on again", async () => {
  const { activateKeepAwakeAsync, deactivateKeepAwake } = jest.requireMock("expo-keep-awake");
  activateKeepAwakeAsync.mockClear();
  deactivateKeepAwake.mockClear();
  jest.useFakeTimers();
  try {
    const root = await mount();
    const touch = async () => act(async () => root.container.queryAll((n) => typeof n.props.onTouchStart === "function")[0].props.onTouchStart());
    act(() => jest.advanceTimersByTime(4 * 60_000));
    await touch();
    act(() => jest.advanceTimersByTime(4 * 60_000));
    expect(deactivateKeepAwake).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(60_000));
    expect(deactivateKeepAwake).toHaveBeenCalledTimes(1);
    await touch();
    expect(activateKeepAwakeAsync).toHaveBeenCalledTimes(2);
  } finally {
    jest.useRealTimers();
  }
});

it("ticking drops «¿Llegó todo al carrito?» of a cart opened before, also when it was already waiting in Compras", async () => {
  startHandoff({ short: "Carrefour", missing: [], listText: "" });
  const root = await mount();
  await tap(root, 0);
  const later = Date.now() + 60_000;
  onAppStateChange("background", later);
  onAppStateChange("active", later + 60_000);
  expect(currentFollowUp()).toBeNull();
  startHandoff({ short: "Carrefour", missing: [], listText: "" }, later);
  onAppStateChange("background", later);
  onAppStateChange("active", later + 60_000);
  expect(currentFollowUp()).not.toBeNull();
  await tap(root, 1);
  expect(currentFollowUp()).toBeNull();
});

it("the button in Compras says how it's going", () => {
  expect([shopLabel(0, 20), shopLabel(8, 20), shopLabel(19, 20), shopLabel(20, 20)]).toEqual(["Ir al súper con la lista", "Seguir con la lista: faltan 12", "Seguir con la lista: falta 1", "Ver la lista: tenés todo"]);
});
