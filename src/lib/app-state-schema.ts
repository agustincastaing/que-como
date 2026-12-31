// What the saved app state looks like on disk, and how an old or damaged copy
// becomes a state the screens can trust. Pure: no storage, no React.
//
// OTAs ship continuously, so a phone can hold state written by any older
// bundle (or, after a rollback, a newer one). Every read goes through
// `decodeStoredState`: parse → migrate (ordered chain, v1 → current) →
// sanitize (unknown ids out, bad types to defaults). A profile that can't be
// trusted is dropped, never patched with a guess: the person answers again
// with what we could keep pre-filled ("Restrictions are sacred").
//
// Rollbacks: a bundle reading a version newer than its own takes the "future"
// path (reads the fields it knows, keeps the stored copy). Its next write
// drops what it doesn't know, so new fields must be optional to the app: v3's
// `history` is lost after a rollback to a v2 bundle, the plan and profile are
// not. Bundles before versioning read the legacy mirror (bare AppState) and
// ignore unknown fields too.
//
// v4 replaced `tweaks.haveAtHome` (ids) with `tweaks.pantry` (amount and date
// per id). Every write still carries a `haveAtHome` derived from the pantry
// (`storedForm`), so an older bundle keeps dropping the lines the pantry
// covers. After a rollback and back, the pantry is rebuilt from that list
// (`MIGRATIONS[3]`): ticks made meanwhile count, partial amounts the older
// bundle couldn't see survive only if its write kept them (the legacy mirror).
//
// v5 added `wallet` ("¿Con qué pagás?") and `capUsage` (promo caps used this
// month). Both are optional to the app (null and [] read as "not asked yet"),
// so an older bundle keeps working and simply drops them on its next write.
// To survive that, every write also keeps a copy in its own key
// (`que-como:wallet`, app-state.ts), which older bundles never touch: after a
// rollback and back, the wallet comes from there.
//
// `tweaks.notBought` (ingredients of the shopped week that never reached the
// cart) is optional without a version bump: absent reads as none, and an older
// bundle that drops it only credits those leftovers as before.
// `profile.removedRecipes` (dishes taken out by hand) is optional the same way: an older bundle proposes them again.
// So are `profile.moreVeg` and `profile.lessRedMeat`: an older bundle plans without them.

import { ALLERGEN_LABEL, DIET_LABEL, MEAL_LABEL, PROTEIN_LABEL, TIME_LABEL } from "./derive";
import { catalog, ingredientsById, recipesById } from "./catalog";
import { eligibleRecipes, householdPortions, swapCandidates } from "./planner";
import { isStoreId } from "./stores";
import type { AppState, CartTweaks } from "./app-state";
import { todayIso } from "./calendar";
import { sanitizeExtras } from "./extras";
import { isDateString, isIsoDay, isRecord } from "./guards";
import { legacyHaveAtHome, type Pantry, type PantryItem } from "./pantry";
import { sanitizeCapUsage, sanitizeWallet } from "./promos/wallet";
import type { Picked } from "./shopping-list";
import type { Allergen, Diet, MealType, Plan, PlannedMeal, Profile, Protein, StoreId, TimePreference } from "./types";

/** Version written by this bundle. Bump it together with a new entry in MIGRATIONS. */
export const STATE_VERSION = 5;

/** Past weeks kept in `history` (newest first). */
export const HISTORY_MAX = 8;

/**
 * MIGRATIONS[n] turns version-n data into version n+1. They run in order and
 * may assume nothing about their input: sanitize() runs after the last one.
 */
