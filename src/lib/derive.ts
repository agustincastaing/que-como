// UI-side helpers derived from the profile, the plan and the catalog.
// Pure functions: no React, no storage.

import { addDays, dayDate, daysBetween, isoDay, MONTH_SHORT, todayIso, WEEKDAY_NAMES, WEEKDAY_SHORT } from "./calendar";
import type { ResolvedLine } from "./cart";
import { catalog, ingredientsById, recipesById } from "./catalog";
import { estimatesVersion, estPrice } from "./estimates";
import { formatArs, formatNumber } from "./format";
import { splitByPantry, type Pantry, type PantrySplit } from "./pantry";
import { cartTotal, estimateCart, generatePlan, householdPortions, recipeCostPerPortion, withoutPreferences } from "./planner";
import type { Allergen, CartLineEstimate, Diet, IngredientCategory, MealType, Plan, PlannedMeal, Profile, Protein, Recipe } from "./types";
import { isRedMeat, PLENTY_OF_VEG_G, vegGrams } from "./veg";

export const MEAL_LABEL: Record<MealType, string> = { almuerzo: "Almuerzo", cena: "Cena" };
const MEAL_PLURAL: Record<MealType, [string, string]> = { almuerzo: ["almuerzo", "almuerzos"], cena: ["cena", "cenas"] };

export const ALLERGEN_LABEL: Record<Allergen, string> = {
  gluten: "Sin TACC",
  lacteos: "Sin lactosa",
  huevo: "Sin huevo",
  mani: "Sin maní",
  frutos_secos: "Sin frutos secos",
  pescado: "Sin pescado",
  mariscos: "Sin mariscos",
  soja: "Sin soja",
  sesamo: "Sin sésamo",
};

/** What a recipe contains, said plainly ("Tiene maní"). */
export const ALLERGEN_CONTAINS: Record<Allergen, string> = {
  gluten: "Tiene TACC",
  lacteos: "Tiene lácteos",
  huevo: "Tiene huevo",
  mani: "Tiene maní",
  frutos_secos: "Tiene frutos secos",
  pescado: "Tiene pescado",
  mariscos: "Tiene mariscos",
  soja: "Tiene soja",
  sesamo: "Tiene sésamo",
};

export const DIET_LABEL: Record<Diet, string> = {
  omnivoro: "De todo",
  vegetariano: "Vegetariano",
  vegano: "Vegano",
  pescetariano: "Pescetariano",
};

export const PROTEIN_LABEL: Record<Protein, string> = {
  vacuna: "Carne vacuna",
  pollo: "Pollo",
  cerdo: "Cerdo",
  pescado: "Pescado",
  mariscos: "Mariscos",
  huevo: "Huevo",
  legumbres: "Legumbres",
  lacteos: "Lácteos",
  tofu: "Tofu",
  ninguna: "Sin proteína",
};

export const TIME_LABEL: Record<Profile["time"], string> = {
  rapido: "Hasta 30 min",
  normal: "Hasta 1 hora",
  "sin-apuro": "Sin apuro",
};

/** Aisles in the order you walk a supermarket. */
export const AISLES: { id: IngredientCategory; label: string }[] = [
  { id: "verduleria", label: "Verdulería" },
  { id: "carniceria", label: "Carnicería" },
  { id: "pescaderia", label: "Pescadería" },
  { id: "fiambreria", label: "Fiambrería y frescos" },
  { id: "lacteos", label: "Lácteos y huevos" },
  { id: "almacen", label: "Almacén" },
  { id: "panaderia", label: "Panadería" },
  { id: "congelados", label: "Congelados" },
];


export function plural(n: number, one: string, many: string) {
  return `${formatNumber(n)} ${n === 1 ? one : many}`;
}

function people(profile: Pick<Profile, "adults" | "kids">) {
  return profile.adults + profile.kids;
}

/** "5 cenas", "7 almuerzos y 7 cenas". */
export function mealsPhrase(profile: Pick<Profile, "meals" | "days">) {
  const ms = (["almuerzo", "cena"] as const).filter((m) => profile.meals.includes(m));
  if (ms.length === 2) return `${profile.days * 2} comidas`;
  const [one, many] = MEAL_PLURAL[ms[0] ?? "cena"];
  return plural(profile.days, one, many);
}

