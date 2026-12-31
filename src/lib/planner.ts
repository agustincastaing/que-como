// Weekly planner: picks recipes for every slot so that the week is varied,
// fits the household's restrictions and budget, reuses ingredients across
// meals (less waste, smaller cart) and cooks perishables early in the week.
// Pure functions: the catalog is passed in, so this runs anywhere (the phone, Node scripts, tests).

import { dayDate, isoDay } from "./calendar";
import { estPrice } from "./estimates";
import type {
  CartLineEstimate,
  Ingredient,
  MealType,
  Plan,
  PlannedMeal,
  Profile,
  Recipe,
} from "./types";
import { isRedMeat, vegGrams } from "./veg";

export interface Catalog {
  recipes: Recipe[];
  ingredients: Map<string, Ingredient>;
}

const KID_PORTION = 0.6;
const FREEZABLE = new Set(["carniceria", "pescaderia"]);
const MEAT = new Set(["vacuna", "pollo", "cerdo", "pescado", "mariscos"]);
const WEIGHT_STEP_G = 100;

export function householdPortions(profile: Pick<Profile, "adults" | "kids">): number {
  return Math.max(1, profile.adults + profile.kids * KID_PORTION);
}

// ---------------------------------------------------------------------------
// Deterministic RNG so a plan can be regenerated from its seed.

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Eligibility

export function isEligible(recipe: Recipe, profile: Profile): boolean {
  if (!recipe.diets.includes(profile.diet)) return false;
  if (recipe.allergens.some((a) => profile.avoidAllergens.includes(a))) return false;
  if (profile.removedRecipes?.includes(recipe.id)) return false;
  if (profile.dislikedProteins.includes(recipe.protein)) return false;
  if (recipe.ingredients.some((i) => profile.dislikedIngredients.includes(i.ingredientId))) {
    return false;
  }
  return true;
}


function isWeekend(startDate: Date, day: number): boolean {
  const d = new Date(startDate);
  d.setDate(d.getDate() + day);
  const wd = d.getDay();
  return wd === 0 || wd === 6;
}

function maxMinutes(profile: Profile, weekend: boolean): number {
  switch (profile.time) {
    case "rapido":
      return weekend ? 50 : 35;
    case "normal":
      return weekend ? 120 : 60;
    default:
      return Infinity;
  }
}

// ---------------------------------------------------------------------------
// Cost

export function recipeCostPerPortion(recipe: Recipe, catalog: Catalog): number {
  let total = 0;
  for (const ri of recipe.ingredients) {
    const ing = catalog.ingredients.get(ri.ingredientId);
    if (!ing) continue;
    total += (ri.qty / ing.pack.size) * estPrice(ing);
  }
  return total;
}

/** Meat and fish go to the freezer the day you shop, so they don't force an early slot. */
export function effectiveShelfLife(ing: Ingredient): number {
  return FREEZABLE.has(ing.category) ? Math.max(ing.shelfLifeDays, 7) : ing.shelfLifeDays;
}

function minShelfLife(recipe: Recipe, catalog: Catalog): number {
  let min = Infinity;
  for (const ri of recipe.ingredients) {
    const ing = catalog.ingredients.get(ri.ingredientId);
    if (ing) min = Math.min(min, effectiveShelfLife(ing));
  }
  return min;
}

/** Points lost by a dish on a day its freshest ingredient no longer keeps (0 = it does). */
function pastShelf(recipe: Recipe, day: number, catalog: Catalog): number {
  const late = day + 1 - minShelfLife(recipe, catalog);
  return late > 0 ? PAST_SHELF + late * PAST_SHELF_DAY : 0;
}

/** Consolidated shopping needs for a plan, with packs rounded the way a store sells them. */
export function estimateCart(plan: Pick<Plan, "meals">, catalog: Catalog): CartLineEstimate[] {
  const recipesById = new Map(catalog.recipes.map((r) => [r.id, r]));
  const lines = new Map<string, CartLineEstimate>();

  for (const pm of plan.meals) {
    if (pm.fromLeftovers || pm.portions <= 0) continue;
    const recipe = recipesById.get(pm.recipeId);
    if (!recipe) continue;
    for (const ri of recipe.ingredients) {
      const ing = catalog.ingredients.get(ri.ingredientId);
      if (!ing) continue;
      const line =
        lines.get(ing.id) ??
        ({ ingredientId: ing.id, needed: 0, unit: ing.pack.unit, packs: 0, estCost: 0, usedBy: [] } satisfies CartLineEstimate);
      line.needed += ri.qty * pm.portions;
      if (!line.usedBy.includes(recipe.id)) line.usedBy.push(recipe.id);
      lines.set(ing.id, line);
    }
  }

  for (const line of lines.values()) Object.assign(line, packFor(line.needed, catalog.ingredients.get(line.ingredientId)!));

  return [...lines.values()].sort((a, b) => {
    const ca = catalog.ingredients.get(a.ingredientId)!.category;
    const cb = catalog.ingredients.get(b.ingredientId)!.category;
    return ca === cb ? a.ingredientId.localeCompare(b.ingredientId) : ca.localeCompare(cb);
  });
}

