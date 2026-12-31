// With neither «Más verdura» nor «Menos carne roja» on, the planner doesn't even look at them: every week, swap and
// rebuild is the one it always gave. Here counting the veg or the red meat breaks.

import { catalog } from "@/lib/catalog";
import { generatePlan, replan, swapCandidates } from "@/lib/planner";
import type { Profile } from "@/lib/types";

jest.mock("@/lib/veg", () => {
  const no = () => {
    throw new Error("looked at a preference that is off");
  };
  return { PLENTY_OF_VEG_G: 150, vegGrams: no, isRedMeat: no };
});

const base: Profile = { adults: 2, kids: 0, budgetWeekly: 55000, diet: "omnivoro", avoidAllergens: [], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["cena"], days: 5, leftovers: false, store: "coto" };
const homes: Partial<Profile>[] = [{}, { budgetWeekly: 33000 }, { cheapest: true }, { meals: ["almuerzo", "cena"], days: 7, leftovers: true, budgetWeekly: 150000 }, { diet: "vegetariano" }, { avoidAllergens: ["gluten"] }];
const start = new Date(2026, 10, 2, 12);

it("no week looks at them", () => {
  for (const over of homes)
    for (let seed = 1; seed <= 12; seed++) {
      const p = { ...base, ...over };
      const plan = generatePlan(p, catalog, { seed, startDate: start });
      const recent = [plan.meals.map((m) => m.recipeId)];
      generatePlan(p, catalog, { seed, startDate: start, recent });
      swapCandidates(plan, 1, "cena", p, catalog, 6, recent);
      replan({ ...plan, meals: plan.meals.map((m, i) => (i === 1 ? { ...m, picked: true } : m)) }, { ...p, budgetWeekly: p.budgetWeekly * 0.8 }, catalog, 1, recent);
    }
});

it("(and with one on, it does)", () => {
  expect(() => generatePlan({ ...base, moreVeg: true }, catalog, { seed: 1, startDate: start })).toThrow("preference");
  expect(() => generatePlan({ ...base, lessRedMeat: true }, catalog, { seed: 1, startDate: start })).toThrow("preference");
});