/** "5 cenas para 3" */
export function planPhrase(profile: Profile) {
  const n = people(profile);
  return `${mealsPhrase(profile)} para ${n === 1 ? "vos" : n}`;
}

export function restrictionPhrase(profile: Pick<Profile, "avoidAllergens">) {
  // Non-breaking: «sin TACC» never splits across two lines.
  return profile.avoidAllergens.map((a) => ALLERGEN_LABEL[a].replace(/^Sin /, "sin ").replace(/ /g, "\u00a0"));
}

/** "De todo · más verdura · menos carne roja" */
export function dietPhrase(p: Pick<Profile, "diet" | "moreVeg" | "lessRedMeat">) {
  return [DIET_LABEL[p.diet], ...(p.moreVeg ? ["más verdura"] : []), ...(p.lessRedMeat ? ["menos carne roja"] : [])].join(" · ");
}

/** What the week has of what the household asked for: "4 con bastante verdura", "1 con carne roja". Nothing for what it didn't ask. */
export function preferencePhrases(plan: Pick<Plan, "meals">, p: Pick<Profile, "moreVeg" | "lessRedMeat">): string[] {
  const recipes = plan.meals.flatMap((m) => recipesById.get(m.recipeId) ?? []);
  const veg = recipes.filter((r) => vegGrams(r, ingredientsById) >= PLENTY_OF_VEG_G).length;
  const red = recipes.filter(isRedMeat).length;
  return [...(p.moreVeg ? [`${veg || "ninguna comida"} con bastante verdura`] : []), ...(p.lessRedMeat ? [red ? `${red} con carne roja` : "ningún plato de carne roja"] : [])];
}

/** Grams of veg per portion to say of a dish, to the nearest 10, when the household asked for more and it has plenty; null when there's nothing to say. */
export function vegToSay(recipe: Recipe, p: Pick<Profile, "moreVeg"> | null | undefined): number | null {
  const g = p?.moreVeg ? vegGrams(recipe, ingredientsById) : 0;
  return g >= PLENTY_OF_VEG_G ? Math.round(g / 10) * 10 : null;
}

export function householdPhrase(profile: Pick<Profile, "adults" | "kids">) {
  const a = plural(profile.adults, "adulto", "adultos");
  if (!profile.kids) return a;
  return `${a} y ${plural(profile.kids, "chico", "chicos")}`;
}

/** The onboarding step that edits one answer ("presupuesto", "super"…). */
export const editStepHref = (paso: string) => `/empezar?paso=${paso}&editar=1`;

export interface SummaryRow {
  label: string;
  value: string;
  href: string;
}

/** The week's answers as rows (Vos › Tu semana, "Ajustar el plan"), each editing its onboarding step. */
export function weekSummary(p: Profile, storeName: string): Record<"comidas" | "dias" | "presupuesto" | "super", SummaryRow> {
  return {
    comidas: { label: "Comidas", value: p.meals.map((m, i) => (i ? MEAL_LABEL[m].toLowerCase() : MEAL_LABEL[m])).join(" y ") + (p.leftovers ? " · con sobras" : ""), href: editStepHref("comidas") },
    dias: { label: "Días", value: plural(p.days, "día", "días"), href: editStepHref("dias") },
    presupuesto: { label: "Presupuesto", value: p.cheapest ? "Lo más barato" : p.noCap ? "Sin tope" : formatArs(p.budgetWeekly), href: editStepHref("presupuesto") },
    super: { label: "Súper", value: `${storeName}${p.postalCode ? ` · CP ${p.postalCode}` : ""}`, href: editStepHref("super") },
  };
}

/** Portions eaten (what "por porción" divides by). */
export function totalEatenPortions(profile: Profile) {
  return householdPortions(profile) * profile.days * profile.meals.length;
}

function roundBudget(n: number, up = false) {
  const step = n < 100_000 ? 1000 : 5000;
  return (up ? Math.ceil(n / step) : Math.round(n / step)) * step;
}

