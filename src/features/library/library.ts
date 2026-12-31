// Recetas: which dishes the planner can propose to this household, why the others are out, and the search. Pure.

import { whyNot } from "@/features/table/week-preview";
import { ingredientsById } from "@/lib/catalog";
import { ALLERGEN_CONTAINS, PROTEIN_LABEL } from "@/lib/derive";
import { fold } from "@/lib/text";
import type { Allergen, Profile, Recipe } from "@/lib/types";

/** `allergy`: something the household can't eat; `answers`: the diet or what they don't like; `removed`: taken out by hand, the only one that can be added back from the recipe. */
export interface Out {
  kind: "allergy" | "answers" | "removed";
  text: string;
}

/** «Tiene TACC, lácteos y huevo». */
export function containsText(allergens: Allergen[]): string {
  const [first, ...rest] = allergens.map((a, i) => (i ? ALLERGEN_CONTAINS[a].replace("Tiene ", "") : ALLERGEN_CONTAINS[a]));
  return rest.length ? `${[first, ...rest.slice(0, -1)].join(", ")} y ${rest.at(-1)}` : first;
}

/**
 * Why the planner never proposes this dish here; null when it can. An allergy goes before anything else, with every
 * one of the household's that the dish has, TACC first: a dish with TACC that was also taken out has to say TACC, and adding it back wouldn't bring it back.
 */
export function outReason(recipe: Recipe, profile: Profile): Out | null {
  const has = recipe.allergens.filter((a) => profile.avoidAllergens.includes(a)).sort((a, b) => Number(b === "gluten") - Number(a === "gluten"));
  if (has.length) return { kind: "allergy", text: containsText(has) };
  const answers = whyNot(recipe, profile);
  if (answers) return { kind: "answers", text: answers };
  return profile.removedRecipes?.includes(recipe.id) ? { kind: "removed", text: "Lo sacaste" } : null;
}

/** A dish on the grid: `out` is why it isn't proposed. */
export interface Card {
  recipe: Recipe;
  out: Out | null;
}

const byName = (a: Recipe, b: Recipe) => (fold(a.name) < fold(b.name) ? -1 : 1);

/**
 * Every dish, A to Z: first what the planner can propose, then the rest, starting with the ones taken out by hand
 * (one tap brings those back). Without a profile nothing is out.
 */
export function libraryCards(recipes: Recipe[], profile: Profile | null | undefined): { fits: Card[]; out: Card[] } {
  const cards = [...recipes].sort(byName).map((recipe) => ({ recipe, out: profile ? outReason(recipe, profile) : null }));
  const byHand = (c: Card) => c.out?.kind === "removed";
  const out = cards.filter((c) => c.out);
  return { fits: cards.filter((c) => !c.out), out: [...out.filter(byHand), ...out.filter((c) => !byHand(c))] };
}

/** Other ways people write what the catalog says one way: found by them too. */
const ALSO: Record<string, string> = {
  lasagna: "lasana pasta",
  fideos: "pasta tallarines",
  tuco: "bolognesa bolonesa",
  acelga: "verdura",
  ravioles: "pasta",
  canelones: "pasta",
  noquis: "pasta",
  muzzarella: "mozzarella mozarella muzarella",
  nueces: "nuez",
  morron: "pimiento aji",
};

/** Left out of a search: «guiso con lentejas» is «Guiso de lentejas». */
const JOINS = new Set(["a", "al", "con", "de", "del", "e", "el", "en", "la", "las", "los", "y"]);

const words = (t: string) => fold(t).split(/[^a-z0-9]+/).filter(Boolean);
const withAlso = (ws: string[]) => ws.flatMap((w) => [w, ...(ALSO[w]?.split(" ") ?? [])]);

const index = new Map<string, { name: string[]; all: string[] }>();
function indexOf(r: Recipe) {
  let entry = index.get(r.id);
  if (!entry) {
    const name = withAlso(words(r.name));
    const what = r.ingredients.map((i) => ingredientsById.get(i.ingredientId)?.name ?? "").join(" ");
    entry = { name, all: [...name, ...withAlso(words(`${what} ${r.protein === "ninguna" ? "" : PROTEIN_LABEL[r.protein]}`))] };
    index.set(r.id, entry);
  }
  return entry;
}

/** "papas" finds «Papa», "limones" finds «Limón»: the plural goes, and the rest matches from the start of a word. */
const singular = (w: string) => (w.length > 4 ? w.replace(/(?<=[^aeiou])es$|s$/, "") : w);

/**
 * The cards whose name, ingredients or protein have every word of `query`, without accents or capitals. Those that
 * match by name come first; inside each group, the order they came in.
 */
export function searchCards(cards: Card[], query: string): Card[] {
  const typed = words(query);
  const said = typed.filter((w) => !JOINS.has(w));
  // Only joins so far («la», on the way to «lasaña»): they search as they are.
  const asked = (said.length ? said : typed).map(singular);
  if (!asked.length) return cards;
  const has = (hay: string[]) => asked.every((q) => hay.some((w) => w.startsWith(q)));
  const found = cards.filter((c) => has(indexOf(c.recipe).all));
  const inName = (c: Card) => has(indexOf(c.recipe).name);
  return [...found.filter(inName), ...found.filter((c) => !inName(c))];
}
