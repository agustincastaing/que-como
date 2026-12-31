import { recipes, recipesById } from "@/lib/catalog";
import { isEligible } from "@/lib/planner";
import type { Profile } from "@/lib/types";
import { libraryCards, outReason, searchCards } from "../library";

const profile: Profile = { adults: 2, kids: 0, budgetWeekly: 60000, diet: "omnivoro", avoidAllergens: [], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["cena"], days: 5, leftovers: false, store: "coto" };
const all = recipes.map((recipe) => ({ recipe, out: null }));
const names = (q: string) => searchCards(all, q).map((c) => c.recipe.name);

describe("outReason", () => {
  it("is null exactly for what the planner can propose", () => {
    const homes: Partial<Profile>[] = [{}, { avoidAllergens: ["gluten"] }, { diet: "vegano" }, { diet: "pescetariano" }, { dislikedProteins: ["pollo"] }, { dislikedIngredients: ["cebolla"] }, { removedRecipes: ["locro", "pizza-casera"] }, { time: "rapido" }];
    for (const home of homes) for (const r of recipes) expect(outReason(r, { ...profile, ...home }) === null).toBe(isEligible(r, { ...profile, ...home }));
  });

  it("an allergy goes before having been taken out: TACC is always said", () => {
    const pizza = recipesById.get("pizza-casera")!;
    expect(outReason(pizza, { ...profile, removedRecipes: [pizza.id] })).toEqual({ kind: "removed", text: "Lo sacaste" });
    expect(outReason(pizza, { ...profile, removedRecipes: [pizza.id], avoidAllergens: ["gluten"] })).toEqual({ kind: "allergy", text: "Tiene TACC" });
  });

  it("says every allergy of the household the dish has, TACC first", () => {
    const tarta = recipesById.get("tarta-de-jamon-y-queso")!;
    const backwards = { ...tarta, allergens: [...tarta.allergens].reverse() };
    for (const r of [tarta, backwards]) {
      expect(outReason(r, { ...profile, avoidAllergens: ["huevo", "gluten"] })?.text).toBe("Tiene TACC y huevo");
      expect(outReason(r, { ...profile, avoidAllergens: ["lacteos", "huevo", "gluten", "mani"] })?.text).toMatch(/^Tiene TACC, (huevo y lácteos|lácteos y huevo)$/);
    }
  });
});

describe("libraryCards", () => {
  it("every dish once, A to Z; the ones taken out by hand open the second group", () => {
    const { fits, out } = libraryCards(recipes, { ...profile, avoidAllergens: ["gluten"], removedRecipes: ["polenta-con-salsa"] });
    expect(fits.length + out.length).toBe(recipes.length);
    expect(out[0].recipe.id).toBe("polenta-con-salsa");
    expect(out.slice(1).every((c) => c.out!.text === "Tiene TACC")).toBe(true);
    const n = fits.map((c) => c.recipe.name);
    expect(n).toEqual([...n].sort((a, b) => a.localeCompare(b, "es", { sensitivity: "base" })));
  });

  it("without a profile nothing is out", () => expect(libraryCards(recipes, null).out).toEqual([]));
});

describe("searchCards", () => {
  it("doesn't mind accents, capitals or spaces, and an empty search is everything", () => {
    expect(names("  ÑOQUIS ")).toEqual(names("noquis"));
    expect(names("salmon")).toContain("Salmón con vegetales asados");
    expect(names("   ")).toHaveLength(recipes.length);
  });

  it("finds by ingredient, dishes with it in the name first", () => {
    const found = names("lentejas");
    expect(found.slice(0, 2).sort()).toEqual(["Guiso de lentejas", "Hamburguesas de lentejas"]);
    const calabaza = names("calabaza");
    expect(calabaza[0]).toMatch(/calabaza/i);
    expect(calabaza).toContain("Locro");
  });

  it("every word counts, in any order", () => {
    expect(names("papa pollo")).toContain("Pollo al horno con papas");
    expect(names("pollo locro")).toEqual([]);
  });

  it.each([
    ["lasaña", "Lasagna de carne"],
    ["mozzarella", "Pizza casera de muzzarella"],
    ["pasta", "Ravioles con salsa rosa"],
    ["pescado", "Merluza al horno con papas"],
    ["nuez", "Fideos con pesto"],
    ["papas", "Tortilla de papa"],
    ["limones", "Merluza al horno con papas"],
    ["guiso con lentejas", "Guiso de lentejas"],
    ["tarta con zapallitos", "Tarta de zapallitos"],
    ["tallarines", "Fideos con tuco"],
    ["bolognesa", "Fideos con tuco"],
    ["fideos a la boloñesa", "Fideos con tuco"],
    ["tarta de verdura", "Tarta de acelga"],
  ])("%s finds %s", (query, dish) => expect(names(query)).toContain(dish));

  it("keeps finding on every letter typed", () => {
    for (const [word, dish] of [["lasaña", "Lasagna de carne"], ["milanesas", "Milanesas de carne con puré de papas"], ["ñoquis", "Ñoquis de papa con salsa filetto"]])
      for (let n = 1; n <= word.length; n++) expect(names(word.slice(0, n))).toContain(dish);
  });

  it("nothing for what isn't there", () => expect(names("sushi")).toEqual([]));
});