// Three budget-fitted plans per call (~45 ms without JIT): the onboarding asks for the same
// household on several screens and twice on the last tap, so answers are kept per household and day.
const cheapestCache = new Map<string, number>();
const CHEAPEST_MAX = 16;

/** Room over the dearest try, so the slider's minimum doesn't hang on which dishes three tries happen to find. */
const CHEAPEST_ROOM = 1.03;

/**
 * What a week costs at least for these answers: the dearest of three tries at the cheapest one, and a bit more. The
 * week they get is a single try, and a minimum only one in three reaches would leave whoever picks it over their
 * budget. «Más verdura» and «Menos carne roja» don't move it: they're wishes, not limits.
 */
export function cheapestPlanCost(profile: Profile): number {
  // What the plans depend on: the household's answers, today (weekend slots start from it) and our price estimates. Not the store or budget.
  const p = profile;
  const key = JSON.stringify([p.adults, p.kids, p.diet, p.avoidAllergens, p.dislikedProteins, p.dislikedIngredients, p.removedRecipes, p.time, p.meals, p.days, p.leftovers, todayIso(), estimatesVersion()]);
  const hit = cheapestCache.get(key);
  if (hit !== undefined) return hit;
  let cost = 0;
  for (const seed of [11, 23, 37]) {
    const plan = generatePlan({ ...withoutPreferences(profile), cheapest: true }, catalog, { seed });
    cost = Math.max(cost, cartTotal(estimateCart(plan, catalog)));
  }
  cost = Math.round(cost * CHEAPEST_ROOM);
  cheapestCache.set(key, cost);
  if (cheapestCache.size > CHEAPEST_MAX) cheapestCache.delete(cheapestCache.keys().next().value!);
  return cost;
}

export interface BudgetScale {
  min: number;
  max: number;
  step: number;
  ajustado: number;
  normal: number;
  holgado: number;
}

/** Slider range and presets scaled by household × meals. */
export function budgetScale(profile: Profile, cheapest: number): BudgetScale {
  const portions = totalEatenPortions(profile);
  const min = roundBudget(cheapest, true);
  const ajustado = Math.max(roundBudget(portions * 3500), roundBudget(min * 1.12, true));
  const normal = Math.max(roundBudget(portions * 5500), roundBudget(ajustado * 1.35, true));
  const holgado = Math.max(roundBudget(portions * 8500), roundBudget(normal * 1.4, true));
  const max = roundBudget(holgado * 1.5, true);
  const step = max - min > 120_000 ? 5000 : 1000;
  // Everything on the slider's grid, so round numbers ($ 250.000) and the presets are reachable.
  const snap = (n: number, up = false) => (up ? Math.ceil(n / step) : Math.round(n / step)) * step;
  return { min: snap(min, true), max: snap(max, true), step, ajustado: snap(ajustado), normal: snap(normal), holgado: snap(holgado) };
}

type PlanLike = Pick<Plan, "meals"> & Partial<Pick<Plan, "startDate">>;

/** The day the pantry is checked against: today, or the plan's first day when it starts later. */
export function pantryDay(plan: PlanLike, now = new Date()): string {
  const today = isoDay(now);
  return plan.startDate && plan.startDate > today ? plan.startDate : today;
}

/** What to buy for a plan: its needs minus what's at home (lines the pantry covers whole are left out). */
export function estimateFor(plan: PlanLike, pantry: Pantry = {}): CartLineEstimate[] {
  return splitByPantry(estimateCart(plan, catalog), pantry, pantryDay(plan)).toBuy;
}

/** The plan's lines split into what to buy and what the pantry covers whole. */
export function pantrySplit(plan: PlanLike, pantry: Pantry = {}): PantrySplit {
  return splitByPantry(estimateCart(plan, catalog), pantry, pantryDay(plan));
}

export function costPerPortion(recipe: Recipe) {
  return recipeCostPerPortion(recipe, catalog);
}

