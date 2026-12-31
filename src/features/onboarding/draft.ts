// Onboarding answers in progress. Saved on every change (AsyncStorage) so
// leaving and coming back resumes where the person was; the profile is only
// written at the end.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { getState, takeRecoveredProfile } from "@/lib/app-state";
import { profileFields } from "@/lib/app-state-schema";
import { catalog, ingredientsById } from "@/lib/catalog";
import { addDays, dayDate, ISO_DAY, todayIso } from "@/lib/calendar";
import { budgetScale, cheapestPlanCost, startOfToday } from "@/lib/derive";
import { isRecord } from "@/lib/guards";
import { pantryForPlanner, type Pantry } from "@/lib/pantry";
import { fullWeekDays, generatePlan, withoutPreferences } from "@/lib/planner";
import { getPromoFeed, issuerMap } from "@/lib/promos/feed";
import { EMPTY_PICKS, picksFromWallet, sanitizePicks, type WalletPicks } from "@/lib/promos/wallet";
import { forget, persist, STORAGE_KEYS } from "@/lib/storage";
import { recentRecipeIds } from "@/lib/weeks";
import type { Plan, Profile } from "@/lib/types";
import type { StepId } from "./step-defs";
import { fitRun } from "./week";

export interface Draft extends Profile {
  /** The "Lo que ya tenés" chips: pantry ids (pantry.ts `pantryFromIds` turns them back into the pantry). */
  haveAtHome: string[];
  seed: number;
  /** False until the person moves the slider or picks a preset: the default follows the household. */
  budgetTouched: boolean;
  /** False until the person picks a store: `store` holds a default the types need, never shown as their answer. */
  storeTouched: boolean;
  /** "No quiero poner tope": the plan is built against the top of the scale. */
  noCap?: boolean;
  /** The step the first run was left at (its id), so reopening the app goes on from there. */
  at?: string;
  /** "¿Con qué pagás?" in progress (promos/wallet.ts). Saved to the state as a UserWallet, not in the profile. */
  wallet: WalletPicks;
  /** First planned day (ISO): today or later, this week or the next (week.ts). Not used when editing from Vos. */
  start?: string;
  /** Started from a saved profile (a second run of the onboarding): a stored draft without it is a stale first run. */
  fromProfile?: boolean;
}

const KEY = STORAGE_KEYS.draft;

const newSeed = () => Math.floor(Math.random() * 2 ** 31);

export function newDraft(): Draft {
  return {
    adults: 2,
    kids: 0,
    budgetWeekly: 0,
    diet: "omnivoro",
    avoidAllergens: [],
    dislikedProteins: [],
    dislikedIngredients: [],
    time: "normal",
    meals: ["cena"],
    days: 5,
    weekDays: 5,
    leftovers: false,
    store: "coto",
    postalCode: "",
    cheapest: false,
    haveAtHome: [],
    seed: newSeed(),
    budgetTouched: false,
    storeTouched: false,
    noCap: false,
    wallet: EMPTY_PICKS,
  };
}

/**
 * A stored draft with every field checked (an older bundle may have written
 * it): unknown ids are dropped and anything invalid falls back to the default.
 */
export function sanitizeDraft(raw: unknown): Draft {
  const base = newDraft();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return base;
  const r = raw as Record<string, unknown>;
  const { fields } = profileFields(r);
  return {
    ...base,
    ...fields,
    // Mid-typing values are fine here; baseProfile() keeps only a full 4-digit code.
    postalCode: typeof r.postalCode === "string" ? r.postalCode.replace(/\D/g, "").slice(0, 4) : base.postalCode,
    haveAtHome: Array.isArray(r.haveAtHome) ? [...new Set(r.haveAtHome.filter((id): id is string => typeof id === "string" && ingredientsById.has(id)))] : [],
    seed: typeof r.seed === "number" && Number.isFinite(r.seed) ? r.seed : base.seed,
    budgetTouched: r.budgetTouched === true,
    // In a draft from before this was kept, any store but the default was picked.
    storeTouched: typeof r.storeTouched === "boolean" ? r.storeTouched : r.fromProfile === true || (fields.store !== undefined && fields.store !== base.store),
    noCap: r.noCap === true,
    at: typeof r.at === "string" ? r.at : undefined,
    wallet: sanitizePicks(r.wallet) ?? EMPTY_PICKS,
    // A draft from before the week row kept "Arrancar mañana" as startOffset 1.
    start: typeof r.start === "string" && ISO_DAY.test(r.start) ? r.start : r.startOffset === 1 ? addDays(todayIso(), 1) : undefined,
    // In a draft it's always there: the household's full week, which the row's run may be shorter than.
    weekDays: typeof r.weekDays === "number" && Number.isInteger(r.weekDays) && r.weekDays >= 1 && r.weekDays <= 7 ? r.weekDays : (fields.days ?? base.days),
    fromProfile: r.fromProfile === true,
  };
}

