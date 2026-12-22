// Plain-text recipe for the system share sheet (WhatsApp, Notas, Mensajes).

import { Share } from "react-native";
import { track } from "@/lib/analytics";
import { ingredientsById } from "@/lib/catalog";
import { formatMinutes, formatNumber, formatQty } from "@/lib/format";
import type { Recipe, RecipeIngredient } from "@/lib/types";
import { dropReview } from "@/lib/store-review";
import { showToast } from "@/lib/ui-store";
import { difficultyLabel } from "@/features/plan/actions";

/** "300 g", "1,5 u": quantities for N portions, rounded the way you'd measure them. */
export function qtyLabel(ri: RecipeIngredient, portions: number) {
  const q = ri.qty * portions;
  if (ri.unit === "u") return `${formatNumber(Math.max(0.5, Math.round(q * 2) / 2))} u`;
  if (q < 1000 && q >= 100) return formatQty(Math.round(q / 10) * 10, ri.unit);
  return formatQty(q, ri.unit);
}

/** "Pechuga de pollo" without the "(sin piel)" asides. */
export function ingredientLabel(ri: RecipeIngredient) {
  return ingredientsById.get(ri.ingredientId)?.name.replace(/\s*\([^)]*\)/g, "") ?? ri.ingredientId;
}

export function recipeAsText(recipe: Recipe, portions: number) {
  const out = [recipe.name, recipe.description, `${formatMinutes(recipe.timeMinutes)} · ${difficultyLabel(recipe)}`, ""];
  out.push(`INGREDIENTES (para ${formatNumber(portions)} ${portions === 1 ? "porción" : "porciones"})`);
  for (const ri of recipe.ingredients) out.push(`- ${ingredientLabel(ri)}${ri.note ? `, ${ri.note}` : ""}: ${qtyLabel(ri, portions)}`);
  const pantry = recipe.pantry.filter((p) => p !== "agua");
  if (pantry.length) out.push(`Tenés que tener: ${pantry.join(", ")}.`);
  out.push("", "PREPARACIÓN");
  recipe.steps.forEach((s, i) => out.push(`${i + 1}. ${s}`));
  out.push("", "Receta de Qué Como");
  return out.join("\n");
}

/** The system share sheet with the recipe for `portions` (the recipe screen and the week's long-press menu). */
export async function shareRecipe(recipe: Recipe, portions: number) {
  dropReview();
  track("Recipe Shared", { recipe_id: recipe.id });
  try {
    await Share.share({ title: recipe.name, message: recipeAsText(recipe, portions) }, { subject: recipe.name, dialogTitle: "Compartir receta" });
  } catch {
    showToast("No pudimos abrir el menú para compartir.");
  }
}
