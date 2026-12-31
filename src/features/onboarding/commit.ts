// What finishing the onboarding, or saving one step edited from Vos, does to
// the app state. The screen only shows the toast and navigates.

import { profileSummary, profileUserProps, setUserProps, track } from "@/lib/analytics";
import { proposedWeek } from "@/lib/analytics/props";
import { getState, setState } from "@/lib/app-state";
import { catalog } from "@/lib/catalog";
import { todayIndex } from "@/lib/derive";
import { withoutPickedExtras } from "@/lib/extras";
import { pantryFromIds } from "@/lib/pantry";
import { cartTotal, estimateCart, planBudget, replan } from "@/lib/planner";
import type { Plan, Profile } from "@/lib/types";
import type { Issuer } from "@/lib/promos/types";
import { walletFromPicks } from "@/lib/promos/wallet";
import { clearHistory } from "@/lib/ui-store";
import { historyWhenReplaced, recentRecipeIds, weekOver } from "@/lib/weeks";
import { daysBetween, isoDay } from "@/lib/calendar";
import { clearDraft, type Draft, draftStart, finalProfile, handPlan, handSeed, handStart, perWeek, waitsForNextWeek } from "./draft";
import type { StepId } from "./step-defs";
import { issuersCount, takeOnboardingSeconds } from "./analytics";

/**
 * The answers become the profile; the week is built next (/armando), starting `start` or the draft's first day.
 * `table`: the week that was on the onboarding's table, used as it is. A later start
 * is another week, planned on its own: the one the saving in «¿Cuándo arrancamos?» was worked out on.
 */
export function commitOnboarding(draft: Draft, start: Date | null, issuers: Issuer[], table: Plan | null = null) {
  // Starting later ("¿Cuándo arrancamos?") keeps the last day the person picked: the week is shorter, not moved.
  const first = draftStart(draft);
  const shift = start ? Math.max(0, Math.min(draft.days - 1, daysBetween(isoDay(first), isoDay(start)))) : 0;
  const profile = finalProfile(shift ? { ...draft, weekDays: perWeek(draft), days: draft.days - shift } : draft);
  const st = getState();
  const wallet = walletFromPicks(draft.wallet, issuers);
  track("Onboarding Completed", { duration_s: takeOnboardingSeconds(), is_first: !st.profile, ...profileSummary(profile) });
  track("Wallet Saved", { issuers_count: issuersCount(wallet) });
  setUserProps({ ...profileUserProps(profile), wallet_issuers_count: issuersCount(wallet) });
  // A week being replaced goes to the past weeks (variety, "Repetir esta semana").
  const history = historyWhenReplaced(st);
  setState({
    profile,
    plan: null,
    history,
    store: profile.store,
    // "Lo que ya tenés" isn't in the first run: what's at home stays as it is (leftovers included).
    // Of what was added to the list by hand, only what wasn't bought yet.
    tweaks: { ...withoutPickedExtras(st.tweaks), productChoice: {}, qtyOverride: {} },
    wallet,
  });
  clearDraft();
  handSeed(draft.seed);
  handStart(start ?? first);
  handPlan(shift ? null : table);
  clearHistory();
}

/** The week as planned costs more (at our estimates) than the budget now allows. */
function overBudget(plan: Plan | null, profile: Profile): boolean {
  return !!plan && !profile.cheapest && !profile.noCap && cartTotal(estimateCart(plan, catalog)) > planBudget(profile);
}

/**
 * Save the step edited from Vos. When the week had to be planned again the
 * result carries `undo` (for "Deshacer"); otherwise it's null.
 */
export function saveEditedStep(stepId: StepId, draft: Draft, issuers: Issuer[]): { undo: () => void } | null {
  const before = getState().store;
  const result = applyEditedStep(stepId, draft, issuers);
  const st = getState();
  track("Onboarding Step Edited", { step: stepId, week_rebuilt: result !== null, ...(result && st.plan && st.profile ? proposedWeek(st.plan, st.profile) : {}) });
  if (stepId === "pago") {
    track("Wallet Saved", { issuers_count: issuersCount(st.wallet) });
    setUserProps({ wallet_issuers_count: issuersCount(st.wallet) });
  } else if (st.profile) setUserProps(profileUserProps(st.profile));
  if (stepId === "super" && st.store !== before) track("Store Switched", { from: before, to: st.store, source: "onboarding" });
  return result;
}

function applyEditedStep(stepId: StepId, draft: Draft, issuers: Issuer[]): { undo: () => void } | null {
  const profile = finalProfile(draft);
  const st = getState();
  if (stepId === "pago") {
    setState({ wallet: walletFromPicks(draft.wallet, issuers) });
  } else if (stepId === "super") {
    // Also when the profile already had it: the store in use may differ ("Cambiar de súper" in Compras).
    setState({ profile, store: profile.store });
  } else if (stepId === "casa") {
    // What's at home isn't in the profile, which hasn't changed: before the checks on it.
    setState({ tweaks: { ...st.tweaks, pantry: pantryFromIds(st.tweaks.pantry, draft.haveAtHome) } });
  } else if (JSON.stringify(profile) === JSON.stringify(st.profile)) {
    // Nothing changed: the week stays as it is.
  } else if (waitsForNextWeek(stepId, draft)) {
    setState({ profile });
  } else if (!(stepId === "presupuesto" && overBudget(st.plan, profile)) && st.profile && JSON.stringify({ ...profile, weekDays: undefined, budgetWeekly: 0 }) === JSON.stringify({ ...st.profile, weekDays: undefined, budgetWeekly: 0 })) {
    // Only "Después, por semana" moved (and the budget, fitted to that full week): it's for the weeks that come,
    // this one keeps its dishes. A budget of its own keeps them too while the week fits it; one the week
    // doesn't fit plans it again (below).
    setState({ profile });
  } else if (st.plan && !weekOver(st.plan)) {
    // Same seed and start, keeping the days already past and the dishes picked by hand.
    const plan = replan(st.plan, profile, catalog, todayIndex(st.plan), recentRecipeIds(st.history));
    const sameMeals = JSON.stringify(plan.meals) === JSON.stringify(st.plan.meals);
    // Amounts set by hand were for the old dishes and household.
    const tweaks = { ...st.tweaks, qtyOverride: {} };
    setState(sameMeals ? { profile } : { profile, plan, tweaks });
    if (!sameMeals) {
      return {
        undo: () => {
          const now = getState();
          if (now.plan !== plan) return;
          // Ticks made in the cart since then stay.
          setState({ profile: st.profile, plan: st.plan, ...(now.tweaks === tweaks ? { tweaks: st.tweaks } : {}) });
        },
      };
    }
  } else {
    setState({ profile });
  }
  return null;
}
