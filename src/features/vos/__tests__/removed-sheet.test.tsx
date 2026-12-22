// Vos › Platos que sacaste: the dishes taken out, last one first, and one tap to bring each back.

import { act } from "react";
import { createRoot } from "test-renderer";
import { getState, hydrateAppState, resetAppStateForTests, setState, useAppState } from "@/lib/app-state";
import { recipes } from "@/lib/catalog";
import type { Profile } from "@/lib/types";
import { dislikedCount, removedSummary, RemovedSheet } from "../RemovedSheet";

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("@/components/ui/Toaster", () => ({ Toaster: () => null }));

const [a, b] = recipes;
const profile: Profile = { adults: 2, kids: 0, budgetWeekly: 60000, diet: "omnivoro", avoidAllergens: [], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["cena"], days: 5, leftovers: false, store: "coto" };

function Vos() {
  const app = useAppState();
  return app?.profile ? <RemovedSheet open onClose={() => {}} profile={app.profile} onDislikes={() => {}} /> : null;
}

it("lists them last one first, and «Sumar» brings one back", async () => {
  resetAppStateForTests();
  await hydrateAppState();
  setState({ profile: { ...profile, removedRecipes: [a.id, b.id] } });
  const root = createRoot();
  await act(async () => root.render(<Vos />));
  const buttons = () => root.container.queryAll((n) => typeof n.props.accessibilityLabel === "string" && n.props.accessibilityLabel.startsWith("Volver a sumar"));
  const labels = () => [...new Set(buttons().map((n) => n.props.accessibilityLabel as string))];
  expect(labels()).toEqual([`Volver a sumar ${b.name}`, `Volver a sumar ${a.name}`]);
  const press = buttons().find((n) => typeof n.props.onClick === "function")!;
  await act(async () => press.props.onClick({}));
  expect(getState().profile!.removedRecipes).toEqual([a.id]);
  expect(labels()).toEqual([`Volver a sumar ${a.name}`]);
  await act(async () => root.unmount());
});

it("the row in Vos counts them; «no comen» counts apart, without what an allergy leaves out", () => {
  expect(removedSummary(profile)).toBe("Ninguno");
  expect(removedSummary({ ...profile, removedRecipes: [a.id] })).toBe("1 plato");
  expect(dislikedCount({ ...profile, avoidAllergens: ["gluten"], removedRecipes: [a.id] })).toBe(0);
  const cebolla = recipes.filter((r) => r.ingredients.some((i) => i.ingredientId === "cebolla")).length;
  expect(dislikedCount({ ...profile, dislikedIngredients: ["cebolla"] })).toBe(cebolla);
});
