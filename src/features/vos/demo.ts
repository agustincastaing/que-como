// Development only (rendered behind __DEV__ in Vos › Demo): seeds a sample
// household and plan, a variant with lunches and leftovers, or a clean slate.
// Used for screenshots and for trying the reminders.

import { resetState, setState } from "@/lib/app-state";
import { catalog } from "@/lib/catalog";
import { startOfToday } from "@/lib/derive";
import { isoDay } from "@/lib/calendar";
import { generatePlan } from "@/lib/planner";
import type { Profile } from "@/lib/types";

const SAMPLE: Profile = {
  adults: 2,
  kids: 1,
  budgetWeekly: 45000,
  diet: "omnivoro",
  avoidAllergens: ["gluten"],
  dislikedProteins: [],
  dislikedIngredients: ["champinones"],
  time: "normal",
  meals: ["cena"],
  days: 5,
  leftovers: false,
  store: "coto",
  postalCode: "1414",
};

export type DemoVariant = "uno" | "dos" | "reset";

export function seedDemo(variant: DemoVariant) {
  if (variant === "reset") {
    resetState();
    return;
  }
  const profile: Profile = variant === "dos" ? { ...SAMPLE, meals: ["almuerzo", "cena"], leftovers: true, budgetWeekly: 90000, days: 5 } : SAMPLE;
  const plan = generatePlan(profile, catalog, { seed: 42, startDate: startOfToday() });
  setState({ profile, plan, store: profile.store, tweaks: { pantry: { arroz: { since: isoDay(startOfToday()) } }, productChoice: {}, qtyOverride: {} } });
}
