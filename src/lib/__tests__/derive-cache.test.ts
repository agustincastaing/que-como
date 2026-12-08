// cheapestPlanCost runs three budget-fitted plans: the onboarding asks for it on several screens
// and twice on the last tap, so the answer is kept per household (and day).

import { cheapestPlanCost } from "@/lib/derive";
import * as planner from "@/lib/planner";
import type { Profile } from "@/lib/types";

const profile: Profile = {
  adults: 2,
  kids: 1,
  budgetWeekly: 0,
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

it("plans once per household: the store, postal code or budget don't change the answer", () => {
  const generate = jest.spyOn(planner, "generatePlan");
  const first = cheapestPlanCost(profile);
  expect(generate).toHaveBeenCalledTimes(3);
  expect(cheapestPlanCost({ ...profile, store: "jumbo", postalCode: "1414", budgetWeekly: 90000 })).toBe(first);
  expect(generate).toHaveBeenCalledTimes(3);
  // Another household is planned for.
  expect(cheapestPlanCost({ ...profile, adults: 4 })).toBeGreaterThan(first);
  expect(generate).toHaveBeenCalledTimes(6);
  generate.mockRestore();
});
