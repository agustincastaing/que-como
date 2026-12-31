// Dishes taken out one by one («No proponerlo más»): the planner leaves them out of every week until
// they're added back in Vos › Platos que sacaste (vos/RemovedSheet.tsx). They live in the profile.

import { landHaptic, tapHaptic } from "@/components/ui/haptics";
import { track } from "@/lib/analytics";
import { getState, setState } from "@/lib/app-state";
import { catalog, recipesById } from "@/lib/catalog";
import { isEaten, slotKey } from "@/lib/derive";
import { dropRecipe, eligibleRecipes } from "@/lib/planner";
import { dropReview } from "@/lib/store-review";
import { overridesAfter } from "@/lib/swap-cost";
import type { PlannedMeal, Profile } from "@/lib/types";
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

/**
 * «No proponerlo más»: the dish leaves the meals still ahead (another takes its place) and the weeks to come, with
 * undo. `slot`: the meal it was asked from in the swap sheet, which changes at any hour.
 */
export function removeRecipe(recipeId: string, source: "menu" | "swap", slot?: Pick<PlannedMeal, "day" | "meal">) {
  dropReview();
  const { profile, plan, tweaks, history } = getState();
  const recipe = recipesById.get(recipeId);
  if (!profile || !recipe) return;
  const before = profile.removedRecipes ?? [];
  // It leaves the weeks to come, but it's still on screen: a day already eaten, or what's left of the week before.
  const outOnly = `${recipe.name} no sale más. Lo recuperás en Vos.`;
  const already = before.includes(recipeId);
  const after = already ? profile : withRemoved(profile, [...before, recipeId]);
  if (!eligibleRecipes(after, catalog).length) {
    showToast("Es el único plato que queda para tu casa.");
    return;
  }
  const open = (m: PlannedMeal) => (slot?.day === m.day && slot.meal === m.meal) || !isEaten(plan!, m);
  const next = plan && dropRecipe(plan, recipeId, after, catalog, open, recentRecipeIds(history));
  // Already out, and still there on purpose: tonight's, once eaten, goes only from its own swap sheet.
  const changed = plan && next ? next.meals.filter((m, i) => !m.fromLeftovers && m.recipeId !== plan.meals[i].recipeId) : [];
  if (already && !changed.length) {
    showToast(outOnly);
    return;
  }
  // Amounts set by hand stay for what the week still uses the same way.
  const nextTweaks = changed.length ? { ...tweaks, qtyOverride: overridesAfter(tweaks.qtyOverride, plan!, next!) } : tweaks;
  setState({ profile: after, ...(changed.length ? { plan: next, tweaks: nextTweaks } : {}) });
  if (!already) track("Recipe Removed", { recipe_id: recipeId, source });
  landHaptic();
  for (const m of changed) {
    markFresh(slotKey(m));
    pushHistory(slotKey(m), recipeId);
  }
  showToast(changed.length ? `Sacamos ${recipe.name}. Lo recuperás en Vos.` : outOnly, {
    label: "Deshacer",
    onClick: () => {
      tapHaptic();
      const st = getState();
      if (!already) {
        setRemoved(recipeId, false);
        track("Recipe Restored", { recipe_id: recipeId });
      }
      // The week too, unless it changed since.
      if (changed.length && st.plan === next) setState({ plan, ...(st.tweaks === nextTweaks ? { tweaks } : {}) });
    },
  });
}

/** «Sumar» in Vos or in the recipe: the dish can be planned again. The week already planned stays as it is. */
export function restoreRecipe(recipeId: string) {
  tapHaptic();
  setRemoved(recipeId, false);
  track("Recipe Restored", { recipe_id: recipeId });
}

/** «Deshacer» next to a dish just added back. */
export function undoRestore(recipeId: string, source: "vos" | "recipe" = "vos") {
  tapHaptic();
  setRemoved(recipeId, true);
  track("Recipe Removed", { recipe_id: recipeId, source });
}