/** How a store sells `needed` (ingredient unit): weight-sold items to the next 100 g, the rest in whole packs. */
export function packFor(needed: number, ing: Ingredient): Pick<CartLineEstimate, "packs" | "weightToBuy" | "estCost"> {
  if (ing.soldByWeight && ing.pack.unit === "g") {
    const grams = Math.ceil(needed / WEIGHT_STEP_G) * WEIGHT_STEP_G;
    return { packs: grams / ing.pack.size, weightToBuy: grams, estCost: Math.round((grams / ing.pack.size) * estPrice(ing)) };
  }
  const packs = Math.max(1, Math.ceil(needed / ing.pack.size - 0.05));
  return { packs, estCost: Math.round(packs * estPrice(ing)) };
}

/** What `packFor` brings home, in the ingredient's unit. */
export function boughtAmount(line: Pick<CartLineEstimate, "packs" | "weightToBuy">, ing: Ingredient): number {
  return line.weightToBuy ?? line.packs * ing.pack.size;
}

export function cartTotal(lines: CartLineEstimate[]): number {
  return lines.reduce((s, l) => s + l.estCost, 0);
}

// ---------------------------------------------------------------------------
// Slots

interface Slot {
  day: number;
  meal: MealType;
  weekend: boolean;
  fromLeftovers: boolean;
  /** A dinner cooked twice so tomorrow's lunch is its leftovers. */
  feedsLeftovers?: boolean;
}

/** Position of a slot in the week, lunch before dinner. */
function slotOrder(s: Pick<Slot, "day" | "meal">): number {
  return s.day * 2 + (s.meal === "cena" ? 1 : 0);
}

function buildSlots(profile: Profile, startDate: Date): Slot[] {
  const meals: MealType[] = (["almuerzo", "cena"] as const).filter((m) => profile.meals.includes(m));
  const slots: Slot[] = [];
  for (let day = 0; day < profile.days; day++) {
    for (const meal of meals) {
      const fromLeftovers =
        profile.leftovers && meals.length === 2 && meal === "almuerzo" && day > 0;
      slots.push({ day, meal, weekend: isWeekend(startDate, day), fromLeftovers });
    }
  }
  for (const slot of slots) {
    slot.feedsLeftovers = slots.some((s) => s.fromLeftovers && s.day === slot.day + 1 && slot.meal === "cena");
  }
  return slots;
}

// ---------------------------------------------------------------------------
// Scoring

interface Context {
  profile: Profile;
  catalog: Catalog;
  chosen: { slot: Slot; recipe: Recipe }[];
  targetPerPortion: number;
  /** "Lo más barato posible": a typical dish's cost per portion, so cost ranks every pick (no budget target). */
  cheapRef?: number;
  rng: () => number;
  /** Penalty per recipe id for having been on a recent week. */
  recent?: Map<string, number>;
  /** Recipe ids to bring back ("Repetir esta semana"). */
  prefer?: Set<string>;
  /** What's at home, by ingredient, drawn down as dishes are chosen. */
  pantry?: Map<string, PantryStock>;
  /** How hard «Más verdura» and «Menos carne roja» pull. */
  pull: number;
}

/** One ingredient at home, as the planner sees it. */
export interface PantryInput {
  ingredientId: string;
  /** Amount in the ingredient's unit; missing = "enough" (no amount given). */
  qty?: number;
  /** Days from the plan's start until it goes off: usable on days 0 … daysLeft - 1. */
  daysLeft: number;
}

interface PantryStock {
  /** What's left after the dishes chosen so far (undefined: an unknown amount, "enough"). */
  left?: number;
  daysLeft: number;
  /** A dish already uses it (for entries without an amount). */
  used: boolean;
}

/**
 * What eating a dish again costs, by how many weeks ago it was: last week, two, three, four weeks ago.
 * Last week's outweighs every other soft rule except the time limit: a dish comes back two weeks running
 * only when the household has nothing else it can eat and has time to cook.
 */
export const RECENT_PENALTY = [10, 6, 4, 2];
/**
 * Going over the household's time limit. They set it, so it weighs more than having eaten the dish last week; with
 * nothing eaten lately to weigh it against (nor «Más verdura» or «Menos carne roja»), it gives way to the budget sooner.
 */
const OVER_TIME = 4;
const OVER_TIME_OR_REPEAT = 12;
/** A dish planned past the days its freshest ingredient keeps, and what each day more adds: worse than a repeat after two weeks. */
const PAST_SHELF = 8;
const PAST_SHELF_DAY = 1;
/** What breaking each of the week's variety rules costs, when picking a dish and when swapping one for the budget. */
const SAME_PROTEIN_NEXT = 3;
const SAME_MAIN = 2;
const REHEATS_BADLY = 1.5;
/** Pull of a dish the person asked to repeat: beats any soft rule, never a same-week repeat (-50). */
const PREFER_BONUS = 20;

/** Penalty per recipe id from the recent weeks (newest first); a dish takes its most recent week's. */
export function recentPenalties(recent: string[][]): Map<string, number> {
  const out = new Map<string, number>();
  recent.slice(0, RECENT_PENALTY.length).forEach((ids, i) => {
    for (const id of ids) if (!out.has(id)) out.set(id, RECENT_PENALTY[i]);
  });
  return out;
}

/** Pull of each pantry ingredient a dish uses, and the extra when it goes off within PANTRY_SOON_DAYS. */
const PANTRY_BONUS = 0.6;
const PANTRY_SOON_BONUS = 0.6;
const PANTRY_SOON_DAYS = 4;
/** Cap per dish: about what ingredient reuse or the rng can add, so the pantry nudges but never decides alone. */
export const PANTRY_BONUS_MAX = 1.5;

function pantryStock(items: PantryInput[]): Map<string, PantryStock> {
  return new Map(items.filter((p) => p.daysLeft > 0).map((p) => [p.ingredientId, { left: p.qty, daysLeft: p.daysLeft, used: false }]));
}

