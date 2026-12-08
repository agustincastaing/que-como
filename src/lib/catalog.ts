import ingredientsJson from "@/data/ingredients.json";
import recipesJson from "@/data/recipes.json";
import creditsJson from "@/data/image-credits.json";
import type { ImageCredit, Ingredient, Recipe } from "./types";
import type { Catalog } from "./planner";

const credits = creditsJson as Record<string, ImageCredit & { match?: string; notes?: string }>;

// Crop focus for photos whose dish isn't centred (collages, top-down tables).
const FOCUS: Record<string, string> = {
  "tarta-de-zapallitos": "76% 38%",
  "guiso-de-lentejas": "68% 78%",
  "milanesas-de-pollo-con-ensalada": "72% 55%",
  "curry-de-garbanzos": "60% 45%",
  "hamburguesas-de-lentejas": "40% 45%",
  "tarta-de-verdura": "50% 30%",
};

export const ingredients = ingredientsJson as Ingredient[];
export const recipes: Recipe[] = (recipesJson as Recipe[]).map((r) => {
  const c = credits[r.id];
  const withFocus = FOCUS[r.id] ? { ...r, focus: FOCUS[r.id] } : r;
  return c ? { ...withFocus, imageCredit: { author: c.author, license: c.license, sourceUrl: c.sourceUrl } } : withFocus;
});

export const ingredientsById = new Map(ingredients.map((i) => [i.id, i]));
export const recipesById = new Map(recipes.map((r) => [r.id, r]));

export const catalog: Catalog = { recipes, ingredients: ingredientsById };
