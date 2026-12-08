// The slot a recipe screen shows ("Jueves 5 · Cena", portions, "Cambiar este plato"):
// only the one the link names, never another day of the week with the same dish.

import { plannedMealFor } from "@/lib/derive";
import type { Plan } from "@/lib/types";

const plan: Pick<Plan, "meals"> = {
  meals: [
    { day: 0, meal: "cena", recipeId: "milanesas", portions: 4 },
    { day: 1, meal: "almuerzo", recipeId: "milanesas", portions: 0, fromLeftovers: true },
    { day: 3, meal: "cena", recipeId: "guiso", portions: 2 },
  ],
};

describe("plannedMealFor", () => {
  it("finds the slot the link names, leftovers included", () => {
    expect(plannedMealFor(plan, "guiso", "3", "cena")).toBe(plan.meals[2]);
    expect(plannedMealFor(plan, "milanesas", "1", "almuerzo")).toBe(plan.meals[1]);
  });

  it("opened without a slot (a past week's row, last week's reminder), it's no slot of this week", () => {
    expect(plannedMealFor(plan, "milanesas", null, null)).toBeUndefined();
    expect(plannedMealFor(plan, "guiso", "3", null)).toBeUndefined();
  });

  it("a slot that has another dish now (swapped since the link was made) is no slot either", () => {
    expect(plannedMealFor(plan, "guiso", "0", "cena")).toBeUndefined();
    expect(plannedMealFor(null, "guiso", "3", "cena")).toBeUndefined();
  });
});