/**
 * Bonus for a dish that uses what's at home on a day it's still good: known
 * amounts (leftover packs) while some is left, and anything about to go off.
 * An entry without an amount ("tengo suficiente") only pulls when it's close
 * to going off, and only one dish: staples like arroz or cebolla would
 * otherwise nudge every dish the same.
 */
function pantryBonus(recipe: Recipe, slot: Pick<Slot, "day">, pantry: Map<string, PantryStock>): number {
  let bonus = 0;
  for (const ri of recipe.ingredients) {
    const p = pantry.get(ri.ingredientId);
    if (!p || slot.day >= p.daysLeft) continue;
    const soon = p.daysLeft - slot.day <= PANTRY_SOON_DAYS;
    if (p.left !== undefined) {
      if (p.left > 0) bonus += PANTRY_BONUS + (soon ? PANTRY_SOON_BONUS : 0);
    } else if (soon && !p.used) bonus += PANTRY_SOON_BONUS;
  }
  return Math.min(bonus, PANTRY_BONUS_MAX);
}

/** A dish was chosen: what it uses comes out of the pantry. */
function drawPantry(pantry: Map<string, PantryStock> | undefined, recipe: Recipe, portions: number) {
  if (!pantry) return;
  for (const ri of recipe.ingredients) {
    const p = pantry.get(ri.ingredientId);
    if (!p) continue;
    p.used = true;
    if (p.left !== undefined) p.left -= ri.qty * portions;
  }
}

const LEFTOVER_TAG = "rinde-sobras";
/** "Lo más barato posible": points lost per typical dish's cost; outweighs the soft rules, never the no-repeat rule. */
const CHEAP_WEIGHT = 4;

/** «Más verdura»: points lost by a dish with none, down to 0 at ENOUGH_VEG_G per portion. */
const LITTLE_VEG = 14;
const ENOUGH_VEG_G = 220;
/**
 * ...without turning a «de todo» household vegetarian: past this share of the week's dishes without meat or fish,
 * each one more loses these points. With «Menos carne roja» too, only chicken and fish count as meat there, and
 * beef and pork lose this part of the points.
 */
const MEATLESS_SHARE = 0.4;
const MEATLESS = 7;
const MEATLESS_RED = 0.6;
/** What going over the cost target weighs, and with «Más verdura»: the veg shouldn't come with the dearest dishes. */
const OVER_TARGET = 4;
const OVER_TARGET_VEG = 10;
/**
 * «Menos carne roja»: points lost by a red meat dish for each one already in the week. «Menos» isn't «nada»: the first
 * one loses none, and with «Más verdura» too it only answers for this share of what that takes off.
 */
const RED_MEAT_AGAIN = 8;
const FIRST_RED = 0.3;
/** «Lo más barato posible» is about price: there the two weigh this much. */
const CHEAPEST_PREFERENCES = 0.3;
/** How hard the two pull on a whole week: the first of these that gives a good one (`generatePlan`). */
const PULLS = [1, 0.7, 0.4];
/** ...and when a single dish is changed: softer, so last week's dishes and the ones there's no time for stay at the end. */
const ONE_DISH_PULL = 0.5;
/** A week with them that costs this much more than without gives way to a softer one. */
const DEARER = 1.12;

const hasPreferences = (p: Profile) => !!(p.moreVeg || p.lessRedMeat);

/** The profile without «Más verdura» nor «Menos carne roja». */
export function withoutPreferences(profile: Profile): Profile {
  const { moreVeg: _v, lessRedMeat: _r, ...rest } = profile;
  return rest;
}

/** How much a dish goes against «Más verdura» and «Menos carne roja», in score() points (0 with neither on). `others`: the week's other dishes. */
function againstPreferences(recipe: Recipe, others: Recipe[], profile: Profile, catalog: Catalog): number {
  let points = 0;
  const reds = others.filter(isRedMeat).length;
  const first = profile.lessRedMeat && isRedMeat(recipe) && !reds ? FIRST_RED : 1;
  if (profile.moreVeg) {
    points += first * LITTLE_VEG * (1 - Math.min(vegGrams(recipe, catalog.ingredients), ENOUGH_VEG_G) / ENOUGH_VEG_G);
    const meaty = (r: Recipe) => MEAT.has(r.protein) && !(profile.lessRedMeat && isRedMeat(r));
    if (profile.diet === "omnivoro" && !meaty(recipe)) {
      const cooked = profile.days * profile.meals.length - (profile.leftovers && profile.meals.length === 2 ? profile.days - 1 : 0);
      const over = others.filter((r) => !meaty(r)).length + 1 - cooked * MEATLESS_SHARE;
      if (over > 0) points += MEATLESS * Math.min(over, 2) * (isRedMeat(recipe) ? MEATLESS_RED * first : 1);
    }
  }
  if (profile.lessRedMeat && isRedMeat(recipe)) points += RED_MEAT_AGAIN * reds;
  return profile.cheapest ? points * CHEAPEST_PREFERENCES : points;
}

/** Median cost per portion of the pool: the yardstick of the cheapest mode. */
function medianCost(pool: Recipe[], catalog: Catalog): number {
  const costs = pool.map((r) => recipeCostPerPortion(r, catalog)).sort((a, b) => a - b);
  return costs.length ? costs[Math.floor(costs.length / 2)] || 1 : 1;
}

