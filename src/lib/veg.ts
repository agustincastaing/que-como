// «Más verdura» and «Menos carne roja»: how much veg a dish has, and which ones count as red meat.
// Pure: the ingredients are passed in, so the planner can use it anywhere.

import type { Ingredient, Recipe } from "./types";

/** From here on a dish has plenty of veg, per portion. */
export const PLENTY_OF_VEG_G = 150;

/** From the verdulería, but starch or seasoning: they don't count as veg. */
const NOT_VEG = new Set(["papa", "batata", "mandioca", "choclo", "limon", "ajo", "perejil"]);

/** Grams of veg in one portion of a dish. */
export function vegGrams(recipe: Pick<Recipe, "ingredients">, ingredients: ReadonlyMap<string, Pick<Ingredient, "category">>): number {
  let g = 0;
  for (const ri of recipe.ingredients) {
    if (ri.unit === "g" && !NOT_VEG.has(ri.ingredientId) && ingredients.get(ri.ingredientId)?.category === "verduleria") g += ri.qty;
  }
  return g;
}

/** A dish built around beef or pork. */
export function isRedMeat(recipe: Pick<Recipe, "protein">): boolean {
  return recipe.protein === "vacuna" || recipe.protein === "cerdo";
}
