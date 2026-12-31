// Recetas on screen: every dish is there, the ones left out say why, the search narrows both groups, and the
// recipe's notice only offers «Sumar» when having been taken out is the only reason.

import { act } from "react";
import { StyleSheet } from "react-native";
import { createRoot } from "test-renderer";
import { getState, hydrateAppState, resetAppStateForTests, setState, useAppState } from "@/lib/app-state";
import { recipesById } from "@/lib/catalog";
import type { Profile } from "@/lib/types";
import { foundAloud, LibraryScreen } from "../LibraryScreen";
import { OutNotice } from "../OutNotice";

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
// A Dynamic Island: the status bar is taller than the title.
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 62, bottom: 83, left: 0, right: 0 }) }));
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("@/components/ui/Toaster", () => ({ Toaster: () => null }));
jest.mock("@/components/ui/haptics", () => ({ tapHaptic: jest.fn(), softHaptic: jest.fn(), landHaptic: jest.fn(), notifyHaptic: jest.fn() }));
jest.mock("expo-router", () => {
  const passthrough = ({ children }: { children: unknown }) => children;
  return { useSegments: () => ["(tabs)", "recetas"], useIsFocused: () => true, useScrollToTop: () => {}, Link: Object.assign(passthrough, { AppleZoom: passthrough }) };
});
const mockTrack = jest.fn();
jest.mock("@/lib/analytics", () => ({ track: (...a: unknown[]) => mockTrack(...a) }));

const celiac: Profile = { adults: 2, kids: 0, budgetWeekly: 60000, diet: "omnivoro", avoidAllergens: ["gluten"], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["cena"], days: 5, leftovers: false, store: "coto", removedRecipes: ["polenta-con-salsa", "pizza-casera"] };

let root: ReturnType<typeof createRoot>;
const all = (f: (p: Record<string, unknown>, type: unknown) => boolean) => root.container.queryAll((n) => f(n.props, n.type));
const labels = () => all((p) => p.accessibilityRole === "button").map((n) => String(n.props.accessibilityLabel));
const texts = () => all((_, type) => type === "Text").map((n) => n.children.filter((c) => typeof c === "string").join(""));
const search = (q: string) => act(async () => all((p) => p.accessibilityLabel === "Buscar un plato o ingrediente")[0].props.onChangeText(q));

beforeEach(async () => {
  jest.useFakeTimers();
  mockTrack.mockClear();
  root = createRoot();
  resetAppStateForTests();
  await hydrateAppState();
  setState({ profile: celiac });
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
});

it("a dish with TACC says so, dimmed, in words and aloud; one that fits is a plain card", async () => {
  await act(async () => root.render(<LibraryScreen />));
  await search("fideos con tuco");
  expect(labels()).toEqual(["Fideos con tuco. Tiene TACC. No te lo proponemos"]);
  expect(texts()).toEqual(expect.arrayContaining(["No te lo proponemos", "Tiene TACC"]));
  expect(all((p) => (StyleSheet.flatten(p.style as object | undefined) as { opacity?: number } | undefined)?.opacity === 0.5)).toHaveLength(1);
  await search("humita");
  expect(labels()).toEqual(["Humita en olla, 35 min"]);
  expect(texts().join(" ")).not.toContain("proponemos");
});

it("under a Dynamic Island the search row never starts above the list: RN's sticky header throws on a negative y", async () => {
  await act(async () => root.render(<LibraryScreen />));
  const title = all((p) => typeof p.onLayout === "function" && (StyleSheet.flatten(p.style as object | undefined) as { paddingBottom?: number } | undefined)?.paddingBottom === 12)[0];
  // The title as Yoga lays it out: 8 + 34 + 12, unless its style asks for more.
  const { minHeight = 0 } = StyleSheet.flatten(title.props.style) as { minHeight?: number };
  expect(Math.max(54, minHeight) - 62).toBeGreaterThanOrEqual(0);
});

it("tapping the open tab can reach the title: the list lets a scroll go past 0, where iOS keeps the status bar's room", async () => {
  await act(async () => root.render(<LibraryScreen />));
  expect(all((p) => p.scrollToOverflowEnabled === true)).not.toHaveLength(0);
});

it("nothing found says what to try, and the search is counted without its text", async () => {
  await act(async () => root.render(<LibraryScreen />));
  await search("sushi");
  expect(texts().join(" ")).toContain("No encontramos «sushi»");
  await act(async () => jest.advanceTimersByTime(1100));
  expect(mockTrack.mock.calls).toEqual([["Recipe Library Viewed", {}], ["Recipe Library Searched", { results: 0 }]]);
});

it("adding a dish back while its search is still there isn't another search", async () => {
  await act(async () => root.render(<LibraryScreen />));
  await search("polenta");
  await act(async () => jest.advanceTimersByTime(1100));
  mockTrack.mockClear();
  await act(async () => setState({ profile: { ...celiac, removedRecipes: [] } }));
  await act(async () => jest.advanceTimersByTime(1100));
  expect(mockTrack).not.toHaveBeenCalled();
});

it("what was found is said with how many aren't for this household", () => {
  expect([[0, 0], [8, 0], [1, 1], [3, 3], [3, 1], [5, 2]].map(([n, out]) => foundAloud(n, out))).toEqual(["Ningún plato", "8 platos", "1 plato. No te lo proponemos", "3 platos. No te los proponemos", "3 platos. 1 no te lo proponemos", "5 platos. 2 no te los proponemos"]);
});

function Notice({ id }: { id: string }) {
  const app = useAppState();
  return app?.profile ? <OutNotice recipe={recipesById.get(id)!} profile={app.profile} /> : null;
}
const press = (label: string) => act(async () => all((p) => p.accessibilityLabel === label && p.accessibilityRole === "button")[0].props.onClick({}));

it("a dish taken out by hand comes back from its recipe, and the undo takes it out again", async () => {
  await act(async () => root.render(<Notice id="polenta-con-salsa" />));
  await press("Sumar Polenta con salsa y queso");
  expect(getState().profile!.removedRecipes).toEqual(["pizza-casera"]);
  expect(texts()).toContain("Puede volver a salir en tu semana.");
  await press("Deshacer: Polenta con salsa y queso");
  expect(getState().profile!.removedRecipes).toEqual(["pizza-casera", "polenta-con-salsa"]);
});

it("never offers to add back a dish the household can't have, taken out or not", async () => {
  await act(async () => root.render(<Notice id="pizza-casera" />));
  expect(labels()).toEqual([]);
  await act(async () => setState({ profile: { ...celiac, avoidAllergens: [], diet: "vegano" } }));
  await act(async () => root.render(<Notice id="pizza-casera" />));
  expect(labels()).toEqual([]);
  expect(texts().join(" ")).toContain("no te lo proponemos");
});