/** The closest chosen meals before and after a slot. */
function neighbours<T extends { slot: Pick<Slot, "day" | "meal"> }>(chosen: T[], slot: Pick<Slot, "day" | "meal">): T[] {
  const at = slotOrder(slot);
  let before: T | undefined;
  let after: T | undefined;
  for (const c of chosen) {
    const o = slotOrder(c.slot);
    if (o < at && (!before || o > slotOrder(before.slot))) before = c;
    if (o > at && (!after || o < slotOrder(after.slot))) after = c;
  }
  return [before, after].filter((c): c is T => !!c);
}

function score(recipe: Recipe, slot: Slot, ctx: Context): number {
  const { profile, catalog, chosen } = ctx;
  let s = ctx.rng() * 2; // variety between regenerations

  if (!recipe.mealTypes.includes(slot.meal)) s -= 2;

  // Time budget: soft past the limit so a small pool never leaves a slot empty.
  const limit = maxMinutes(profile, slot.weekend);
  if (recipe.timeMinutes > limit) s -= (ctx.recent?.size || hasPreferences(profile) ? OVER_TIME_OR_REPEAT : OVER_TIME) + (recipe.timeMinutes - limit) / 15;
  if (slot.weekend && (recipe.tags.includes("horno") || recipe.timeMinutes >= 60)) s += 0.8;
  if (!slot.weekend && recipe.tags.includes("rapido")) s += 0.6;

  // Variety: same dish never twice, same protein not back to back, not more than twice a week.
  // Grows with each repeat, so a pool smaller than the week rotates instead of piling on one dish.
  const repeats = chosen.filter((c) => c.recipe.id === recipe.id).length;
  if (repeats) s -= 50 * repeats;
  // Across weeks: soft, so a small pool (vegan has 6 dishes) still fills the week.
  s -= ctx.recent?.get(recipe.id) ?? 0;
  if (ctx.prefer?.has(recipe.id)) s += PREFER_BONUS;
  // Neighbours by position in the week, not by pick order: a swap mid-week has meals on both sides.
  if (recipe.protein !== "ninguna" && neighbours(chosen, slot).some((c) => c.recipe.protein === recipe.protein)) s -= SAME_PROTEIN_NEXT;
  const sameProtein = chosen.filter((c) => c.recipe.protein === recipe.protein).length;
  if (sameProtein >= 2) s -= 1.5 * (sameProtein - 1);
  const sameTag = (t: string) => chosen.filter((c) => c.recipe.tags.includes(t)).length;
  if (recipe.tags.includes("plato-unico") && sameTag("plato-unico") >= 3) s -= 1;

  // Ingredient reuse: a bunch of acelga or a kilo of papas spread over several meals.
  // Small households feel pack rounding the most, so reuse weighs more for them.
  const chosenIngredients = new Set(chosen.flatMap((c) => c.recipe.ingredients.map((i) => i.ingredientId)));
  const shared = recipe.ingredients.filter((i) => chosenIngredients.has(i.ingredientId)).length;
  s += Math.min(shared, 3) * (householdPortions(profile) <= 2 ? 0.5 : 0.3);
  // ...but two dishes built around the same main ingredient read as the same dinner.
  const main = recipe.ingredients[0]?.ingredientId;
  if (main && chosen.some((c) => c.recipe.ingredients[0]?.ingredientId === main)) s -= SAME_MAIN;

  // Protein spread: an omnivore week should look like one.
  if (recipe.protein !== "ninguna" && !chosen.some((c) => c.recipe.protein === recipe.protein)) s += 1;
  if (profile.diet === "omnivoro" && MEAT.has(recipe.protein)) s += 1.2;
  if (profile.diet === "pescetariano" && recipe.protein === "pescado") s += 1;

  // Perishables early in the week.
  s -= pastShelf(recipe, slot.day, catalog);

  // Tomorrow's lunch is this dinner reheated: stews and bakes travel, salads and steaks don't.
  if (slot.feedsLeftovers) {
    if (recipe.tags.includes(LEFTOVER_TAG)) s += 1.5;
    else if (recipe.tags.includes("liviano")) s -= REHEATS_BADLY;
  }

  // What's at home, most of all what's about to go off. Soft, like reuse.
  if (ctx.pantry) s += pantryBonus(recipe, slot, ctx.pantry);

  // What the household asked to see more or less of.
  if (hasPreferences(profile)) s -= ctx.pull * againstPreferences(recipe, chosen.map((c) => c.recipe), profile, catalog);

  // Kids.
  if (profile.kids > 0 && recipe.tags.includes("para-chicos")) s += 1.2;

  // Budget.
  const cost = recipeCostPerPortion(recipe, catalog);
  if (ctx.cheapRef) {
    // Cheapest week: the cheaper the dish the better, but well short of a same-week repeat (-50).
    s -= Math.min((cost / ctx.cheapRef) * CHEAP_WEIGHT, 20);
  } else if (ctx.targetPerPortion > 0) {
    const ratio = cost / ctx.targetPerPortion;
    // Over target hurts a lot; far under target hurts a little, so a roomy
    // budget buys nicer dishes instead of a week of polenta.
    if (ratio > 1) s -= (ratio - 1) * (profile.moreVeg ? OVER_TARGET_VEG : OVER_TARGET);
    else s -= Math.min(Math.log(1 / ratio), 1.5) * 0.6;
  }

  return s;
}

// ---------------------------------------------------------------------------
// Plan generation

