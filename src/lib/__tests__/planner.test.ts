// Safety and quality rules of the weekly planner, run against the real catalog
// over many seeds: restrictions are hard filters (a celiac household must never
// get a dish with TACC), the budget pass lowers the cart, the week is varied and
// leftover lunches never add to the cart.

import { isoDay } from "@/lib/calendar";
import { catalog, ingredientsById, recipesById } from "@/lib/catalog";
import { budgetScale, cheapestPlanCost, costPerPortion, storeCostPerPortion, unitPriceOf } from "@/lib/derive";
import {
  cartTotal,
  effectiveShelfLife,
  eligibleRecipes,
  estimateCart,
  generatePlan,
  householdPortions,
  isEligible,
  mulberry32,
  PANTRY_BONUS_MAX,
  type PantryInput,
  RECENT_PENALTY,
  recentPenalties,
  recipeCostPerPortion,
  replaceMeal,
  replan,
  swapCandidates,
} from "@/lib/planner";
import type { Allergen, Diet, Plan, Profile, Protein, Recipe } from "@/lib/types";

const SEEDS = Array.from({ length: 40 }, (_, i) => 1 + i * 7919);
// A Monday, so weekday/weekend rules are deterministic.
const MONDAY = new Date(2026, 10, 2, 12);

function profile(over: Partial<Profile> = {}): Profile {
  return {
    adults: 2,
    kids: 0,
    budgetWeekly: 1_000_000,
    diet: "omnivoro",
    avoidAllergens: [],
    dislikedProteins: [],
    dislikedIngredients: [],
    time: "sin-apuro",
    meals: ["cena"],
    days: 7,
    leftovers: false,
    store: "coto",
    ...over,
  };
}

const plan = (p: Profile, seed: number) => generatePlan(p, catalog, { seed, startDate: MONDAY });
const recipesOf = (pl: Plan): Recipe[] => pl.meals.map((m) => recipesById.get(m.recipeId)!);
/** Allergens of a recipe, read from its ingredients (not just its own label). */
const ingredientAllergens = (r: Recipe) => new Set(r.ingredients.flatMap((ri) => ingredientsById.get(ri.ingredientId)?.allergens ?? []));

describe("catalog sanity the planner relies on", () => {
  it("every recipe ingredient exists and its allergens are declared on the recipe", () => {
    for (const r of catalog.recipes) {
      for (const ri of r.ingredients) expect(ingredientsById.has(ri.ingredientId)).toBe(true);
      for (const a of ingredientAllergens(r)) expect(r.allergens).toContain(a);
    }
  });
});

describe("mulberry32", () => {
  it("is deterministic per seed and stays in [0, 1)", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const xs = Array.from({ length: 200 }, () => a());
    expect(xs).toEqual(Array.from({ length: 200 }, () => b()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(mulberry32(43)()).not.toBe(xs[0]);
  });
});

describe("generatePlan restrictions (hard filters)", () => {
  const DIETS: Diet[] = ["omnivoro", "vegetariano", "vegano", "pescetariano"];

  it.each(DIETS)("only plans recipes compatible with a %s diet", (diet) => {
    for (const seed of SEEDS) {
      const pl = plan(profile({ diet, meals: ["almuerzo", "cena"] }), seed);
      expect(pl.meals.length).toBeGreaterThan(0);
      for (const r of recipesOf(pl)) expect(r.diets).toContain(diet);
    }
  });

  const ALLERGEN_CASES: Allergen[][] = [["gluten"], ["lacteos"], ["huevo"], ["gluten", "lacteos"], ["gluten", "huevo", "lacteos"], ["pescado", "mariscos"], ["soja", "frutos_secos", "mani", "sesamo"]];

  it.each(ALLERGEN_CASES.map((avoid) => ({ avoid, name: avoid.join(" + ") })))("never plans a dish with an avoided allergen ($name)", ({ avoid }) => {
    for (const seed of SEEDS) {
      for (const diet of ["omnivoro", "vegetariano"] as Diet[]) {
        const pl = plan(profile({ diet, avoidAllergens: avoid, meals: ["almuerzo", "cena"], leftovers: seed % 2 === 0 }), seed);
        expect(pl.meals.length).toBeGreaterThan(0);
        for (const r of recipesOf(pl)) {
          for (const a of avoid) {
            expect(r.allergens).not.toContain(a);
            expect(ingredientAllergens(r).has(a)).toBe(false);
          }
        }
      }
    }
  });

  it("celiac + vegan: the small pool still never includes TACC", () => {
    const p = profile({ diet: "vegano", avoidAllergens: ["gluten"], meals: ["almuerzo", "cena"] });
    const pool = eligibleRecipes(p, catalog);
    expect(pool.length).toBeGreaterThan(0);
    for (const seed of SEEDS) for (const r of recipesOf(plan(p, seed))) expect(pool).toContain(r);
  });

  it("never plans a disliked protein", () => {
    const disliked: Protein[] = ["vacuna", "cerdo", "pescado"];
    for (const seed of SEEDS) {
      for (const r of recipesOf(plan(profile({ dislikedProteins: disliked, meals: ["almuerzo", "cena"] }), seed))) {
        expect(disliked).not.toContain(r.protein);
      }
    }
  });

  it("never plans a recipe that uses a disliked ingredient", () => {
    // The three most used ingredients: the strongest test of the filter.
    const uses = new Map<string, number>();
    for (const r of catalog.recipes) for (const ri of r.ingredients) uses.set(ri.ingredientId, (uses.get(ri.ingredientId) ?? 0) + 1);
    const disliked = [...uses.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id]) => id);
    for (const seed of SEEDS) {
      for (const r of recipesOf(plan(profile({ dislikedIngredients: disliked, meals: ["almuerzo", "cena"] }), seed))) {
        for (const ri of r.ingredients) expect(disliked).not.toContain(ri.ingredientId);
      }
    }
  });

  it("isEligible agrees with every hard rule", () => {
    const p = profile({ diet: "vegetariano", avoidAllergens: ["huevo"], dislikedProteins: ["tofu"], dislikedIngredients: ["zapallo"] });
    for (const r of catalog.recipes) {
      const expected =
        r.diets.includes("vegetariano") &&
        !r.allergens.includes("huevo") &&
        r.protein !== "tofu" &&
        !r.ingredients.some((i) => i.ingredientId === "zapallo");
      expect(isEligible(r, p)).toBe(expected);
    }
  });

  it("an empty pool gives an empty plan instead of breaking a rule", () => {
    // Every vegan dish without gluten is built on legumbres.
    const p = profile({ diet: "vegano", avoidAllergens: ["gluten"], dislikedProteins: ["legumbres"] });
    expect(eligibleRecipes(p, catalog)).toEqual([]);
    expect(plan(p, 7).meals).toEqual([]);
  });
});

