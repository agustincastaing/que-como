// The onboarding funnel for analytics: when it started (for «Onboarding
// Completed».duration_s) and what each step's answer says, without PII.

import { type EventProps, profileSummary, track } from "@/lib/analytics";
import type { UserWallet } from "@/lib/promos/types";
import { type Draft, finalProfile } from "./draft";
import type { StepId } from "./step-defs";

let startedAt: number | null = null;

/** «Empezar» on the welcome screen. */
export function trackOnboardingStarted() {
  startedAt = Date.now();
  track("Onboarding Started");
}

/** A step was shown: the clock starts here when the flow was entered another way (a resumed draft, a link). */
export function noteOnboardingStep() {
  startedAt ??= Date.now();
}

/** Seconds since the onboarding started (null if it never did in this session); the clock stops. */
export function takeOnboardingSeconds(): number | null {
  const s = startedAt === null ? null : Math.round((Date.now() - startedAt) / 1000);
  startedAt = null;
  return s;
}

/** Distinct banks/apps in a wallet: no card detail leaves the phone. */
export function issuersCount(wallet: UserWallet | null): number {
  return wallet ? new Set(wallet.methods.map((m) => m.issuer)).size : 0;
}

/** What one step answered, as counts, ids and buckets. */
export function stepAnswer(step: StepId, d: Draft): Partial<EventProps["Onboarding Step Completed"]> {
  const p = profileSummary(finalProfile(d));
  switch (step) {
    case "hogar":
      return { adults: p.adults, kids: p.kids, household_size: p.household_size };
    case "dias":
      return { days: p.days, meals: p.meals, leftovers: p.leftovers };
    case "presupuesto":
      return { budget_weekly: p.budget_weekly };
    case "alergias":
      return { allergens_count: p.allergens_count };
    case "dieta":
      return { diet: p.diet };
    case "no-comen":
      return { disliked_count: d.dislikedProteins.length + d.dislikedIngredients.length };
    case "pago":
      return { issuers_count: d.wallet.banks.length + d.wallet.wallets.length };
    case "super":
      return { store: p.store };
    case "tiempo":
      return { cooking_time: p.cooking_time };
    default:
      return {};
  }
}