/** What one unit (g, ml or u) of an ingredient costs at a store: its matched products over what they cover. */
export function unitPriceOf(line: Pick<ResolvedLine, "status" | "cost" | "covers"> | undefined): number | undefined {
  return line?.status === "ok" && line.cost !== undefined && line.covers ? line.cost / line.covers : undefined;
}

/**
 * A dish per portion at the store in use: each ingredient at what that store charges per unit,
 * our estimate where it has no price yet. Switching stores changes it, like the week's total.
 */
export function storeCostPerPortion(recipe: Recipe, unitPrice: (ingredientId: string) => number | undefined): number {
  let total = 0;
  for (const ri of recipe.ingredients) {
    const ing = ingredientsById.get(ri.ingredientId);
    if (!ing) continue;
    total += ri.qty * (unitPrice(ri.ingredientId) ?? estPrice(ing) / ing.pack.size);
  }
  return total;
}

function ingredientName(id: string) {
  return ingredientsById.get(id)?.name ?? id;
}

/** "Queso rallado (tipo parmesano / reggianito)" → "Queso rallado". */
export function shortIngredientName(id: string) {
  return ingredientName(id).replace(/\s*\([^)]*\)/g, "").trim();
}

// ---------------------------------------------------------------------------
// Dates

export function planDate(plan: Pick<Plan, "startDate">, day: number) {
  return dayDate(addDays(plan.startDate, day));
}

export function weekdayName(d: Date) {
  return WEEKDAY_NAMES[d.getDay()];
}
export function weekdayShort(d: Date) {
  return WEEKDAY_SHORT[d.getDay()];
}

/** "29 oct al 2 nov" or "2 al 6 de nov". */
export function rangeLabel(plan: Plan, days: number) {
  const a = planDate(plan, 0);
  const b = planDate(plan, Math.max(0, days - 1));
  if (days <= 1) return `${a.getDate()} de ${MONTH_SHORT[a.getMonth()]}`;
  if (a.getMonth() === b.getMonth()) return `${a.getDate()} al ${b.getDate()} de ${MONTH_SHORT[b.getMonth()]}`;
  return `${a.getDate()} ${MONTH_SHORT[a.getMonth()]} al ${b.getDate()} ${MONTH_SHORT[b.getMonth()]}`;
}

/** Day index of today inside the plan (can be negative or past the end). */
export function todayIndex(plan: Pick<Plan, "startDate">, now = new Date()) {
  return daysBetween(plan.startDate, isoDay(now));
}

/** The hour from which today's lunch counts as eaten, and today's dinner. */
const LUNCH_OVER = 15;
const DINNER_OVER = 22;

/** A meal already eaten, as far as the clock can tell. */
export function isEaten(plan: Pick<Plan, "startDate">, m: Pick<PlannedMeal, "day" | "meal">, now = new Date()): boolean {
  const idx = todayIndex(plan, now);
  return m.day < idx || (m.day === idx && now.getHours() >= (m.meal === "almuerzo" ? LUNCH_OVER : DINNER_OVER));
}

/** The meal to feature: today's next meal, or the first upcoming one. */
export function featuredMeal(plan: Plan, now = new Date()): PlannedMeal | undefined {
  const idx = todayIndex(plan, now);
  const lunchOver = now.getHours() >= LUNCH_OVER;
  return plan.meals.find((m) => m.day > idx || (m.day === idx && !(m.meal === "almuerzo" && lunchOver)));
}

/**
 * The slot a recipe was opened for (`/receta/<id>?dia=&comida=`), if the plan still has that dish there.
 * Without a slot (a past week's row, a reminder from the week before) it's no slot of this plan:
 * the same dish elsewhere in the week would show another day's label.
 */
export function plannedMealFor(plan: Pick<Plan, "meals"> | null | undefined, recipeId: string, day: string | null, meal: string | null): PlannedMeal | undefined {
  if (day === null || meal === null) return undefined;
  return plan?.meals.find((m) => String(m.day) === day && m.meal === meal && m.recipeId === recipeId);
}

/** Plan start date for a new plan: today, as a local date. */
export function startOfToday() {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  return d;
}

export function slotKey(m: Pick<PlannedMeal, "day" | "meal">) {
  return `${m.day}-${m.meal}`;
}