describe("generatePlan shape", () => {
  it("is deterministic for a seed and start date", () => {
    const a = plan(profile({ meals: ["almuerzo", "cena"] }), 1234);
    const b = plan(profile({ meals: ["almuerzo", "cena"] }), 1234);
    expect(b.meals).toEqual(a.meals);
    expect(a.id).toBe(`plan-${(1234).toString(36)}`);
    expect(a.startDate).toBe(isoDay(MONDAY));
  });

  it("fills every requested slot, in day order", () => {
    const pl = plan(profile({ days: 5, meals: ["almuerzo", "cena"] }), 99);
    expect(pl.meals.map((m) => `${m.day}-${m.meal}`)).toEqual(
      [0, 1, 2, 3, 4].flatMap((d) => [`${d}-almuerzo`, `${d}-cena`]),
    );
  });

  it("cooks for the household (kids count 0.6)", () => {
    expect(householdPortions({ adults: 2, kids: 1 })).toBeCloseTo(2.6);
    expect(householdPortions({ adults: 0, kids: 0 })).toBe(1);
    const pl = plan(profile({ adults: 2, kids: 1 }), 5);
    for (const m of pl.meals) expect(m.portions).toBeCloseTo(2.6);
  });
});

describe("variety", () => {
  it("never repeats a dish within the week when the pool is big enough", () => {
    for (const seed of SEEDS) {
      const pl = plan(profile({ meals: ["almuerzo", "cena"], days: 7 }), seed);
      const ids = pl.meals.map((m) => m.recipeId);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("does not put the same protein on back-to-back cooked meals more than rarely", () => {
    let backToBack = 0;
    let pairs = 0;
    for (const seed of SEEDS) {
      const rs = recipesOf(plan(profile({ days: 7 }), seed));
      for (let i = 1; i < rs.length; i++) {
        pairs++;
        if (rs[i].protein === rs[i - 1].protein && rs[i].protein !== "ninguna") backToBack++;
      }
    }
    expect(backToBack / pairs).toBeLessThan(0.1);
  });

  it("an omnivore week mixes at least three proteins", () => {
    for (const seed of SEEDS) {
      const rs = recipesOf(plan(profile({ days: 7 }), seed));
      expect(new Set(rs.map((r) => r.protein)).size).toBeGreaterThanOrEqual(3);
    }
  });

  it("rotates instead of piling on one dish when the pool is smaller than the week", () => {
    const p = profile({ diet: "vegano", avoidAllergens: ["gluten"], meals: ["almuerzo", "cena"], days: 7 });
    const pool = eligibleRecipes(p, catalog);
    for (const seed of SEEDS) {
      const counts = new Map<string, number>();
      for (const m of plan(p, seed).meals) counts.set(m.recipeId, (counts.get(m.recipeId) ?? 0) + 1);
      const max = Math.max(...counts.values());
      expect(max).toBeLessThanOrEqual(Math.ceil(14 / pool.length));
    }
  });

  it("different seeds give different weeks", () => {
    const weeks = new Set(SEEDS.map((s) => plan(profile(), s).meals.map((m) => m.recipeId).join(",")));
    expect(weeks.size).toBeGreaterThan(SEEDS.length / 2);
  });
});

describe("budget fitting", () => {
  it("a tight budget lowers the cart compared with a roomy one", () => {
    let tighter = 0;
    for (const seed of SEEDS) {
      const roomy = cartTotal(estimateCart(plan(profile({ budgetWeekly: 1_000_000 }), seed), catalog));
      const tight = cartTotal(estimateCart(plan(profile({ budgetWeekly: 20_000 }), seed), catalog));
      expect(tight).toBeLessThanOrEqual(roomy);
      if (tight < roomy) tighter++;
    }
    expect(tighter).toBeGreaterThan(SEEDS.length * 0.8);
  });

  it("an impossible budget still yields a full plan of the cheapest dishes it can find", () => {
    const p = profile({ budgetWeekly: 1 });
    const pool = eligibleRecipes(p, catalog);
    const costs = pool.map((r) => recipeCostPerPortion(r, catalog)).sort((a, b) => a - b);
    const median = costs[Math.floor(costs.length / 2)];
    for (const seed of SEEDS.slice(0, 10)) {
      const pl = plan(p, seed);
      expect(pl.meals).toHaveLength(7);
      const avg = recipesOf(pl).reduce((s, r) => s + recipeCostPerPortion(r, catalog), 0) / pl.meals.length;
      expect(avg).toBeLessThan(median);
    }
  });

  it("budget swaps keep proteins off back-to-back meals", () => {
    let backToBack = 0;
    let pairs = 0;
    for (const seed of SEEDS) {
      const rs = recipesOf(plan(profile({ budgetWeekly: 60_000 }), seed));
      for (let i = 1; i < rs.length; i++) {
        pairs++;
        if (rs[i].protein === rs[i - 1].protein && rs[i].protein !== "ninguna") backToBack++;
      }
    }
    expect(backToBack / pairs).toBeLessThan(0.1);
  });

  it("budget swaps keep the restrictions", () => {
    const p = profile({ budgetWeekly: 5_000, avoidAllergens: ["gluten", "lacteos"], dislikedProteins: ["cerdo"] });
    for (const seed of SEEDS) for (const r of recipesOf(plan(p, seed))) expect(isEligible(r, p)).toBe(true);
  });
});

describe("leftovers", () => {
  const p = profile({ meals: ["almuerzo", "cena"], leftovers: true, days: 5 });

  it("every lunch after day 0 is yesterday's dinner, cooked twice as big", () => {
    for (const seed of SEEDS.slice(0, 10)) {
      const pl = plan(p, seed);
      const hh = householdPortions(p);
      for (const m of pl.meals) {
        if (m.meal === "almuerzo" && m.day > 0) {
          expect(m.fromLeftovers).toBe(true);
          expect(m.portions).toBe(0);
          const dinner = pl.meals.find((d) => d.day === m.day - 1 && d.meal === "cena")!;
          expect(m.recipeId).toBe(dinner.recipeId);
          expect(dinner.portions).toBe(hh * 2);
        }
      }
      // The last dinner feeds nobody's lunch.
      expect(pl.meals.find((m) => m.day === 4 && m.meal === "cena")!.portions).toBe(hh);
      expect(pl.meals.find((m) => m.day === 0 && m.meal === "almuerzo")!.fromLeftovers).toBeFalsy();
    }
  });

  it("leftover slots don't add to the cart", () => {
    const pl = plan(p, 77);
    const withoutLeftovers = { meals: pl.meals.filter((m) => !m.fromLeftovers) };
    expect(estimateCart(pl, catalog)).toEqual(estimateCart(withoutLeftovers, catalog));
    // Even if a leftover slot somehow carried portions, it is skipped.
    const tampered = { meals: pl.meals.map((m) => (m.fromLeftovers ? { ...m, portions: 10 } : m)) };
    expect(cartTotal(estimateCart(tampered, catalog))).toBe(cartTotal(estimateCart(pl, catalog)));
  });

  it("only applies when both meals are planned", () => {
    const pl = plan(profile({ meals: ["cena"], leftovers: true }), 3);
    expect(pl.meals.some((m) => m.fromLeftovers)).toBe(false);
  });

  it("dinners that feed tomorrow's lunch are dishes that reheat well", () => {
    let feeding = 0;
    let travels = 0;
    for (const seed of SEEDS) {
      for (const m of plan(p, seed).meals) {
        if (m.meal !== "cena" || m.day === p.days - 1) continue;
        const r = recipesById.get(m.recipeId)!;
        feeding++;
        if (r.tags.includes("rinde-sobras")) travels++;
        // A salad or a steak reheated for lunch.
        expect(r.tags.includes("liviano") && !r.tags.includes("rinde-sobras")).toBe(false);
      }
    }
    expect(travels / feeding).toBeGreaterThan(0.6);
  });

  it("replacing a dinner also replaces the leftovers lunch tied to it", () => {
    const pl = plan(p, 11);
    const other = catalog.recipes.find((r) => !pl.meals.some((m) => m.recipeId === r.id))!;
    const next = replaceMeal(pl, 1, "cena", other.id);
    expect(next.meals.find((m) => m.day === 1 && m.meal === "cena")!.recipeId).toBe(other.id);
    expect(next.meals.find((m) => m.day === 2 && m.meal === "almuerzo")!.recipeId).toBe(other.id);
    expect(next.meals.find((m) => m.day === 1 && m.meal === "almuerzo")!.recipeId).toBe(pl.meals.find((m) => m.day === 1 && m.meal === "almuerzo")!.recipeId);
  });
});

describe("estimateCart", () => {
  it("consolidates an ingredient across recipes and rounds to packs", () => {
    const pl = plan(profile({ meals: ["almuerzo", "cena"] }), 21);
    const lines = estimateCart(pl, catalog);
    const ids = lines.map((l) => l.ingredientId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const l of lines) {
      const ing = ingredientsById.get(l.ingredientId)!;
      if (ing.soldByWeight && ing.pack.unit === "g") {
        expect(l.weightToBuy! % 100).toBe(0);
        expect(l.weightToBuy!).toBeGreaterThanOrEqual(l.needed);
      } else {
        expect(Number.isInteger(l.packs)).toBe(true);
        expect(l.packs).toBeGreaterThanOrEqual(1);
        // 5% tolerance before rounding up to another pack.
        expect(l.packs * ing.pack.size).toBeGreaterThanOrEqual(l.needed * 0.95 - 1e-9);
      }
    }
  });
});

describe("swapCandidates", () => {
  it("only offers eligible recipes other than the current one", () => {
    const p = profile({ avoidAllergens: ["gluten"], dislikedProteins: ["pollo"] });
    const pl = plan(p, 8);
    const current = pl.meals[2].recipeId;
    const alts = swapCandidates(pl, 2, "cena", p, catalog);
    expect(alts.length).toBeGreaterThan(0);
    expect(alts.length).toBeLessThanOrEqual(6);
    for (const r of alts) {
      expect(r.id).not.toBe(current);
      expect(isEligible(r, p)).toBe(true);
    }
  });
});

describe("variety across weeks", () => {
  // The proposed budgets are worked out on a week that starts today (weekends allow longer dishes): pin it.
  beforeAll(() => void jest.useFakeTimers({ now: MONDAY }));
  afterAll(() => void jest.useRealTimers());

  const cooked = (pl: Plan) => [...new Set(pl.meals.filter((m) => !m.fromLeftovers).map((m) => m.recipeId))];

  it("recentPenalties: the more recent the week the more it weighs, past the fourth not at all", () => {
    const pen = recentPenalties([["a", "b"], ["b", "c"], [], ["e"], ["d"]]);
    expect(pen.get("a")).toBe(RECENT_PENALTY[0]);
    expect(pen.get("b")).toBe(RECENT_PENALTY[0]);
    expect(pen.get("c")).toBe(RECENT_PENALTY[1]);
    expect(pen.get("e")).toBe(RECENT_PENALTY[3]);
    expect(pen.has("d")).toBe(false);
    expect([...RECENT_PENALTY].sort((a, b) => b - a)).toEqual(RECENT_PENALTY);
  });

  // Eight weeks in a row, each planned with the ones before as history, at the budget the app proposes.
  describe("over eight weeks", () => {
    const WEEKS = 8;
    const HOMES = 6;
    type Preset = "ajustado" | "normal";
    const home = (over: Partial<Profile>, preset: Preset = "normal") => {
      const p = profile({ days: 5, time: "normal", ...over });
      return { ...p, budgetWeekly: budgetScale(p, cheapestPlanCost(p))[preset] };
    };
    const live = (p: Profile) =>
      Array.from({ length: HOMES }, (_, h) => {
        const weeks: Plan[] = [];
        for (let w = 0; w < WEEKS; w++) {
          weeks.unshift(generatePlan(p, catalog, { seed: (h + 1) * 7919 + w * 104729, startDate: new Date(2026, 10, 2 + w * 7, 12), recent: weeks.map(cooked) }));
        }
        return weeks.reverse();
      });
    /** Share of the dinners that were also on the table the week before. */
    const backToBack = (homes: Plan[][]) => {
      const all = homes.flatMap((weeks) => weeks.slice(1).flatMap((pl, i) => cooked(pl).map((id) => cooked(weeks[i]).includes(id))));
      return all.filter(Boolean).length / all.length;
    };
    const mostSeen = (weeks: Plan[]) => Math.max(...[...new Set(weeks.flatMap(cooked))].map((id) => weeks.filter((pl) => cooked(pl).includes(id)).length));
    const overLimit = (p: Profile, pl: Plan) => {
      const [week, weekend] = p.time === "rapido" ? [35, 50] : [60, 120];
      return pl.meals.filter((m) => !m.fromLeftovers && recipesById.get(m.recipeId)!.timeMinutes > (m.day >= 5 ? weekend : week)).length;
    };

    // `most`: weeks out of eight the dish seen most may be on.
    it.each<[string, Partial<Profile>, number]>([
      ["two adults", {}, 3],
      ["two adults, seven dinners", { days: 7 }, 3],
      ["two adults and two kids", { kids: 2 }, 3],
      ["lunch and dinner every day", { days: 7, meals: ["almuerzo", "cena"] }, 5],
      ["in a hurry", { time: "rapido" }, 4],
      ["vegetarian", { diet: "vegetariano" }, 4],
      ["pescetarian", { diet: "pescetariano" }, 4],
      ["celiac", { avoidAllergens: ["gluten"] }, 4],
    ])("%s: dishes don't come back the next week, within budget and time", (_, over, most) => {
      const p = home(over);
      const homes = live(p);
      expect(backToBack(homes)).toBeLessThanOrEqual(0.01);
      for (const weeks of homes) {
        expect(mostSeen(weeks)).toBeLessThanOrEqual(most);
        for (const pl of weeks) {
          expect(cartTotal(estimateCart(pl, catalog))).toBeLessThanOrEqual(p.budgetWeekly);
          expect(overLimit(p, pl)).toBe(0);
        }
      }
    });

    it("on a tight budget a dish comes back the next week only now and then, and the week still fits", () => {
      const p = home({}, "ajustado");
      const homes = live(p);
      expect(backToBack(homes)).toBeLessThan(0.1);
      for (const pl of homes.flat()) expect(cartTotal(estimateCart(pl, catalog))).toBeLessThanOrEqual(p.budgetWeekly);
    });

    it("at the lowest budget, or with «lo más barato», what was eaten lately doesn't make the week dearer", () => {
      const cost = (pl: Plan) => cartTotal(estimateCart(pl, catalog));
      for (const over of [{}, { diet: "vegano", time: "rapido" }, { avoidAllergens: ["gluten", "lacteos"] }] as Partial<Profile>[]) {
        const base = home(over);
        const floor = { ...base, budgetWeekly: budgetScale(base, cheapestPlanCost(base)).min };
        const cheapest = { ...base, cheapest: true };
        for (const seed of SEEDS.slice(0, 20)) {
          const recent = [cooked(generatePlan(floor, catalog, { seed: seed + 1, startDate: MONDAY }))];
          const week = (p: Profile, r?: string[][]) => cost(generatePlan(p, catalog, { seed, startDate: MONDAY, recent: r }));
          if (week(floor) <= floor.budgetWeekly) expect(week(floor, recent)).toBeLessThanOrEqual(floor.budgetWeekly);
          // Up to 10 % dearer: less than that isn't worth eating the same again.
          expect(week(cheapest, recent) * 0.9).toBeLessThanOrEqual(week(cheapest));
        }
      }
    });

    it("not at the price of cooking a dish once its freshest ingredient has gone off", () => {
      for (const over of [{ days: 7 }, { days: 7, diet: "vegetariano" }, { days: 7, diet: "pescetariano", time: "rapido" }] as Partial<Profile>[]) {
        const meals = live(home(over)).flat().flatMap((pl) => pl.meals);
        const gone = meals.filter((m) => recipesById.get(m.recipeId)!.ingredients.some((i) => effectiveShelfLife(ingredientsById.get(i.ingredientId)!) < m.day + 1));
        expect(gone.length / meals.length).toBeLessThan(0.01);
      }
    });

    it("a first week, with nothing to repeat, gives up the time limit before the budget", () => {
      const p = profile({ diet: "vegetariano", avoidAllergens: ["gluten"], time: "rapido", days: 7, meals: ["almuerzo", "cena"], leftovers: true, budgetWeekly: 100_000 });
      for (const seed of SEEDS.slice(0, 20)) expect(cartTotal(estimateCart(plan(p, seed), catalog))).toBeLessThanOrEqual(p.budgetWeekly);
    });

    it("quick, cheap dishes without meat get their turn", () => {
      const quickCheap = catalog.recipes.filter((r) => r.costTier === 1 && r.timeMinutes <= 40 && r.diets.includes("vegetariano"));
      const dinners = new Set(live(home({})).flat().flatMap(cooked));
      expect(quickCheap.filter((r) => dinners.has(r.id)).length / quickCheap.length).toBeGreaterThan(0.6);
      // Five dinners don't reach the whole catalog in eight weeks: these three show up in the weeks with lunch too.
      const both = new Set(live(home({ days: 7, meals: ["almuerzo", "cena"] })).flat().flatMap(cooked));
      for (const id of ["noquis-con-filetto", "fideos-con-pesto", "crema-de-calabaza"]) expect(both).toContain(id);
    });

    it("a pool smaller than two weeks repeats, and still fills every week", () => {
      const p = home({ diet: "vegano" });
      for (const pl of live(p).flat()) expect(cooked(pl)).toHaveLength(5);
    });
  });

  it("the dishes offered for a swap leave last week's for the end", () => {
    const p = profile({ days: 5, time: "normal" });
    for (const seed of SEEDS.slice(0, 15)) {
      const last = cooked(plan(p, seed));
      const now = generatePlan(p, catalog, { seed: seed + 1, startDate: MONDAY, recent: [last] });
      for (const r of swapCandidates(now, 2, "cena", p, catalog, 6, [last])) expect(last).not.toContain(r.id);
    }
  });

  it("planning the week again keeps away from last week's dishes in the budget pass too", () => {
    const p = profile({ days: 5, time: "normal" });
    const tight = { ...p, budgetWeekly: budgetScale(p, cheapestPlanCost(p)).normal };
    // A dear dish kept by hand: the other days have to make up for it.
    const dear = "bife-con-ensalada";
    for (const seed of SEEDS) {
      const last = cooked(plan(tight, seed)).filter((id) => id !== dear);
      const now = generatePlan(tight, catalog, { seed: seed + 1, startDate: MONDAY, recent: [last] });
      const next = replan(replaceMeal(now, 0, "cena", dear, true), tight, catalog, 0, [last]);
      expect(cooked(next).filter((id) => last.includes(id))).toEqual([]);
      expect(cartTotal(estimateCart(next, catalog))).toBeLessThanOrEqual(tight.budgetWeekly);
    }
  });

  it("the budget comes before the variety: what was eaten lately never makes a week go over", () => {
    const p = profile({ days: 5, time: "normal" });
    const tight = { ...p, budgetWeekly: budgetScale(p, cheapestPlanCost(p)).normal };
    const total = (pl: Plan) => cartTotal(estimateCart(pl, catalog));
    // One portion of risotto opens a whole pack of several dear things: the hardest dish to make up for.
    for (const seed of SEEDS) {
      const held = replaceMeal(plan(tight, seed), 0, "cena", "risotto-de-hongos", true);
      const free = total(replan(held, tight, catalog, 0));
      const varied = total(replan(held, tight, catalog, 0, [cooked(held)]));
      if (free <= tight.budgetWeekly) expect(varied).toBeLessThanOrEqual(tight.budgetWeekly);
    }
  });

  it("steers away from last week's dishes", () => {
    const p = profile({ days: 5 });
    let repeatedWithout = 0;
    let repeatedWith = 0;
    for (const seed of SEEDS) {
      const last = cooked(plan(p, seed));
      const without = generatePlan(p, catalog, { seed: seed + 1, startDate: MONDAY });
      const withHistory = generatePlan(p, catalog, { seed: seed + 1, startDate: MONDAY, recent: [last] });
      repeatedWithout += cooked(without).filter((id) => last.includes(id)).length;
      repeatedWith += cooked(withHistory).filter((id) => last.includes(id)).length;
    }
    expect(repeatedWith).toBeLessThan(repeatedWithout / 3);
  });

  it("is a soft penalty: a small pool still fills the whole week", () => {
    const p = profile({ diet: "vegano", avoidAllergens: ["gluten"], days: 7 });
    const pool = eligibleRecipes(p, catalog).map((r) => r.id);
    expect(pool.length).toBeGreaterThan(0);
    for (const seed of SEEDS.slice(0, 10)) {
      const pl = generatePlan(p, catalog, { seed, startDate: MONDAY, recent: [pool, pool] });
      expect(pl.meals).toHaveLength(7);
      for (const r of recipesOf(pl)) expect(isEligible(r, p)).toBe(true);
    }
  });

  it("keeps the restrictions and is deterministic with history", () => {
    const p = profile({ avoidAllergens: ["gluten"], dislikedProteins: ["cerdo"] });
    const recent = [cooked(plan(p, 3)), cooked(plan(p, 4))];
    const a = generatePlan(p, catalog, { seed: 9, startDate: MONDAY, recent });
    expect(generatePlan(p, catalog, { seed: 9, startDate: MONDAY, recent })).toEqual({ ...a, createdAt: expect.any(String) });
    for (const r of recipesOf(a)) expect(isEligible(r, p)).toBe(true);
  });
});

describe("repeating a week (prefer)", () => {
  it("plans the same dishes again, placed by the usual rules", () => {
    const p = profile({ days: 5, budgetWeekly: 60_000 });
    for (const seed of SEEDS.slice(0, 10)) {
      const week = plan(p, seed);
      const ids = week.meals.map((m) => m.recipeId);
      const again = generatePlan(p, catalog, { seed: seed + 99, startDate: new Date(2026, 10, 9, 12), prefer: ids });
      expect(new Set(again.meals.map((m) => m.recipeId))).toEqual(new Set(ids));
    }
  });

  it("skips dishes the household can no longer eat and fills the rest", () => {
    const before = profile({ days: 5 });
    const week = plan(before, 11);
    const gone = recipesById.get(week.meals[0].recipeId)!;
    const now = profile({ days: 5, dislikedProteins: [gone.protein] });
    const again = generatePlan(now, catalog, { seed: 12, startDate: MONDAY, prefer: week.meals.map((m) => m.recipeId) });
    expect(again.meals).toHaveLength(5);
    for (const r of recipesOf(again)) expect(isEligible(r, now)).toBe(true);
    expect(again.meals.some((m) => m.recipeId === gone.id)).toBe(false);
  });

  it("works with more days than the week had", () => {
    const week = plan(profile({ days: 3 }), 5);
    const again = generatePlan(profile({ days: 7 }), catalog, { seed: 6, startDate: MONDAY, prefer: week.meals.map((m) => m.recipeId) });
    expect(again.meals).toHaveLength(7);
    expect(new Set(again.meals.map((m) => m.recipeId)).size).toBe(7);
    for (const m of week.meals) expect(again.meals.some((x) => x.recipeId === m.recipeId)).toBe(true);
  });
});

describe("swapCandidates variety", () => {
  it("avoids the protein of the meals right before and after the slot, not the week's last one", () => {
    let clash = 0;
    for (const seed of SEEDS) {
      const p = profile();
      const pl = plan(p, seed);
      const [top] = swapCandidates(pl, 3, "cena", p, catalog, 1);
      const around = [2, 4].map((d) => recipesById.get(pl.meals.find((m) => m.day === d)!.recipeId)!.protein);
      if (top.protein !== "ninguna" && around.includes(top.protein)) clash++;
    }
    expect(clash / SEEDS.length).toBeLessThan(0.05);
  });
});

describe("replan (editing an answer from Vos)", () => {
  const before = profile({ meals: ["almuerzo", "cena"], leftovers: true, days: 7 });
  const cookedIds = (pl: Plan) => pl.meals.filter((m) => !m.fromLeftovers).map((m) => m.recipeId);

  it("gives the same week when the answers didn't change", () => {
    const pl = plan(before, 5);
    expect(replan(pl, before, catalog, 0).meals).toEqual(pl.meals);
  });

  it("keeps steering clear of the last weeks' dishes", () => {
    let repeatedWithout = 0;
    let repeatedWith = 0;
    for (const seed of SEEDS.slice(0, 20)) {
      const last = cookedIds(plan(before, seed + 1));
      const pl = plan(before, seed);
      const after = { ...before, adults: 3 };
      repeatedWithout += cookedIds(replan(pl, after, catalog, 0)).filter((id) => last.includes(id)).length;
      repeatedWith += cookedIds(replan(pl, after, catalog, 0, [last])).filter((id) => last.includes(id)).length;
    }
    expect(repeatedWith).toBeLessThan(repeatedWithout / 2);
  });

  it("keeps the days already past, without serving them again later", () => {
    const pl = plan(before, 5);
    const after = { ...before, dislikedProteins: ["vacuna", "pollo"] as Protein[] };
    const next = replan(pl, after, catalog, 3);
    for (const m of pl.meals.filter((m) => m.day < 3 && !m.fromLeftovers)) {
      if (!isEligible(recipesById.get(m.recipeId)!, after)) continue;
      expect(next.meals.find((n) => n.day === m.day && n.meal === m.meal)!.recipeId).toBe(m.recipeId);
    }
    expect(next.startDate).toBe(pl.startDate);
    expect(new Set(cookedIds(next)).size).toBe(cookedIds(next).length);
  });

  it("keeps a dish picked by hand, with its leftovers lunch", () => {
    const pl = plan(before, 5);
    const picked = eligibleRecipes(before, catalog).find((r) => !pl.meals.some((m) => m.recipeId === r.id))!;
    const swapped = replaceMeal(pl, 4, "cena", picked.id, true);
    const next = replan(swapped, { ...before, adults: 3 }, catalog, 0);
    const dinner = next.meals.find((m) => m.day === 4 && m.meal === "cena")!;
    expect(dinner).toMatchObject({ recipeId: picked.id, picked: true, portions: 6 });
    expect(next.meals.find((m) => m.day === 5 && m.meal === "almuerzo")!.recipeId).toBe(picked.id);
    expect(new Set(cookedIds(next)).size).toBe(cookedIds(next).length);
  });

  it("a pick past the time preference stays when another answer changes", () => {
    const quick = { ...before, time: "rapido" as const };
    const pl = plan(quick, 5);
    const slow = eligibleRecipes(quick, catalog).find((r) => r.timeMinutes >= 90 && !pl.meals.some((m) => m.recipeId === r.id))!;
    const next = replan(replaceMeal(pl, 2, "cena", slow.id, true), { ...quick, adults: 3 }, catalog, 0);
    expect(next.meals.find((m) => m.day === 2 && m.meal === "cena")!.recipeId).toBe(slow.id);
  });

  it("drops a hand-picked dish that breaks a new restriction", () => {
    const pl = plan(before, 5);
    const picked = eligibleRecipes(before, catalog).find((r) => r.allergens.includes("gluten") && !pl.meals.some((m) => m.recipeId === r.id))!;
    const swapped = replaceMeal(pl, 4, "cena", picked.id, true);
    const after = { ...before, avoidAllergens: ["gluten"] as Allergen[] };
    for (const today of [-1, 0, 6, 9]) {
      for (const m of replan(swapped, after, catalog, today).meals) expect(isEligible(recipesById.get(m.recipeId)!, after)).toBe(true);
    }
  });

  it("a lower budget still lowers the cart when dishes were picked by hand", () => {
    const roomy = { ...before, budgetWeekly: 200_000 };
    const tight = { ...before, budgetWeekly: 70_000 };
    let kept = 0;
    let fresh = 0;
    let was = 0;
    for (const seed of SEEDS.slice(0, 20)) {
      let pl = plan(roomy, seed);
      const [a, b] = swapCandidates(pl, 2, "cena", roomy, catalog, 2);
      pl = replaceMeal(replaceMeal(pl, 2, "cena", a.id, true), 4, "cena", b.id, true);
      was += cartTotal(estimateCart(pl, catalog));
      kept += cartTotal(estimateCart(replan(pl, tight, catalog, 0), catalog));
      fresh += cartTotal(estimateCart(plan(tight, seed), catalog));
    }
    // The two picks stay (and cost what they cost); every other day makes room for the new budget.
    expect(kept).toBeLessThan(was * 0.75);
    expect(kept / fresh).toBeLessThan(1.25);
  });
});

describe("pantry bonus", () => {
  const p = profile({ days: 5 });
  const withPantry = (seed: number, pantry: PantryInput[]) => generatePlan(p, catalog, { seed, startDate: MONDAY, pantry });
  const uses = (pl: Plan, ingredientId: string) => pl.meals.filter((m) => !m.fromLeftovers && recipesById.get(m.recipeId)!.ingredients.some((i) => i.ingredientId === ingredientId));
  const count = (make: (seed: number) => Plan, ingredientId: string) => SEEDS.reduce((n, seed) => n + Math.min(1, uses(make(seed), ingredientId).length), 0);

  it("dishes that use a leftover pack come up more often", () => {
    for (const id of ["garbanzos-lata", "choclo-lata", "crema-leche"]) {
      const without = count((seed) => plan(p, seed), id);
      const withIt = count((seed) => withPantry(seed, [{ ingredientId: id, qty: 600, daysLeft: 300 }]), id);
      expect(withIt).toBeGreaterThan(without);
    }
  });

  it("what's about to go off goes into the first days", () => {
    const pantry = [{ ingredientId: "brocoli", qty: 500, daysLeft: 2 }];
    let early = 0;
    let late = 0;
    let earlyWithout = 0;
    for (const seed of SEEDS) {
      for (const m of uses(withPantry(seed, pantry), "brocoli")) {
        if (m.day < 2) early++;
        else late++;
      }
      earlyWithout += uses(plan(p, seed), "brocoli").filter((m) => m.day < 2).length;
    }
    expect(early).toBeGreaterThan(earlyWithout);
    expect(early).toBeGreaterThan(late);
  });

  it("stays soft: restrictions, no repeats, and a dish never chosen for the pantry alone over a hard rule", () => {
    const celiac = { ...p, avoidAllergens: ["gluten"] as Allergen[] };
    const glutenOnly = catalog.recipes.find((r) => r.allergens.includes("gluten"))!.ingredients.find((i) => ingredientsById.get(i.ingredientId)!.allergens?.includes("gluten"))!;
    for (const seed of SEEDS.slice(0, 10)) {
      const pl = generatePlan(celiac, catalog, { seed, startDate: MONDAY, pantry: [{ ingredientId: glutenOnly.ingredientId, qty: 5000, daysLeft: 2 }] });
      for (const r of recipesOf(pl)) expect(r.allergens).not.toContain("gluten");
      const cooked = pl.meals.filter((m) => !m.fromLeftovers).map((m) => m.recipeId);
      expect(new Set(cooked).size).toBe(cooked.length);
    }
  });

  it("an entry with no amount only pulls when it's about to go off; a gone-off one never", () => {
    for (const seed of SEEDS.slice(0, 10)) {
      expect(withPantry(seed, [{ ingredientId: "cebolla", daysLeft: 30 }]).meals).toEqual(plan(p, seed).meals);
      expect(withPantry(seed, [{ ingredientId: "brocoli", qty: 500, daysLeft: 0 }]).meals).toEqual(plan(p, seed).meals);
    }
  });

  it("the pull stops once the amount at home is used up", () => {
    // Weeks with two or more dishes on crema: a pantry full of it vs enough for one dish.
    const twice = (qty: number) => SEEDS.filter((seed) => uses(withPantry(seed, [{ ingredientId: "crema-leche", qty, daysLeft: 300 }]), "crema-leche").length >= 2).length;
    expect(twice(5000)).toBeGreaterThan(twice(1));
  });

  it("is capped below the penalty for last week's dishes", () => {
    expect(PANTRY_BONUS_MAX).toBeLessThan(RECENT_PENALTY[0]);
  });
});

describe('"Lo más barato posible"', () => {
  const base = (adults: number, kids: number, meals: Profile["meals"], days: number): Profile => ({
    adults,
    kids,
    budgetWeekly: 0,
    diet: "omnivoro",
    avoidAllergens: [],
    dislikedProteins: [],
    dislikedIngredients: [],
    time: "normal",
    meals,
    days,
    leftovers: false,
    store: "coto",
  });
  const households = [base(1, 0, ["cena"], 5), base(2, 0, ["cena"], 5), base(2, 2, ["almuerzo", "cena"], 7), base(4, 0, ["cena"], 7)];
  const total = (p: Profile, seed: number) => cartTotal(estimateCart(generatePlan(p, catalog, { seed, startDate: new Date(2026, 10, 2, 12) }), catalog));

  it.each(households.map((p) => [`${p.adults}a${p.kids}k ${p.meals.join("+")} ${p.days}d`, p] as const))("%s: the slider's minimum is a week the planner really builds, without repeating dishes", (_, p) => {
    const scale = budgetScale(p, cheapestPlanCost({ ...p, cheapest: true }));
    for (const seed of [7, 1234, 99999]) {
      const plan = generatePlan({ ...p, cheapest: true, budgetWeekly: scale.min }, catalog, { seed, startDate: new Date(2026, 10, 2, 12) });
      const cooked = plan.meals.filter((m) => !m.fromLeftovers).map((m) => m.recipeId);
      expect(new Set(cooked).size).toBe(cooked.length);
      expect(cartTotal(estimateCart(plan, catalog))).toBeLessThanOrEqual(scale.min * 1.12);
    }
  });

  it("a budget set at the slider's minimum is one most weeks keep to, whatever day it's asked", () => {
    jest.useFakeTimers();
    try {
      for (const p of households) {
        let over = 0;
        for (let day = 2; day < 9; day++) {
          // The minimum is worked out from today, and the week starts today.
          const start = new Date(2026, 10, day, 12);
          jest.setSystemTime(start);
          const { min } = budgetScale(p, cheapestPlanCost(p));
          for (let i = 0; i < 6; i++) {
            const plan = generatePlan({ ...p, budgetWeekly: min }, catalog, { seed: 1 + i * 7919, startDate: start });
            if (cartTotal(estimateCart(plan, catalog)) > min) over++;
          }
        }
        expect(over / 42).toBeLessThan(0.25);
      }
    } finally {
      jest.useRealTimers();
    }
  });

  it("costs less than a normal week at the household's own budget", () => {
    for (const p of households) {
      const scale = budgetScale(p, cheapestPlanCost({ ...p, cheapest: true }));
      expect(total({ ...p, cheapest: true }, 7)).toBeLessThan(total({ ...p, budgetWeekly: scale.normal }, 7));
    }
  });

  it('the "ajustado" preset fits its own number', () => {
    for (const p of households) {
      const scale = budgetScale(p, cheapestPlanCost({ ...p, cheapest: true }));
      expect(total({ ...p, budgetWeekly: scale.ajustado }, 7)).toBeLessThanOrEqual(scale.ajustado * 1.02);
    }
  });
});

describe("per-portion cost at the store in use", () => {
  const recipe = catalog.recipes[0];
  const first = recipe.ingredients[0];

  it("is our estimate when the store has no prices yet", () => {
    expect(storeCostPerPortion(recipe, () => undefined)).toBeCloseTo(costPerPortion(recipe));
  });

  it("takes each ingredient at what the store charges per unit", () => {
    // The store sells 1000 units of the first ingredient for $ 5.000: $ 5 a unit.
    const unit = unitPriceOf({ status: "ok", cost: 5000, covers: 1000 })!;
    expect(unit).toBe(5);
    const other = storeCostPerPortion(recipe, (id) => (id === first.ingredientId ? unit : undefined));
    const ing = ingredientsById.get(first.ingredientId)!;
    expect(other - costPerPortion(recipe)).toBeCloseTo(first.qty * (5 - ing.estPriceArs / ing.pack.size));
  });

  it("a line the store didn't find has no unit price", () => {
    expect(unitPriceOf({ status: "not-found", cost: undefined, covers: undefined })).toBeUndefined();
    expect(unitPriceOf(undefined)).toBeUndefined();
  });
});