const MIGRATIONS: Record<number, (data: unknown) => unknown> = {
  // v1 → v2: same AppState shape; v2 only adds the { v, data } envelope.
  1: (data) => data,
  // v2 → v3: adds `history` (past weeks). Legacy mirrors written by v3 already carry it.
  2: (data) => (isRecord(data) && !("history" in data) ? { ...data, history: [] } : data),
  // v3 → v4: `haveAtHome` becomes the pantry, each id "enough" from today. A
  // legacy mirror written by v4 may already carry the pantry: an older bundle
  // only saw (and could only tick or untick) the ids in `haveAtHome`, so those
  // follow the list and the partial amounts it couldn't see stay.
  3: (data) => {
    if (!isRecord(data) || !isRecord(data.tweaks)) return data;
    const { haveAtHome, pantry: carried, ...tweaks } = data.tweaks;
    const ids = Array.isArray(haveAtHome) ? haveAtHome.filter((x): x is string => typeof x === "string") : [];
    const before = sanitizePantry(carried);
    const shown = new Set(legacyHaveAtHome(before, sanitizePlan(data.plan, null).plan));
    const pantry: Record<string, unknown> = {};
    for (const [id, item] of Object.entries(before)) if (ids.includes(id) || !shown.has(id)) pantry[id] = item;
    const today = todayIso();
    for (const id of ids) pantry[id] ??= { since: today };
    // `haveAtHome` stays: it's what this state writes for older bundles anyway (`storedForm`).
    return { ...data, tweaks: { ...tweaks, haveAtHome, pantry } };
  },
  // v4 → v5: adds the wallet (not asked yet) and the cap usage. A legacy mirror written by v5 may already carry them.
  4: (data) => (isRecord(data) ? { ...data, wallet: data.wallet ?? null, capUsage: data.capUsage ?? [] } : data),
};