/** The saved wallet as picks (to edit it, or to start a new onboarding from it). */
export function savedWalletPicks(): WalletPicks {
  return picksFromWallet(getState().wallet, [...issuerMap(getPromoFeed().feed).values()]) ?? EMPTY_PICKS;
}

/**
 * The saved draft, or a new one. After a profile was dropped at launch, starts from what we kept of it.
 * With a profile saved (the onboarding again, from an empty week or a link), it starts from the profile:
 * a draft left from the first run would bring back months-old answers (allergies among them).
 */
export async function loadDraft(): Promise<Draft> {
  return withWeek(await readDraft());
}

let primed: Draft | null = null;

/** Reads the draft while the welcome is on screen, so the first question opens with the table and not with a blank frame. */
export function primeDraft() {
  loadDraft().then(
    (d) => (primed = d),
    () => {}, // The flow reads it again itself.
  );
}

/** The draft read ahead, once: a second visit reads what the first one saved. */
export function takePrimedDraft(): Draft | null {
  const d = primed;
  primed = null;
  // Read before midnight and opened after: its week is fitted to today again.
  return d && withWeek(d);
}

/** The draft with its days inside a week that hasn't gone by (a draft resumed days later, or a new one). */
export function withWeek(d: Draft, today = todayIso()): Draft {
  const run = fitRun(d.start, d.days, today, perWeek(d));
  return { ...d, start: run.start, days: run.days };
}

async function readDraft(): Promise<Draft> {
  const recovered = takeRecoveredProfile();
  if (recovered) return sanitizeDraft({ ...recovered, haveAtHome: Object.keys(getState().tweaks.pantry), budgetTouched: recovered.budgetWeekly !== undefined, storeTouched: recovered.store !== undefined, wallet: savedWalletPicks() });
  const st = getState();
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    const resumable = !!parsed && (!st.profile || (typeof parsed === "object" && (parsed as { fromProfile?: unknown }).fromProfile === true));
    if (parsed && resumable) {
      // A draft from before "¿Con qué pagás?" starts from the saved wallet, if any.
      const hasWallet = isRecord(parsed) && "wallet" in parsed;
      // No step asks for the dishes taken out by hand: they're the profile's, also the ones taken out since the draft was left.
      return sanitizeDraft({ ...(parsed as object), ...(hasWallet ? {} : { wallet: savedWalletPicks() }), ...(st.profile ? { removedRecipes: st.profile.removedRecipes } : {}) });
    }
  } catch (e) {
    console.warn("[draft] no pudimos leer el borrador", e);
  }
  // A new week gets a new seed: the old one would bring back the same plan id as a past week.
  if (st.profile) return { ...draftFromProfile(st.profile, Object.keys(st.tweaks.pantry), newSeed(), savedWalletPicks()), fromProfile: true };
  return { ...newDraft(), wallet: savedWalletPicks() };
}

export function saveDraft(d: Draft) {
  persist(KEY, JSON.stringify(d));
}

export function clearDraft() {
  forget(KEY);
}

export function draftFromProfile(profile: Profile, haveAtHome: string[], seed: number, wallet: WalletPicks = EMPTY_PICKS): Draft {
  return { ...newDraft(), ...profile, weekDays: fullWeekDays(profile), postalCode: profile.postalCode ?? "", haveAtHome, seed, budgetTouched: true, storeTouched: true, wallet };
}

/** The first day the draft plans (local noon): its `start`, or today. */
export function draftStart(d: Pick<Draft, "start" | "days" | "weekDays">, today = todayIso()): Date {
  return dayDate(fitRun(d.start, d.days, today, d.weekDays ?? d.days).start);
}

export function bothMeals(d: Pick<Profile, "meals">) {
  return d.meals.includes("almuerzo") && d.meals.includes("cena");
}

/** Days in the household's full week (the budget is for one of these). */
export function perWeek(d: Pick<Draft, "days" | "weekDays">): number {
  return Math.max(d.days, d.weekDays ?? d.days);
}

/** baseProfile for a full week: what the budget step scales "por semana" against. */
export function fullWeekProfile(d: Draft): Profile {
  const { weekDays: _, ...p } = baseProfile(d);
  return { ...p, days: perWeek(d) };
}

/** The household's answers as a Profile, without the budget decided yet. */
export function baseProfile(d: Draft): Profile {
  return {
    adults: d.adults,
    kids: d.kids,
    budgetWeekly: d.budgetWeekly,
    diet: d.diet,
    avoidAllergens: d.avoidAllergens,
    dislikedProteins: d.dislikedProteins,
    dislikedIngredients: d.dislikedIngredients,
    time: d.time,
    meals: (["almuerzo", "cena"] as const).filter((m) => d.meals.includes(m)),
    days: d.days,
    ...(perWeek(d) > d.days ? { weekDays: perWeek(d) } : {}),
    leftovers: bothMeals(d) && d.leftovers,
    store: d.store,
    postalCode: d.postalCode && /^\d{4}$/.test(d.postalCode) ? d.postalCode : undefined,
    cheapest: d.cheapest,
    // Only when set, so a profile saved before this field existed still compares equal to itself.
    ...(d.noCap && !d.cheapest ? { noCap: true } : {}),
    ...(d.moreVeg ? { moreVeg: true } : {}),
    // The chip is only there with «De todo»: another diet leaves it out.
    ...(d.lessRedMeat && d.diet === "omnivoro" ? { lessRedMeat: true } : {}),
    ...(d.removedRecipes?.length ? { removedRecipes: d.removedRecipes } : {}),
  };
}

