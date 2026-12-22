// Dishes taken out one by one («No proponerlo más»): the planner leaves them out of every week until
// they're added back in Vos › Platos que sacaste (vos/RemovedSheet.tsx). They live in the profile.

import { landHaptic, tapHaptic } from "@/components/ui/haptics";
import { track } from "@/lib/analytics";
import { getState, setState } from "@/lib/app-state";
import { catalog, recipesById } from "@/lib/catalog";
import { slotKey, todayIndex } from "@/lib/derive";
import { cartTotal, eligibleRecipes, estimateCart, planBudget, replaceMeal, swapCandidates } from "@/lib/planner";
import { overridesAfter } from "@/lib/swap-cost";
import type { Plan, Profile } from "@/lib/types";
import { markFresh, pushHistory, showToast } from "@/lib/ui-store";
import { recentRecipeIds } from "@/lib/weeks";

/** The profile with these dishes taken out. The field goes last and only when there are any, as `baseProfile` writes it. */
function withRemoved(profile: Profile, ids: string[]): Profile {
  const { removedRecipes: _, ...rest } = profile;
  return ids.length ? { ...rest, removedRecipes: ids } : rest;
}

/** Takes one id out of (or puts it back in) the list of the profile as it is now. */
function setRemoved(recipeId: string, removed: boolean) {
  const { profile } = getState();
  if (!profile) return;
  const others = (profile.removedRecipes ?? []).filter((id) => id !== recipeId);
  setState({ profile: withRemoved(profile, removed ? [...others, recipeId] : others) });
}

/** How many of the best alternatives are weighed against the budget: the ones the swap sheet opens with. */
const OPTIONS = 4;

/** The week with `recipeId` replaced from `today` on: by the best dish that keeps it inside the budget, or the best one. */
function without(plan: Plan, recipeId: string, profile: Profile, recent: string[][], today: number): Plan {
  const cost = (p: Plan) => cartTotal(estimateCart(p, catalog));
  let next = plan;
  for (const { day, meal } of plan.meals.filter((m) => m.recipeId === recipeId && !m.fromLeftovers && m.day >= today)) {
    const options = swapCandidates(next, day, meal, profile, catalog, OPTIONS, recent).map((r) => replaceMeal(next, day, meal, r.id));
    const cap = Math.max(planBudget(profile), cost(next));
    next = options.find((p) => cost(p) <= cap) ?? options[0] ?? next;
  }
  return next;
}

/** «No proponerlo más»: the dish leaves the days still ahead (another takes its place) and the weeks to come, with undo. */
export function removeRecipe(recipeId: string, source: "menu" | "swap") {
  const { profile, plan, tweaks, history } = getState();
  const recipe = recipesById.get(recipeId);
  if (!profile || !recipe) return;
  const after = withRemoved(profile, [...(profile.removedRecipes ?? []).filter((id) => id !== recipeId), recipeId]);
  if (!eligibleRecipes(after, catalog).length) {
    showToast("Es el único plato que queda para tu casa.");
    return;
  }
  const next = plan && without(plan, recipeId, after, recentRecipeIds(history), todayIndex(plan));
  const changed = plan && next ? next.meals.filter((m, i) => !m.fromLeftovers && m.recipeId !== plan.meals[i].recipeId) : [];
  // Amounts set by hand stay for what the week still uses the same way.
  const nextTweaks = changed.length ? { ...tweaks, qtyOverride: overridesAfter(tweaks.qtyOverride, plan!, next!) } : tweaks;
  setState({ profile: after, ...(changed.length ? { plan: next, tweaks: nextTweaks } : {}) });
  track("Recipe Removed", { recipe_id: recipeId, source });
  landHaptic();
  for (const m of changed) {
    markFresh(slotKey(m));
    pushHistory(slotKey(m), recipeId);
  }
  showToast(`Sacamos ${recipe.name}. Lo recuperás en Vos.`, {
    label: "Deshacer",
    onClick: () => {
      tapHaptic();
      const st = getState();
      setRemoved(recipeId, false);
      track("Recipe Restored", { recipe_id: recipeId });
      // The week too, unless it changed since.
      if (changed.length && st.plan === next) setState({ plan, ...(st.tweaks === nextTweaks ? { tweaks } : {}) });
    },
  });
}

/** «Sumar» in Vos: the dish can be planned again. The week already planned stays as it is. */
export function restoreRecipe(recipeId: string) {
  const recipe = recipesById.get(recipeId);
  tapHaptic();
  setRemoved(recipeId, false);
  track("Recipe Restored", { recipe_id: recipeId });
  showToast(`${recipe?.name ?? "El plato"} puede volver a salir.`, {
    label: "Deshacer",
    onClick: () => {
      tapHaptic();
      setRemoved(recipeId, true);
    },
  });
}