export interface GenerateOptions {
  seed?: number;
  startDate?: Date;
  /** Recipe ids of the recent weeks, newest first: they are penalised (RECENT_PENALTY). */
  recent?: string[][];
  /**
   * Recipe ids to plan again, placed by the usual rules. Restrictions still
   * apply (ineligible ones are skipped, missing slots are filled as usual).
   * The budget pass is skipped: it would swap out the dishes the person asked for.
   */
  prefer?: string[];
  /** What's at home (Despensa): dishes that use it, especially what's about to go off, get a soft bonus. */
  pantry?: PantryInput[];
}

/** The options of one pass, filled in. */
type PassOptions = GenerateOptions & Required<Pick<GenerateOptions, "seed" | "startDate">> & {
  /** How hard «Más verdura» and «Menos carne roja» pull. Default: whole. */
  pull?: number;
};

function cookedPortions(profile: Profile, slot: Slot): number {
  if (slot.fromLeftovers) return 0;
  const base = householdPortions(profile);
  // Dinner that feeds tomorrow's lunch.
  return slot.feedsLeftovers ? base * 2 : base;
}

/** Days in a full week of the household (Profile.weekDays). */
export function fullWeekDays(profile: Pick<Profile, "days" | "weekDays">): number {
  return Math.max(profile.days, profile.weekDays ?? profile.days);
}

/** The budget for the week being planned: the weekly one, in proportion when this week has fewer days than a full one. */
export function planBudget(profile: Pick<Profile, "days" | "weekDays" | "budgetWeekly">): number {
  return Math.round((profile.budgetWeekly * profile.days) / fullWeekDays(profile));
}

export function eligibleRecipes(profile: Profile, catalog: Catalog): Recipe[] {
  return catalog.recipes.filter((r) => isEligible(r, profile));
}

/** Recipes that fit the household's time limit on a weekday. */
export function quickEnough(recipes: Recipe[], profile: Profile): Recipe[] {
  return recipes.filter((r) => r.timeMinutes <= maxMinutes(profile, false));
}

/** The saving that makes up for eating the same as last week: to get closer to the budget, and in «Lo más barato posible». */
const CHEAPER_ENOUGH = 0.05;
const CHEAPEST_ENOUGH = 0.1;

const planCost = (plan: Plan, catalog: Catalog) => cartTotal(estimateCart(plan, catalog));

/**
 * The week for a household. «Más verdura» and «Menos carne roja» are wishes: the week that follows them is only
 * taken when, against the one without them, it doesn't go over the budget, bring back more of last week's dishes,
 * take longer to cook nor leave more for after it goes off. If it does, they pull less, and in the end not at all.
 */
export function generatePlan(profile: Profile, catalog: Catalog, opts: GenerateOptions = {}): Plan {
  const o = { ...opts, seed: opts.seed ?? Math.floor(Math.random() * 2 ** 31), startDate: opts.startDate ?? new Date() };
  if (!hasPreferences(profile)) return planWeek(profile, catalog, o);
  const plain = planWeek(withoutPreferences(profile), catalog, o);
  // The dishes asked for again win over any wish.
  if (o.prefer?.length) return plain;

  const plainCost = planCost(plain, catalog);
  const cap = profile.cheapest ? plainCost : Math.max(planBudget(profile), plainCost);
  const last = new Set(o.recent?.[0]);
  const byId = new Map(catalog.recipes.map((r) => [r.id, r]));
  const count = (p: Plan, bad: (m: PlannedMeal) => boolean) => p.meals.filter((m) => !m.fromLeftovers && bad(m)).length;
  const again = (p: Plan) => count(p, (m) => last.has(m.recipeId));
  const goneOff = (p: Plan) => count(p, (m) => pastShelf(byId.get(m.recipeId)!, m.day, catalog) > 0);
  const dearer: Plan[] = [];
  for (const pull of PULLS) {
    const week = planWeek(profile, catalog, { ...o, pull });
    const cost = planCost(week, catalog);
    if (cost > cap || again(week) > again(plain) || goneOff(week) > goneOff(plain) || !keepsUp(week, plain, profile, catalog)) continue;
    if (cost <= plainCost * DEARER) return week;
    dearer.push(week);
  }
  return dearer.length ? cheapestOf(dearer, catalog) : plain;
}

/**
 * One pass (`buildWeek`) is usually it; when it brings back last week's dishes or goes over the budget, other ways
 * to build the same week are tried, in this order of what matters: the budget, then not eating the same as last week.
 */
function planWeek(profile: Profile, catalog: Catalog, o: PassOptions): Plan {
  const week = buildWeek(profile, catalog, o);
  if (o.prefer?.length) return week;
  const anyDish = () => buildWeek(profile, catalog, { ...o, recent: undefined });

  // "Lo más barato posible" is about price: the same dishes come back when that is cheaper by enough to notice.
  if (profile.cheapest) {
    const other = o.recent?.length ? anyDish() : week;
    return planCost(other, catalog) < planCost(week, catalog) * (1 - CHEAPEST_ENOUGH) ? other : week;
  }

  const budget = planBudget(profile);
  const last = new Set(o.recent?.[0]);
  if (week.meals.some((m) => last.has(m.recipeId))) {
    // Swapping dish by dish can miss a week that avoids them all: try one without them.
    const fresh = buildWeek(profile, catalog, o, last);
    if (planCost(fresh, catalog) <= budget && keepsUp(fresh, week, profile, catalog)) return fresh;
  }
  if (planCost(week, catalog) <= budget) return week;
  // Over the budget (most often one near the floor): any dish goes, then the week ranked by cost alone.
  const others: Plan[] = [];
  const cheapest = (recent?: string[][]) => () => planWeek({ ...profile, cheapest: true }, catalog, { ...o, recent });
  for (const build of o.recent?.length ? [anyDish, cheapest(o.recent), cheapest()] : [cheapest()]) {
    const other = build();
    if (planCost(other, catalog) <= budget) return other;
    others.push(other);
  }
  return cheapestOf([week, ...others], catalog);
}

