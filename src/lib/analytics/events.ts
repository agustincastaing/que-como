// The event catalog: every event Qué Como sends to Mixpanel and its properties.
// `track()` only takes these names and these shapes, so a typo or a missing
// property fails typecheck. docs/ANALITICA.md lists the same events (a test
// checks it), with why each one exists.
//
// Privacy (docs/ANALITICA.md › Privacidad): never free text, postal codes, names
// or card numbers. Ids from the catalog (recipes, ingredients, stores, issuers),
// counts, buckets and amounts are fine.

import type { ExtraSuggestion } from "../extras";
import type { Diet, MealType, Profile, StoreId } from "../types";

/** An event without properties. */
export type NoProps = Record<string, never>;

/** The non-PII summary of a profile: event properties and user profile alike. */
export interface ProfileSummary {
  adults: number;
  kids: number;
  household_size: number;
  diet: Diet;
  /** «Más verdura» and «Menos carne roja», on or off. */
  more_veg: boolean;
  less_red_meat: boolean;
  /** Only how many: which allergies (or celiac disease) is health data and stays on the phone. */
  allergens_count: number;
  /** Null when the person chose «lo más barato» instead of a budget. */
  budget_weekly: number | null;
  store: StoreId;
  days: number;
  meals: "almuerzo" | "cena" | "ambas";
  cooking_time: Profile["time"];
  /** Cooks dinner for the next day's lunch too (only with both meals). */
  leftovers: boolean;
}

export type OnboardingStepAnswer = Partial<ProfileSummary> & { issuers_count?: number; disliked_count?: number };

export type HandoffOutcome = "proceeded" | "blocked_pending" | "blocked_store_down" | "risk_sheet";
export type CartSendMethod = "vtex_link" | "vtex_in_app" | "coto_in_app" | "cencosud_in_app" | "laanonima_in_app";
/** How far a visit to a store's site in the app got (store-cart.tsx); each step once per visit. */
export type StoreSiteStep = "opened" | "page_failed" | "page_loaded" | "signed_out" | "signed_in" | "load_tapped" | "login_required" | "load_resumed" | "interrupted" | "loaded" | "nothing_added" | "closed";
export type FollowUpAnswer = "all" | "missing" | "later" | "dismissed";
export type PmfAnswer = "muy" | "algo" | "nada" | "no_uso";

export interface EventProps {
  // Lifecycle
  "App Opened": { is_first_open: boolean; source: "cold" | "foreground" | "reset"; has_plan: boolean };
  "Notification Opened": { kind: string };
  // Activation
  "Welcome Viewed": NoProps;
  "Onboarding Started": NoProps;
  "Onboarding Step Viewed": { step: string; index: number; total: number };
  "Onboarding Step Completed": { step: string; index: number; skipped: boolean; duration_ms: number } & OnboardingStepAnswer;
  "Onboarding Step Back": { step: string; index: number };
  "Onboarding Blocked": { step: string; reason: string };
  "Onboarding Completed": { duration_s: number | null; is_first: boolean } & ProfileSummary;
  "Onboarding Step Edited": { step: string; week_rebuilt: boolean; plan_id?: string; recipes?: string[] };
  "Plan Generated": {
    is_first_plan: boolean;
    with_prices: boolean;
    duration_ms: number;
    meals_count: number;
    days: number;
    estimated_total: number | null;
    budget_weekly: number | null;
    over_budget: boolean | null;
    plan_id: string;
    /** The dishes it proposes (catalog ids): with «Meal Swapped», how often each one is turned down. Left out when the household avoids an allergen (props.ts). */
    recipes?: string[];
  };
  "Plan Generation Failed": { reason: "failed" | "slow" | "no_prices" };
  // Engagement
  "Meal Swapped": { plan_id: string; from_recipe: string; to_recipe: string; from_picked: boolean; day: number; meal: MealType; source: "row" | "menu" | "recipe"; price_delta?: number };
  "Swap Undone": NoProps;
  "Recipe Removed": { recipe_id: string; source: "menu" | "swap" | "vos" | "recipe" };
  "Recipe Restored": { recipe_id: string };
  "Week Rebuilt": { plan_id: string; recipes?: string[] };
  "Next Week Planned": { mode: "new" | "repeat"; weeks_planned: number; plan_id: string; recipes?: string[] };
  "Recipe Viewed": { recipe_id: string; from_plan: boolean; source?: "library" | "search" };
  "Cooking Mode Started": { recipe_id: string };
  "Recipe Cooked": { recipe_id: string; steps: number };
  "Recipe Shared": { recipe_id: string };
  "Recipe Library Viewed": NoProps;
  "Recipe Library Searched": { results: number };
  // Cart and handoff
  "Cart Viewed": { store: StoreId; lines: number; not_found: number; total: number; budget_weekly: number | null; over_budget: boolean | null; estimated: boolean; picked: number };
  "Store Switched": { from: StoreId; to: StoreId; source: "picker" | "promo" | "onboarding" };
  "Stores Compared": { stores_ok: number; stores_loading: number; cheapest: StoreId | null; savings_vs_current: number | null };
  "Product Chosen": { ingredient_id: string; store: StoreId };
  "Item Marked At Home": { ingredient_id: string };
  "List Shared": { method: "share" | "copy" | "copy_missing"; store: StoreId };
  "Shopping List Opened": { store: StoreId; source: "cart" | "handoff" | "add"; lines: number; picked: number };
  "Shopping List Used": { store: StoreId; lines: number; picked: number; min_since_plan: number; ticking_s: number };
  /** `suggestion`: the fixed id of the one tapped, null for a typed one. Never what was typed. */
  "List Item Added": { source: "typed" | "suggested"; suggestion: ExtraSuggestion["id"] | null; extras: number };
  "Handoff Tapped": { store: StoreId; outcome: HandoffOutcome };
  "Store Site Step": { store: StoreId; step: StoreSiteStep; seconds: number };
  "Cart Sent To Store": { store: StoreId; method: CartSendMethod; lines: number; added: number; failed: number; total: number | null; first_for_plan: boolean };
  "Handoff Follow-Up Answered": { store: StoreId; answer: FollowUpAnswer };
  "Store Fetch Failed": { store: StoreId; kind: "timeout" | "lines_failed" | "down"; failed_lines: number; lines: number; background: boolean };
  // Promos and reminders
  "Best Day Viewed": { status: string };
  "Promo Opened": { store: StoreId; issuer: string | null };
  "Wallet Saved": { issuers_count: number };
  "Reminders Offer Shown": { surface: "semana_top" | "semana_list" | "follow_up" };
  "Reminders Offer Answered": { accepted: boolean; permission?: "granted" | "denied" | "undetermined"; surface: "semana_top" | "semana_list" | "follow_up" };
  "Reminders Toggled": { enabled: boolean };
  // Other
  "Error Screen Shown": { scope: string };
  "Data Wiped": { source: "vos" | "error_screen" };
  "PMF Survey Shown": NoProps;
  "PMF Survey Answered": { answer: PmfAnswer };
}