/** Run the chain from `from` up to STATE_VERSION. Throws on a gap (a bug) or a bad version. */
export function migrate(from: number, data: unknown): unknown {
  if (!Number.isInteger(from) || from < 1) throw new Error(`versión inválida: ${from}`);
  let out = data;
  for (let v = from; v < STATE_VERSION; v++) {
    const step = MIGRATIONS[v];
    if (!step) throw new Error(`falta la migración v${v} → v${v + 1}`);
    out = step(out);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Catalogs the stored ids are checked against.

const ALLERGENS = new Set(Object.keys(ALLERGEN_LABEL));
const DIETS = new Set(Object.keys(DIET_LABEL));
const PROTEINS = new Set(Object.keys(PROTEIN_LABEL));
const TIMES = new Set(Object.keys(TIME_LABEL));
const MEALS = Object.keys(MEAL_LABEL) as MealType[];

const isInt = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x);
const isPositive = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** JSON with sorted keys and no undefined values, to compare two states regardless of key order. */
function canonical(x: unknown): string {
  return JSON.stringify(x, (_k, v: unknown) => (isRecord(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
}

/** Known ids from `raw` (deduped, order kept), and whether anything was thrown away. */
function knownIds<T extends string>(raw: unknown, isKnown: (id: string) => boolean): { ids: T[]; dropped: boolean } | null {
  if (!Array.isArray(raw)) return null;
  const ids = [...new Set(raw.filter((x): x is string => typeof x === "string" && isKnown(x)))] as T[];
  return { ids, dropped: ids.length !== raw.length };
}

// ---------------------------------------------------------------------------
// Profile

/** Fields without which we can't plan safely: a missing one is never filled with a default. */
const REQUIRED: (keyof Profile)[] = ["adults", "diet", "avoidAllergens", "meals", "days", "budgetWeekly"];

export interface ProfileFields {
  /** Every field that passed validation, as-is or coerced. */
  fields: Partial<Profile>;
  /** Required fields that were missing or invalid. */
  missing: (keyof Profile)[];
  /** True when an allergen id was unknown: a restriction may have been lost, so the person must review it. */
  lostAllergen: boolean;
}

/** Validate each field of a stored profile on its own. Optional ones get defaults; required ones are reported. */
export function profileFields(raw: unknown): ProfileFields {
  const r = isRecord(raw) ? raw : {};
  const f: Partial<Profile> = {};
  const missing: (keyof Profile)[] = [];

  if (isInt(r.adults) && r.adults >= 1) f.adults = clamp(r.adults, 1, 10);
  f.kids = isInt(r.kids) && r.kids >= 0 ? clamp(r.kids, 0, 8) : 0;
  if (typeof r.budgetWeekly === "number" && Number.isFinite(r.budgetWeekly) && r.budgetWeekly >= 0) f.budgetWeekly = Math.round(r.budgetWeekly);
  if (typeof r.diet === "string" && DIETS.has(r.diet)) f.diet = r.diet as Diet;

  const allergens = knownIds<Allergen>(r.avoidAllergens, (id) => ALLERGENS.has(id));
  if (allergens) f.avoidAllergens = allergens.ids;
  f.dislikedProteins = knownIds<Protein>(r.dislikedProteins, (id) => PROTEINS.has(id))?.ids ?? [];
  f.dislikedIngredients = knownIds<string>(r.dislikedIngredients, (id) => ingredientsById.has(id))?.ids ?? [];

  f.time = typeof r.time === "string" && TIMES.has(r.time) ? (r.time as TimePreference) : "normal";
  const meals = knownIds<MealType>(r.meals, (id) => (MEALS as string[]).includes(id));
  if (meals?.ids.length) f.meals = MEALS.filter((m) => meals.ids.includes(m));
  if (typeof r.days === "number" && Number.isFinite(r.days) && r.days >= 1) f.days = clamp(Math.round(r.days), 1, 7);
  // Only meaningful above `days` (a week that started mid-week): otherwise it's the same number.
  if (f.days !== undefined && isInt(r.weekDays) && r.weekDays > f.days && r.weekDays <= 7) f.weekDays = r.weekDays;
  f.leftovers = r.leftovers === true && !!f.meals && f.meals.length === MEALS.length;
  f.store = isStoreId(r.store) ? r.store : "coto";
  if (typeof r.postalCode === "string" && /^\d{4}$/.test(r.postalCode)) f.postalCode = r.postalCode;
  if (typeof r.cheapest === "boolean") f.cheapest = r.cheapest;
  if (r.noCap === true && !f.cheapest) f.noCap = true;
  if (r.moreVeg === true) f.moreVeg = true;
  if (r.lessRedMeat === true && f.diet === "omnivoro") f.lessRedMeat = true;
  const removed = knownIds<string>(r.removedRecipes, (id) => recipesById.has(id));
  if (removed?.ids.length) f.removedRecipes = removed.ids;

  for (const k of REQUIRED) if (f[k] === undefined) missing.push(k);
  return { fields: f, missing, lostAllergen: !!allergens?.dropped };
}

interface ProfileResult {
  profile: Profile | null;
  /** Set when a stored profile had to be dropped: what we could keep, to pre-fill onboarding. */
  recovered?: Partial<Profile>;
}

function sanitizeProfile(raw: unknown): ProfileResult {
  if (raw === null || raw === undefined) return { profile: null };
  const { fields, missing, lostAllergen } = profileFields(raw);
  if (missing.length || lostAllergen) {
    // A store that wasn't there (or isn't one any more) was filled in with a default: not their answer.
    const { store, ...rest } = fields;
    return { profile: null, recovered: isRecord(raw) && isStoreId(raw.store) ? { ...rest, store } : rest };
  }
  return { profile: fields as Profile };
}

// ---------------------------------------------------------------------------
// Plan

/** A recipe the household can't eat (diet or allergen): never keep it in their week. */
function conflicts(recipeId: string, profile: Profile | null): boolean {
  const recipe = recipesById.get(recipeId);
  if (!recipe) return true;
  if (!profile) return false;
  return !recipe.diets.includes(profile.diet) || recipe.allergens.some((a) => profile.avoidAllergens.includes(a));
}

function sanitizeMeal(raw: unknown, profile: Profile | null): PlannedMeal | null {
  if (!isRecord(raw)) return null;
  const { day, meal, recipeId, portions, fromLeftovers, picked } = raw;
  if (!isInt(day) || day < 0 || day > 30) return null;
  if (typeof meal !== "string" || !(MEALS as string[]).includes(meal)) return null;
  if (typeof recipeId !== "string" || conflicts(recipeId, profile)) return null;
  // Leftover slots are stored with 0 portions (the previous dinner cooked them).
  if (typeof portions !== "number" || !Number.isFinite(portions) || portions < 0) return null;
  return {
    day,
    meal: meal as MealType,
    recipeId,
    portions,
    ...(fromLeftovers === true ? { fromLeftovers: true } : {}),
    ...(picked === true ? { picked: true } : {}),
  };
}

interface PlanResult {
  plan: Plan | null;
  /** Meals dropped (unknown recipe, conflicts with the profile, bad shape). */
  droppedMeals: number;
  /** Of those, slots planned again with a dish the household can eat (`refill`). */
  refilledMeals?: number;
}

/** A dropped meal's slot, when its shape was fine (only the dish has to go). */
function slotOf(raw: unknown): Pick<PlannedMeal, "day" | "meal" | "portions" | "fromLeftovers"> | null {
  if (!isRecord(raw)) return null;
  const { day, meal, portions, fromLeftovers } = raw;
  if (!isInt(day) || day < 0 || day > 30 || typeof meal !== "string" || !(MEALS as string[]).includes(meal)) return null;
  if (typeof portions !== "number" || !Number.isFinite(portions) || portions < 0) return null;
  return { day, meal: meal as MealType, portions, ...(fromLeftovers === true ? { fromLeftovers: true } : {}) };
}

/**
 * `refill` (the current week, with a trusted profile): a slot whose dish had to go (gone from the
 * catalog, or an allergen it turned out to have) gets the best dish the household can eat, so the
 * week has no holes; a leftovers lunch follows its dinner. A week the catalog can't fill at all
 * stays, empty, so the week screen says there are no recipes for the household.
 */
function sanitizePlan(raw: unknown, profile: Profile | null, { refill = false } = {}): PlanResult {
  if (!isRecord(raw) || !Array.isArray(raw.meals) || !isDateString(raw.startDate)) return { plan: null, droppedMeals: 0 };
  const kept = raw.meals.map((m) => ({ raw: m, meal: sanitizeMeal(m, profile) }));
  const meals = kept.flatMap((k) => (k.meal ? [k.meal] : []));
  const droppedMeals = raw.meals.length - meals.length;
  const head = {
    id: typeof raw.id === "string" && raw.id ? raw.id : `plan-${Date.parse(raw.startDate)}`,
    createdAt: isDateString(raw.createdAt) ? raw.createdAt : raw.startDate,
    startDate: raw.startDate,
    seed: typeof raw.seed === "number" && Number.isFinite(raw.seed) ? raw.seed : 1,
  };
  if (!refill || !profile) return meals.length ? { plan: { ...head, meals }, droppedMeals } : { plan: null, droppedMeals };
  // Nothing in the catalog fits the household: keep the (empty) week, the week screen explains it.
  if (!eligibleRecipes(profile, catalog).length) return { plan: { ...head, meals: [] }, droppedMeals };

  let plan: Plan = { ...head, meals };
  let refilledMeals = 0;
  const holes = kept.flatMap((k) => {
    const h = k.meal ? null : slotOf(k.raw);
    return h ? [h] : [];
  });
  // Cooked slots first, so a leftovers lunch can follow the dinner before it.
  holes.sort((a, b) => Number(!!a.fromLeftovers) - Number(!!b.fromLeftovers) || a.day - b.day);
  for (const h of holes) {
    if (plan.meals.some((m) => m.day === h.day && m.meal === h.meal)) continue;
    const dinner = h.fromLeftovers ? plan.meals.find((m) => m.day === h.day - 1 && m.meal === "cena") : undefined;
    let meal: PlannedMeal;
    if (dinner) meal = { day: h.day, meal: h.meal, recipeId: dinner.recipeId, portions: 0, fromLeftovers: true };
    else {
      const recipe = swapCandidates(plan, h.day, h.meal, profile, catalog, 1)[0];
      if (!recipe) continue;
      meal = { day: h.day, meal: h.meal, recipeId: recipe.id, portions: h.portions > 0 ? h.portions : householdPortions(profile) };
    }
    plan = { ...plan, meals: [...plan.meals, meal] };
    refilledMeals++;
  }
  if (!plan.meals.length) return { plan: null, droppedMeals };
  const order = (m: PlannedMeal) => m.day * 2 + (m.meal === "cena" ? 1 : 0);
  return { plan: { ...plan, meals: [...plan.meals].sort((a, b) => order(a) - order(b)) }, droppedMeals, refilledMeals };
}

/**
 * Past weeks, newest first: each one sanitized like the plan (unknown recipes
 * and dishes the household can't eat go), empty or repeated weeks dropped.
 * Losing a past week is never "lossy": it only feeds variety and "Repetir".
 */
function sanitizeHistory(raw: unknown, profile: Profile | null): Plan[] {
  if (!Array.isArray(raw)) return [];
  const out: Plan[] = [];
  for (const week of raw) {
    const { plan } = sanitizePlan(week, profile);
    if (plan && !out.some((p) => p.id === plan.id)) out.push(plan);
    if (out.length === HISTORY_MAX) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Cart tweaks

/**
 * Pantry entries for known ingredients. A bad date becomes today; a bad
 * amount drops the entry (read as "enough" it could leave the cart short).
 */
function sanitizePantry(raw: unknown): Pantry {
  const out: Pantry = {};
  if (!isRecord(raw)) return out;
  for (const [id, v] of Object.entries(raw)) {
    if (!ingredientsById.has(id) || !isRecord(v)) continue;
    if (v.qty !== undefined && !isPositive(v.qty)) continue;
    const since = isIsoDay(v.since) ? v.since : todayIso();
    const item: PantryItem = v.qty !== undefined ? { qty: v.qty as number, since } : { since };
    out[id] = item;
  }
  return out;
}

/** The ticks of a week bought in person: without its date nothing says whose they are. */
function sanitizePicked(raw: unknown): Picked | undefined {
  if (!isRecord(raw) || !isIsoDay(raw.week) || !isRecord(raw.items)) return undefined;
  const items = Object.fromEntries(Object.entries(raw.items).filter((e): e is [string, number] => ingredientsById.has(e[0]) && isPositive(e[1])));
  return { week: raw.week, items };
}

function sanitizeTweaks(raw: unknown): CartTweaks {
  const r = isRecord(raw) ? raw : {};
  const pantry = sanitizePantry(r.pantry);
  const productChoice: Record<string, string> = {};
  if (isRecord(r.productChoice)) {
    for (const [k, v] of Object.entries(r.productChoice)) {
      const [store, ingredientId, ...rest] = k.split(":");
      if (!rest.length && isStoreId(store) && ingredientsById.has(ingredientId) && typeof v === "string" && v) productChoice[k] = v;
    }
  }
  const qtyOverride: Record<string, number> = {};
  if (isRecord(r.qtyOverride)) {
    for (const [k, v] of Object.entries(r.qtyOverride)) if (ingredientsById.has(k) && isPositive(v)) qtyOverride[k] = v;
  }
  const shoppedFor = typeof r.shoppedFor === "string" && r.shoppedFor ? r.shoppedFor : undefined;
  // Ingredients of that week that never reached the cart; meaningless without it.
  const notBought = shoppedFor && Array.isArray(r.notBought) ? [...new Set(r.notBought.filter((id): id is string => typeof id === "string" && ingredientsById.has(id)))] : [];
  const picked = sanitizePicked(r.picked);
  const extras = sanitizeExtras(r.extras);
  return { pantry, productChoice, qtyOverride, ...(shoppedFor ? { shoppedFor } : {}), ...(notBought.length ? { notBought } : {}), ...(picked ? { picked } : {}), ...(extras.length ? { extras } : {}) };
}

// ---------------------------------------------------------------------------
// Whole state

export const EMPTY_STATE: AppState = {
  profile: null,
  plan: null,
  store: "coto",
  tweaks: { pantry: {}, productChoice: {}, qtyOverride: {} },
  history: [],
  wallet: null,
  capUsage: [],
};

/**
 * What gets written: the state plus `tweaks.haveAtHome`, the ids an older
 * bundle (v3 and before) drops from the cart (pantry.ts `legacyHaveAtHome`).
 */
export function storedForm(state: AppState) {
  return { ...state, tweaks: { ...state.tweaks, haveAtHome: legacyHaveAtHome(state.tweaks.pantry, state.plan) } };
}

interface SanitizeResult {
  state: AppState;
  /** A stored profile was dropped; what we kept from it. */
  recovered?: Partial<Profile>;
  /** Something the person would miss was thrown away (profile, plan or meals): keep a backup of the raw value. */
  lossy: boolean;
  /** Anything changed at all (worth rewriting the stored copy). */
  changed: boolean;
  /** Meals of the current week planned again because their dish had to go (the week screen says so once). */
  refilledMeals?: number;
}

/** Turn current-version data into a state the screens can trust. */
function sanitizeState(raw: unknown): SanitizeResult {
  const r = isRecord(raw) ? raw : {};
  const { profile, recovered } = sanitizeProfile(r.profile);
  // A plan was built for a profile; without a trusted profile it goes too (onboarding builds a new one).
  const planned: PlanResult = profile ? sanitizePlan(r.plan, profile, { refill: true }) : { plan: null, droppedMeals: 0 };
  const store: StoreId = isStoreId(r.store) ? r.store : (profile?.store ?? "coto");
  const state: AppState = {
    profile,
    plan: planned.plan,
    store,
    tweaks: sanitizeTweaks(r.tweaks),
    history: sanitizeHistory(r.history, profile),
    // An unreadable wallet is asked again ("¿Con qué pagás?" in Compras); it's never a guess.
    wallet: sanitizeWallet(r.wallet),
    capUsage: sanitizeCapUsage(r.capUsage),
  };
  const hadPlan = r.plan !== null && r.plan !== undefined;
  const lossy = !!recovered || (hadPlan && !state.plan) || planned.droppedMeals > 0 || (!isRecord(raw) && raw != null);
  const changed = lossy || canonical(storedForm(state)) !== canonical(raw);
  return { state, recovered, lossy, changed, ...(planned.refilledMeals ? { refilledMeals: planned.refilledMeals } : {}) };
}

export type DecodeStatus =
  /** Valid and current. */
  | "ok"
  /** Older version, migrated cleanly. */
  | "migrated"
  /** Parsed, but sanitize had to change or drop something. */
  | "repaired"
  /** Written by a newer bundle (after an OTA rollback): read as best we can. */
  | "future"
  /** Unreadable (bad JSON, bad envelope, failed migration): starting empty. */
  | "corrupt";

export interface DecodeResult {
  state: AppState;
  status: DecodeStatus;
  /** Keep a copy of the raw value before anything overwrites it. */
  backup: boolean;
  /** The stored copy should be rewritten in the current format. */
  rewrite: boolean;
  recovered?: Partial<Profile>;
  /** What went wrong, for the backup and the log. */
  reason?: string;
  /** See SanitizeResult. */
  refilledMeals?: number;
}

/**
 * Decode a stored value. `legacy` is the v1 key (bare AppState); otherwise
 * the value must be a { v, data } envelope. Never throws.
 */
export function decodeStoredState(raw: string, { legacy = false } = {}): DecodeResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { state: EMPTY_STATE, status: "corrupt", backup: true, rewrite: false, reason: "json" };
  }

  let version: number;
  let data: unknown;
  if (legacy) {
    version = 1;
    data = parsed;
  } else if (isRecord(parsed) && isInt(parsed.v) && "data" in parsed) {
    version = parsed.v;
    data = parsed.data;
  } else {
    return { state: EMPTY_STATE, status: "corrupt", backup: true, rewrite: false, reason: "envelope" };
  }

  if (version > STATE_VERSION) {
    // A newer bundle wrote this and we were rolled back. Its shape is a superset in the
    // common case: read what we understand, keep the original, and don't overwrite it.
    const s = sanitizeState(data);
    return { state: s.state, status: "future", backup: true, rewrite: false, recovered: s.recovered, reason: `v${version}` };
  }

  let current: unknown;
  try {
    current = migrate(version, data);
  } catch (e) {
    return { state: EMPTY_STATE, status: "corrupt", backup: true, rewrite: false, reason: e instanceof Error ? e.message : "migrate" };
  }

  const s = sanitizeState(current);
  const migrated = version < STATE_VERSION;
  return {
    state: s.state,
    status: s.lossy || s.changed ? "repaired" : migrated ? "migrated" : "ok",
    backup: s.lossy,
    rewrite: migrated || s.changed,
    recovered: s.recovered,
    reason: s.lossy ? "sanitize" : undefined,
    ...(s.refilledMeals ? { refilledMeals: s.refilledMeals } : {}),
  };
}