/** The cheapest of some plans; the first one on a tie. */
function cheapestOf(plans: Plan[], catalog: Catalog): Plan {
  return plans.reduce((best, p) => (planCost(p, catalog) < planCost(best, catalog) ? p : best));
}

/** `plan` fills the week as well as `other`: as many meals, no more dishes twice nor over the household's time limit. */
function keepsUp(plan: Plan, other: Plan, profile: Profile, catalog: Catalog): boolean {
  const byId = new Map(catalog.recipes.map((r) => [r.id, r]));
  const flaws = (p: Plan) => {
    const cooked = p.meals.filter((m) => !m.fromLeftovers);
    const late = cooked.filter((m) => byId.get(m.recipeId)!.timeMinutes > maxMinutes(profile, isWeekend(dayDate(p.startDate), m.day)));
    return { twice: cooked.length - new Set(cooked.map((m) => m.recipeId)).size, late: late.length };
  };
  const [a, b] = [flaws(plan), flaws(other)];
  return plan.meals.length === other.meals.length && a.twice <= b.twice && a.late <= b.late;
}

/** One pass: the best dish for each slot in turn, then fitted to the budget. `without`: recipe ids left out. */
function buildWeek(
  profile: Profile,
  catalog: Catalog,
  opts: PassOptions,
  without?: Set<string>,
): Plan {
  const { seed, startDate: start, pull = 1 } = opts;
  const rng = mulberry32(seed);
  const pool = eligibleRecipes(profile, catalog).filter((r) => !without?.has(r.id));
  const slots = buildSlots(profile, start);

  const cookedSlots = slots.filter((s) => !s.fromLeftovers);
  const totalPortions = cookedSlots.reduce((sum, s) => sum + cookedPortions(profile, s), 0);
  // Packs never get used up exactly; leave ~15% headroom for rounding.
  // "Lo más barato posible" has no budget to aim at: cost itself is ranked (and fitBudget swaps to cheaper dishes while it can).
  const targetPerPortion = !profile.cheapest && totalPortions > 0 ? (planBudget(profile) * 0.85) / totalPortions : 0;

  const prefer = opts.prefer?.length ? new Set(opts.prefer) : undefined;
  const ctx: Context = {
    profile,
    catalog,
    chosen: [],
    targetPerPortion,
    cheapRef: profile.cheapest ? medianCost(pool, catalog) : undefined,
    rng,
    recent: opts.recent && recentPenalties(opts.recent),
    prefer,
    pantry: opts.pantry?.length ? pantryStock(opts.pantry) : undefined,
    pull,
  };
  const meals: PlannedMeal[] = [];

  for (const slot of slots) {
    if (slot.fromLeftovers) {
      const dinner = meals.find((m) => m.day === slot.day - 1 && m.meal === "cena");
      if (dinner) {
        meals.push({ day: slot.day, meal: slot.meal, recipeId: dinner.recipeId, portions: 0, fromLeftovers: true });
        continue;
      }
    }
    const best = pickBest(pool, slot, ctx);
    if (!best) continue;
    ctx.chosen.push({ slot, recipe: best });
    drawPantry(ctx.pantry, best, cookedPortions(profile, slot));
    meals.push({ day: slot.day, meal: slot.meal, recipeId: best.id, portions: cookedPortions(profile, slot) });
  }

  const plan: Plan = {
    id: `plan-${seed.toString(36)}`,
    createdAt: new Date().toISOString(),
    startDate: isoDay(start),
    seed,
    meals,
  };

  if (prefer) return plan;
  return fitBudget(plan, profile, catalog, pool, start, { recent: ctx.recent, pull });
}

function pickBest(pool: Recipe[], slot: Slot, ctx: Context): Recipe | undefined {
  let best: Recipe | undefined;
  let bestScore = -Infinity;
  for (const r of pool) {
    const sc = score(r, slot, ctx);
    if (sc > bestScore) {
      bestScore = sc;
      best = r;
    }
  }
  return best;
}

/** Live shelf prices land above our estimates more often than below: the week aims at this share of the budget. */
const BUDGET_AIM = 0.9;
/** Inside the budget by this much, no swap brings back a dish from last week just to reach BUDGET_AIM. */
const BUDGET_NO_REPEATS = 0.95;

interface FitOptions {
  /** Slots that stay as they are. */
  fixed?: Set<string>;
  /** Penalty per recipe id for having been on a recent week. */
  recent?: Map<string, number>;
  /** How hard «Más verdura» and «Menos carne roja» pull. */
  pull: number;
}

/**
 * Swap the most expensive cooked meals for cheaper ones until the cart fits the budget. What was eaten in the
 * recent weeks counts here too: otherwise every week that needs trimming ends up with the same cheapest dish.
 * And so do «Más verdura» and «Menos carne roja»: trimming would undo them.
 */