export type EventName = keyof EventProps;

/** Every event, at runtime (the docs test reads it). The check below fails typecheck if one is missing. */
export const EVENT_NAMES = [
  "App Opened",
  "Notification Opened",
  "Welcome Viewed",
  "Onboarding Started",
  "Onboarding Step Viewed",
  "Onboarding Step Completed",
  "Onboarding Step Back",
  "Onboarding Blocked",
  "Onboarding Completed",
  "Onboarding Step Edited",
  "Plan Generated",
  "Plan Generation Failed",
  "Meal Swapped",
  "Swap Undone",
  "Recipe Removed",
  "Recipe Restored",
  "Week Rebuilt",
  "Next Week Planned",
  "Recipe Viewed",
  "Cooking Mode Started",
  "Recipe Cooked",
  "Recipe Shared",
  "Recipe Library Viewed",
  "Recipe Library Searched",
  "Cart Viewed",
  "Store Switched",
  "Stores Compared",
  "Product Chosen",
  "Item Marked At Home",
  "List Shared",
  "Shopping List Opened",
  "Shopping List Used",
  "List Item Added",
  "Handoff Tapped",
  "Store Site Step",
  "Cart Sent To Store",
  "Handoff Follow-Up Answered",
  "Store Fetch Failed",
  "Best Day Viewed",
  "Promo Opened",
  "Wallet Saved",
  "Reminders Offer Shown",
  "Reminders Offer Answered",
  "Reminders Toggled",
  "Error Screen Shown",
  "Data Wiped",
  "PMF Survey Shown",
  "PMF Survey Answered",
] as const satisfies readonly EventName[];

type Missing = Exclude<EventName, (typeof EVENT_NAMES)[number]>;
const allListed: [Missing] extends [never] ? true : Missing = true;
void allListed;

/** The user profile in Mixpanel (/engage $set). */
export interface UserProps extends Partial<Omit<ProfileSummary, "household_size">> {
  reminders_enabled?: boolean;
  wallet_issuers_count?: number;
  weeks_planned?: number;
  last_cart_sent_at?: string;
}

/** Set once, never overwritten (/engage $set_once). */
export interface UserPropsOnce {
  first_seen?: string;
}

/** The profile, without anything that could identify the household. */
export function profileSummary(p: Profile): ProfileSummary {
  return {
    adults: p.adults,
    kids: p.kids,
    household_size: p.adults + p.kids,
    diet: p.diet,
    more_veg: !!p.moreVeg,
    less_red_meat: !!p.lessRedMeat,
    allergens_count: p.avoidAllergens.length,
    budget_weekly: p.cheapest ? null : p.budgetWeekly,
    store: p.store,
    days: p.days,
    meals: p.meals.length > 1 ? "ambas" : (p.meals[0] ?? "cena"),
    cooking_time: p.time,
    leftovers: p.leftovers,
  };
}

/** The same summary as user profile properties. */
export function profileUserProps(p: Profile): UserProps {
  const { household_size: _h, ...rest } = profileSummary(p);
  return rest;
}
