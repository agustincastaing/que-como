// Finishing the onboarding and saving one step edited from Vos (commit.ts).

import { getState, resetAppStateForTests, setState } from "@/lib/app-state";
import { catalog } from "@/lib/catalog";
import { generatePlan } from "@/lib/planner";
import type { Profile } from "@/lib/types";
import { fitsProfile, nextPreview } from "@/features/table/week-preview";
import { addDays, dayDate, isoDay } from "@/lib/calendar";
import { commitOnboarding, fromDay, saveEditedStep } from "../commit";
import { type Draft, draftFromProfile, draftStart, finalProfile, newDraft, takePlan } from "../draft";

const answers: Profile = { adults: 2, kids: 0, budgetWeekly: 60000, diet: "omnivoro", avoidAllergens: [], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["cena"], days: 5, leftovers: false, store: "coto" };
// As the onboarding saves it: opening a step and saving it untouched gives this same profile.
const profile = finalProfile(draftFromProfile(answers, [], 1));

// «Sumar cosas» said «Guardamos el cambio.» and kept nothing: what's at home isn't in the profile, so the step
// looked like one where nothing had changed.
it("«Lo que ya tenés»: what was ticked goes into the pantry, and the week stays as it was", () => {
  resetAppStateForTests();
  const plan = generatePlan(profile, catalog, { seed: 1 });
  setState({ profile, plan });
  expect(saveEditedStep("casa", draftFromProfile(profile, ["arroz", "huevos"], 1), [])).toBeNull();
  expect(Object.keys(getState().tweaks.pantry)).toEqual(["arroz", "huevos"]);
  expect(getState().plan).toBe(plan);
  // And what is unticked comes out.
  saveEditedStep("casa", draftFromProfile(profile, ["huevos"], 1), []);
  expect(Object.keys(getState().tweaks.pantry)).toEqual(["huevos"]);
});

describe("the week on the table is the one the household gets", () => {
  const draft: Draft = { ...newDraft(), seed: 4, days: 5, weekDays: 5 };
  beforeAll(() => jest.useFakeTimers({ now: new Date(2026, 11, 21, 12) }));
  afterAll(() => jest.useRealTimers());
  beforeEach(() => resetAppStateForTests());

  it("as it is, when it starts the day that was picked", () => {
    const table = nextPreview(null, draft).plan;
    commitOnboarding(draft, null, [], table);
    expect(takePlan()).toBe(table);
    // Once: a second visit to the generating screen plans its own.
    expect(takePlan()).toBeNull();
  });

  it("from the later start on, when one is picked", () => {
    const table = nextPreview(null, draft).plan;
    const later = addDays(table.startDate, 2);
    commitOnboarding(draft, dayDate(later), [], table);
    const week = takePlan()!;
    expect(week.startDate).toBe(later);
    expect(week.meals.map((m) => m.recipeId)).toEqual(table.meals.slice(2).map((m) => m.recipeId));
    expect(fitsProfile(week, getState().profile!, later)).toBe(true);
  });

  it("a cut that leaves a lunch without the dinner it was the leftovers of isn't used", () => {
    const both: Draft = { ...draft, meals: ["almuerzo", "cena"], leftovers: true };
    const table = nextPreview(null, both).plan;
    const cut = fromDay(table, 2);
    expect(fitsProfile(cut, finalProfile({ ...both, days: 3 }), addDays(isoDay(draftStart(both)), 2))).toBe(false);
  });
});