/** Budget the plan will use: the cheapest plan, the person's pick, or the household default. */
export function resolveBudget(d: Draft) {
  const p = fullWeekProfile(d);
  const cheapest = cheapestPlanCost(p);
  const scale = budgetScale(p, cheapest);
  if (d.cheapest) return { budget: scale.min, scale, cheapest };
  if (d.noCap) return { budget: scale.max, scale, cheapest };
  if (!d.budgetTouched) return { budget: scale.normal, scale, cheapest };
  return { budget: Math.min(scale.max, Math.max(scale.min, d.budgetWeekly)), scale, cheapest };
}

/**
 * The budget a step edited from Vos moved without the person touching it: fewer days or a smaller
 * household narrow the scale and the old amount is fitted into it. The new amount, or null.
 */
export function budgetMovedTo(stepId: StepId, d: Draft, before: Profile | null): number | null {
  // The budget step sets it on purpose; "pago" and "casa" don't save the profile.
  if (stepId === "presupuesto" || stepId === "pago" || stepId === "casa" || !before || before.cheapest || d.cheapest || d.noCap) return null;
  const { budget } = resolveBudget(d);
  return budget !== before.budgetWeekly ? budget : null;
}

export function finalProfile(d: Draft): Profile {
  return { ...baseProfile(d), budgetWeekly: resolveBudget(d).budget };
}

/**
 * Editing «Cómo comen» from Vos only turned «Más verdura» or «Menos carne roja» on or off, with the week's shopping
 * already done: the food is at home, so it's for the weeks that come.
 */
export function waitsForNextWeek(stepId: StepId, d: Draft): boolean {
  const { profile: before, plan, tweaks } = getState();
  if (stepId !== "dieta" || !before || !plan || tweaks.shoppedFor !== plan.id) return false;
  const after = finalProfile(d);
  if (!!after.moreVeg === !!before.moreVeg && !!after.lessRedMeat === !!before.lessRedMeat) return false;
  const rest = (p: Profile) => JSON.stringify({ ...withoutPreferences(p), weekDays: undefined, budgetWeekly: 0 });
  return rest(after) === rest(before);
}

export interface PlanForOptions {
  /** First day of the plan. Default: today. */
  startDate?: Date;
  /** Past weeks (newest first) whose dishes are penalised. Default: the saved history. */
  history?: Plan[];
  /** Dishes to plan again ("Repetir esta semana"). */
  prefer?: string[];
  /** What's at home: dishes that use it (most of all what's about to go off) get a soft bonus. Default: the saved pantry. */
  pantry?: Pantry;
}

export function planFor(
  profile: Profile,
  seed: number,
  { startDate = startOfToday(), history = getState().history, prefer, pantry = getState().tweaks.pantry }: PlanForOptions = {},
): Plan {
  return generatePlan(profile, catalog, { seed, startDate, recent: recentRecipeIds(history), prefer, pantry: pantryForPlanner(pantry, startDate) });
}

// Seed (and start day, from "¿Cuándo arrancamos?") handed from onboarding to the generating screen (in memory: same app session).
let pendingSeed = 0;
let pendingStart: Date | null = null;

export function handStart(start: Date | null) {
  pendingStart = start;
}

/** The first day the onboarding chose (the week row, or "Arrancar el miércoles 4"); today when none. */
export function takeStart(): Date {
  const start = pendingStart ?? startOfToday();
  pendingStart = null;
  return start;
}

export function handSeed(seed: number) {
  pendingSeed = seed;
}

/** True while the onboarding has handed a week over to the generating screen (a bare link to it has not). */
export function hasHandedSeed() {
  return pendingSeed !== 0;
}

// The week the person watched taking shape on the table (features/table/week-preview.ts), handed with the seed.
let pendingPlan: Plan | null = null;

export function handPlan(plan: Plan | null) {
  pendingPlan = plan;
}

/** The week from the table, once; null when there is none. The caller checks that it's this profile's (fitsProfile). */
export function takePlan(): Plan | null {
  const plan = pendingPlan;
  pendingPlan = null;
  return plan;
}

/** Seed handed from onboarding to the generating screen (random when missing). */
export function takeSeed(): number {
  const seed = pendingSeed || newSeed();
  pendingSeed = 0;
  return seed;
}
