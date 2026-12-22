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

function Vos({ open }: { open: boolean }) {
  const app = useAppState();
  return app?.profile ? <RemovedSheet open={open} onClose={() => {}} profile={app.profile} onDislikes={() => {}} /> : null;
}

let root: ReturnType<typeof createRoot>;
const render = (open: boolean) => act(async () => root.render(<Vos open={open} />));
const buttons = () => root.container.queryAll((n) => n.props.accessibilityRole === "button" && /^(Sumar|Deshacer)/.test(n.props.accessibilityLabel ?? ""));
const labels = () => buttons().map((n) => n.props.accessibilityLabel as string);
const texts = () => root.container.queryAll((n) => n.type === "Text").map((n) => n.children.filter((c) => typeof c === "string").join(""));
const press = (label: string) => act(async () => buttons().find((n) => n.props.accessibilityLabel === label)!.props.onClick({}));

beforeEach(async () => {
  root = createRoot();
  resetAppStateForTests();
  await hydrateAppState();
});
afterEach(() => act(async () => root.unmount()));

it("last one first; one added back keeps its row, with its undo, until the sheet closes", async () => {
  setState({ profile: { ...profile, removedRecipes: [a.id, b.id] } });
  await render(true);
  expect(labels()).toEqual([`Sumar ${b.name}`, `Sumar ${a.name}`]);
  await press(`Sumar ${b.name}`);
  expect(getState().profile!.removedRecipes).toEqual([a.id]);
  expect(labels()).toEqual([`Deshacer: ${b.name}`, `Sumar ${a.name}`]);
  expect(texts()).toContain("Puede volver a salir");
  await press(`Deshacer: ${b.name}`);
  expect(getState().profile!.removedRecipes).toEqual([a.id, b.id]);
  await press(`Sumar ${b.name}`);
  await render(false);
  await render(true);
  expect(labels()).toEqual([`Sumar ${a.name}`]);
});

it("a dish the diet leaves out anyway isn't promised", async () => {
  const meat = recipes.find((r) => r.protein === "vacuna")!;
  setState({ profile: { ...profile, diet: "vegano", removedRecipes: [meat.id] } });
  await render(true);
  await press(`Sumar ${meat.name}`);
  expect(texts()).toContain("No entra en lo que comen");
});

it("the row in Vos counts them; «no comen» counts apart, without what an allergy leaves out", () => {
  expect(removedSummary(profile)).toBe("Ninguno");
  expect(removedSummary({ ...profile, removedRecipes: [a.id] })).toBe("1 plato");
  expect(dislikedCount({ ...profile, avoidAllergens: ["gluten"], removedRecipes: [a.id] })).toBe(0);
  const cebolla = recipes.filter((r) => r.ingredients.some((i) => i.ingredientId === "cebolla")).length;
  expect(dislikedCount({ ...profile, dislikedIngredients: ["cebolla"] })).toBe(cebolla);
});