function fitBudget(plan: Plan, profile: Profile, catalog: Catalog, pool: Recipe[], start: Date, { fixed, recent, pull }: FitOptions): Plan {
  const byId = new Map(catalog.recipes.map((r) => [r.id, r]));
  const slots = buildSlots(profile, start);
  const against = (r: Recipe, others: { recipe: Recipe }[]) => (hasPreferences(profile) ? pull * againstPreferences(r, others.map((o) => o.recipe), profile, catalog) : 0);
  let current = plan;
  for (let iter = 0, max = profile.cheapest ? 30 : 12; iter < max; iter++) {
    // "Lo más barato posible" has no cap: keep swapping to cheaper dishes while one fits the week.
    const total = cartTotal(estimateCart(current, catalog));
    if (!profile.cheapest && total <= planBudget(profile) * BUDGET_AIM) break;
    // "Lo más barato posible" is about price: there, what was eaten lately only settles ties between the other rules.
    const eaten = (id: string) => (recent?.get(id) ?? 0) * (profile.cheapest ? 0.1 : 1);
    const noRepeats = !profile.cheapest && total <= planBudget(profile) * BUDGET_NO_REPEATS;

    const used = new Set(current.meals.map((m) => m.recipeId));
    const cooked = current.meals
      .filter((m) => !m.fromLeftovers && !fixed?.has(slotKey(m)))
      .map((m) => ({ m, cost: recipeCostPerPortion(byId.get(m.recipeId)!, catalog) * m.portions }))
      .sort((a, b) => b.cost - a.cost);

    let swapped = false;
    for (const { m } of cooked) {
      const currentCost = recipeCostPerPortion(byId.get(m.recipeId)!, catalog);
      const others = current.meals
        .filter((o) => !o.fromLeftovers && !(o.day === m.day && o.meal === m.meal))
        .map((o) => ({ slot: o, recipe: byId.get(o.recipeId)! }));
      const feedsLeftovers = slots.some((s) => s.day === m.day && s.meal === m.meal && s.feedsLeftovers);
      // Cheapest first, but a cheaper dish that breaks the week's variety, reheats badly or was eaten lately only as a last resort.
      const cheaper = pool
        .filter((r) => !used.has(r.id) && r.mealTypes.includes(m.meal))
        .filter((r) => r.timeMinutes <= maxMinutes(profile, isWeekend(start, m.day)))
        .filter((r) => !noRepeats || eaten(r.id) < RECENT_PENALTY[0])
        .map((r) => ({ r, c: recipeCostPerPortion(r, catalog), misfit: budgetMisfit(r, m, others, feedsLeftovers) + pastShelf(r, m.day, catalog) + eaten(r.id) + against(r, others) }))
        .filter((x) => x.c < currentCost * 0.8)
        .sort((a, b) => a.misfit - b.misfit || a.c - b.c)[0];
      if (!cheaper) continue;
      current = replaceMeal(current, m.day, m.meal, cheaper.r.id);
      swapped = true;
      break;
    }
    if (!swapped) break;
  }
  return current;
}

/** What a budget swap would cost in the week's variety rules, in score() points (0 = fits). */
function budgetMisfit(
  recipe: Recipe,
  slot: Pick<Slot, "day" | "meal">,
  others: { slot: Pick<Slot, "day" | "meal">; recipe: Recipe }[],
  feedsLeftovers: boolean,
): number {
  let misfit = 0;
  if (recipe.protein !== "ninguna" && neighbours(others, slot).some((c) => c.recipe.protein === recipe.protein)) misfit += SAME_PROTEIN_NEXT;
  const main = recipe.ingredients[0]?.ingredientId;
  if (main && others.some((c) => c.recipe.ingredients[0]?.ingredientId === main)) misfit += SAME_MAIN;
  if (feedsLeftovers && !recipe.tags.includes(LEFTOVER_TAG) && recipe.tags.includes("liviano")) misfit += REHEATS_BADLY;
  return misfit;
}

/** Replace the recipe of a slot, keeping a leftovers lunch tied to its dinner. `picked`: chosen by hand. */
export function replaceMeal(plan: Plan, day: number, meal: MealType, recipeId: string, picked = false): Plan {
  const meals = plan.meals.map((m) => {
    if (m.day === day && m.meal === meal) {
      const { picked: _, ...rest } = m;
      return picked ? { ...rest, recipeId, picked: true } : { ...rest, recipeId };
    }
    if (meal === "cena" && m.fromLeftovers && m.day === day + 1) return { ...m, recipeId };
    return m;
  });
  return { ...plan, meals };
}

