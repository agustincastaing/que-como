// Saving one step edited from Vos (commit.ts).

import { getState, resetAppStateForTests, setState } from "@/lib/app-state";
import { catalog } from "@/lib/catalog";
import { generatePlan } from "@/lib/planner";
import type { Profile } from "@/lib/types";
import { saveEditedStep } from "../commit";
import { draftFromProfile, finalProfile } from "../draft";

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