/** Ranked alternatives for one slot, excluding what is already on the plan. */
export function swapCandidates(
  plan: Plan,
  day: number,
  meal: MealType,
  profile: Profile,
  catalog: Catalog,
  limit = 6,
  recent?: string[][],
): Recipe[] {
  const start = dayDate(plan.startDate);
  const slots = buildSlots(profile, start);
  const slot = slots.find((s) => s.day === day && s.meal === meal) ?? {
    day,
    meal,
    weekend: isWeekend(start, day),
    fromLeftovers: false,
  };
  const byId = new Map(catalog.recipes.map((r) => [r.id, r]));
  const others = plan.meals.filter((m) => !(m.day === day && m.meal === meal) && !m.fromLeftovers);
  const totalPortions = plan.meals.reduce((s, m) => s + m.portions, 0) || householdPortions(profile);
  const ctx: Context = {
    profile,
    catalog,
    chosen: others
      .map((m) => ({ slot: { ...slot, day: m.day, meal: m.meal }, recipe: byId.get(m.recipeId)! }))
      .filter((c) => c.recipe),
    targetPerPortion: profile.cheapest ? 0 : (planBudget(profile) * 0.85) / totalPortions,
    cheapRef: profile.cheapest ? medianCost(eligibleRecipes(profile, catalog), catalog) : undefined,
    rng: mulberry32(plan.seed + day * 7 + (meal === "cena" ? 1 : 0)),
    recent: recent && recentPenalties(recent),
    pull: ONE_DISH_PULL,
  };
  const currentId = plan.meals.find((m) => m.day === day && m.meal === meal)?.recipeId;
  return eligibleRecipes(profile, catalog)
    .filter((r) => r.id !== currentId)
    .map((r) => ({ r, s: score(r, slot, ctx) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map((x) => x.r);
}

/**
 * The week without a dish taken out, in the slots `open` lets change. In its place, the best dish that isn't in the
 * week, is in time and keeps the week inside the budget (or no dearer than it was); if none is, the best one in
 * time, then the best one. A dish already in the week only when the household has no other.
 */
export function dropRecipe(plan: Plan, recipeId: string, profile: Profile, catalog: Catalog, open: (m: PlannedMeal) => boolean, recent?: string[][]): Plan {
  let next = plan;
  for (const { day, meal } of plan.meals.filter((m) => m.recipeId === recipeId && !m.fromLeftovers && open(m))) {
    const week = next;
    const inWeek = new Set(week.meals.map((m) => m.recipeId));
    const all = swapCandidates(week, day, meal, profile, catalog, catalog.recipes.length, recent);
    const others = all.filter((r) => !inWeek.has(r.id));
    const inTime = others.filter((r) => r.timeMinutes <= maxMinutes(profile, isWeekend(dayDate(week.startDate), day)));
    const cap = Math.max(planBudget(profile), planCost(week, catalog));
    const best = inTime.find((r) => planCost(replaceMeal(week, day, meal, r.id), catalog) <= cap) ?? inTime[0] ?? others[0] ?? all[0];
    if (best) next = replaceMeal(week, day, meal, best.id);
  }
  return next;
}

export interface ReplanOptions {
  /** A new seed plans the free days again with other dishes ("Rearmar toda la semana"). Default: the plan's own. */
  seed?: number;
  /** Keep the dishes picked by hand on the days still ahead. Default: true. */
  keepPicked?: boolean;
  pantry?: PantryInput[];
}

/**
 * The week planned again under new answers, from the same seed and start date. Days already past
 * keep what was planned and dishes picked by hand stay while the household can still eat them
 * (time is a preference, a pick overrides it); the rest is planned again and fitted to the budget.
 */
export function replan(plan: Plan, after: Profile, catalog: Catalog, todayIdx: number, recent?: string[][], { seed = plan.seed, keepPicked = true, pantry }: ReplanOptions = {}): Plan {
  const start = dayDate(plan.startDate);
  let next = generatePlan(after, catalog, { seed, startDate: start, recent, pantry });
  const byId = new Map(catalog.recipes.map((r) => [r.id, r]));
  const fixed = new Set<string>();

  for (const old of plan.meals) {
    if (old.fromLeftovers) continue;
    const past = old.day < todayIdx;
    if (!past && !(keepPicked && old.picked)) continue;
    const slot = next.meals.find((m) => m.day === old.day && m.meal === old.meal);
    const recipe = byId.get(old.recipeId);
    // A dish taken out after eating it was still eaten: its day keeps it.
    if (!slot || slot.fromLeftovers || !recipe || !isEligible(recipe, past ? { ...after, removedRecipes: undefined } : after)) continue;
    fixed.add(slotKey(old));
    next = replaceMeal(next, old.day, old.meal, old.recipeId, old.picked);
  }
  if (!fixed.size) return next;

  // A kept dish the new week also planned elsewhere: that other day gets something else.
  const cookedWith = (id: string) => next.meals.filter((m) => !m.fromLeftovers && m.recipeId === id).length;
  for (const m of next.meals) {
    if (m.fromLeftovers || fixed.has(slotKey(m)) || cookedWith(m.recipeId) < 2) continue;
    const alt = swapCandidates(next, m.day, m.meal, after, catalog, 1, recent)[0];
    if (alt) next = replaceMeal(next, m.day, m.meal, alt.id);
  }
  // What was kept may cost more than the new budget allows: the free days make up for it.
  const fitted = fitBudget(next, after, catalog, eligibleRecipes(after, catalog), start, { fixed, recent: recent && recentPenalties(recent), pull: ONE_DISH_PULL });
  const over = (p: Plan) => !after.cheapest && planCost(p, catalog) > planBudget(after);
  // Over it for «Más verdura» or «Menos carne roja»: the budget comes first.
  if (hasPreferences(after) && over(fitted)) {
    return cheapestOf([fitted, replan(plan, withoutPreferences(after), catalog, todayIdx, recent, { seed, keepPicked, pantry })], catalog);
  }
  // Still over it: the budget comes before what was eaten lately, so those dishes are back in play.
  // Only if that gets the week inside it, or closer by enough to be worth eating the same again.
  if (recent?.length && over(fitted)) {
    const anyDish = replan(plan, after, catalog, todayIdx, undefined, { seed, keepPicked, pantry });
    if (planCost(anyDish, catalog) <= Math.max(planBudget(after), planCost(fitted, catalog) * (1 - CHEAPER_ENOUGH))) return anyDish;
  }
  return fitted;
}

function slotKey(m: Pick<PlannedMeal, "day" | "meal">): string {
  return `${m.day}:${m.meal}`;
}
