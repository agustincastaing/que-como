// The key actions emit their events with the catalog's properties, from the
// action itself (not the button): finishing the onboarding, a swap, its undo,
// planning the next week and a cart that reaches the store (deduped per week).

import { newDraft } from "@/features/onboarding/draft";
import { commitOnboarding, saveEditedStep } from "@/features/onboarding/commit";
import { applySwap, planNextWeek, regenerateWeek, repeatWeek } from "@/features/plan/actions";
import { initAnalytics, resetAnalyticsForTests } from "@/lib/analytics/client";
import { markSentToStore, planGeneratedProps } from "@/lib/analytics/props";
import { getState, markShopped, resetAppStateForTests, setState } from "@/lib/app-state";
import type { CartRequest } from "@/lib/cart";
import { fetchCart, FETCH_FAILED_EVERY_MS, resetCartCache } from "@/lib/cart-client";
import { catalog } from "@/lib/catalog";
import { generatePlan } from "@/lib/planner";
import type { Profile } from "@/lib/types";
import { showToast } from "@/lib/ui-store";

const mockTrack = jest.fn();
jest.mock("@/lib/analytics", () => ({ ...jest.requireActual("@/lib/analytics"), track: (...args: unknown[]) => mockTrack(...args) }));
jest.mock("@/lib/analytics/index", () => ({ ...jest.requireActual("@/lib/analytics/index"), track: (...args: unknown[]) => mockTrack(...args) }));
jest.mock("@/lib/ui-store", () => ({ ...jest.requireActual("@/lib/ui-store"), showToast: jest.fn() }));
const mockResolve = jest.fn();
jest.mock("@/lib/cart", () => ({ ...jest.requireActual("@/lib/cart"), resolveCart: (req: unknown) => mockResolve(req) }));

const profile: Profile = {
  adults: 2,
  kids: 1,
  budgetWeekly: 60000,
  diet: "omnivoro",
  avoidAllergens: ["gluten"],
  dislikedProteins: [],
  dislikedIngredients: [],
  time: "normal",
  meals: ["cena"],
  days: 5,
  leftovers: false,
  store: "coto",
};
const plan = generatePlan(profile, catalog, { seed: 1, startDate: new Date(2026, 10, 16, 12) });
const events = (name: string) => mockTrack.mock.calls.filter(([n]) => n === name).map(([, p]) => p);

beforeEach(async () => {
  resetAppStateForTests();
  mockTrack.mockClear();
  jest.useFakeTimers({ now: new Date(2026, 10, 18, 12), doNotFake: ["setTimeout", "setInterval", "nextTick", "setImmediate", "queueMicrotask"] });
  // No token in tests: an in-memory identity, as in development.
  resetAnalyticsForTests();
  await initAnalytics();
});
afterEach(() => jest.useRealTimers());

it("commitOnboarding → Onboarding Completed with the profile summary, and Wallet Saved", () => {
  commitOnboarding({ ...newDraft(), ...profile, start: "2026-11-18", weekDays: 5, budgetTouched: true }, null, []);
  const [done] = events("Onboarding Completed");
  expect(done).toMatchObject({ is_first: true, adults: 2, kids: 1, household_size: 3, diet: "omnivoro", allergens_count: 1, store: "coto", meals: "cena", cooking_time: "normal" });
  // How many allergies, never which (health data).
  expect(Object.keys(done)).not.toContain("allergens");
  expect(done).toHaveProperty("duration_s");
  expect(events("Wallet Saved")).toEqual([{ issuers_count: 0 }]);
  // Nothing that could identify the household.
  expect(Object.keys(done)).not.toContain("postalCode");
  expect(Object.keys(done)).not.toContain("postal_code");
});

it("«Más verdura» and «Menos carne roja» go in the summary, on or off", () => {
  const draft = { ...newDraft(), ...profile, start: "2026-11-18", weekDays: 5, budgetTouched: true };
  commitOnboarding(draft, null, []);
  commitOnboarding({ ...draft, moreVeg: true }, null, []);
  expect(events("Onboarding Completed")).toMatchObject([{ more_veg: false, less_red_meat: false }, { more_veg: true, less_red_meat: false }]);
});

it("a second onboarding is not the first", () => {
  setState({ profile });
  commitOnboarding({ ...newDraft(), ...profile, start: "2026-11-18", weekDays: 5, budgetTouched: true }, null, []);
  expect(events("Onboarding Completed")[0]).toMatchObject({ is_first: false });
});

it("saveEditedStep → Onboarding Step Edited, and a store change from there is a Store Switched", () => {
  setState({ profile, plan, store: "coto" });
  saveEditedStep("super", { ...newDraft(), ...profile, store: "dia", budgetTouched: true }, []);
  expect(events("Onboarding Step Edited")).toEqual([{ step: "super", week_rebuilt: false }]);
  expect(events("Store Switched")).toEqual([{ from: "coto", to: "dia", source: "onboarding" }]);
});

it("applySwap → Meal Swapped with both dishes and where it came from; its undo → Swap Undone", () => {
  setState({ profile, plan });
  const slot = plan.meals.find((m) => !m.fromLeftovers)!;
  const other = catalog.recipes.find((r) => r.id !== slot.recipeId)!.id;
  applySwap(plan, slot.day, slot.meal, other, { source: "menu", priceDelta: -1200 });
  expect(events("Meal Swapped")).toEqual([{ plan_id: plan.id, from_recipe: slot.recipeId, to_recipe: other, from_picked: false, day: slot.day, meal: slot.meal, source: "menu", price_delta: -1200 }]);
  (showToast as jest.Mock).mock.lastCall![1].onClick();
  expect(events("Swap Undone")).toHaveLength(1);
});

it("planNextWeek and repeatWeek → Next Week Planned with their mode", () => {
  setState({ profile, plan });
  planNextWeek(profile);
  repeatWeek(profile, getState().plan!);
  expect(events("Next Week Planned").map((p) => p.mode)).toEqual(["new", "repeat"]);
});

it("every week proposed says its dishes, unless they would tell an allergy or celiac disease", () => {
  const cooked = (p: typeof plan) => [...new Set(p.meals.filter((m) => !m.fromLeftovers).map((m) => m.recipeId))];
  const run = (home: Profile) => {
    mockTrack.mockClear();
    setState({ profile: home, plan });
    planNextWeek(home);
    const next = getState().plan!;
    regenerateWeek(home, next);
    saveEditedStep("dieta", { ...newDraft(), ...home, diet: "vegetariano", budgetTouched: true, storeTouched: true }, []);
    return [planGeneratedProps(plan, home, true, 0), events("Next Week Planned")[0], events("Week Rebuilt")[0], events("Onboarding Step Edited")[0]];
  };
  const [generated, , , edited] = run({ ...profile, avoidAllergens: [] });
  expect(generated).toMatchObject({ plan_id: plan.id, recipes: cooked(plan) });
  expect(edited.recipes).toEqual(cooked(getState().plan!));
  expect(events("Week Rebuilt")[0].recipes.length).toBeGreaterThan(0);
  expect(events("Next Week Planned")[0].recipes.length).toBeGreaterThan(0);
  for (const event of run({ ...profile, avoidAllergens: ["gluten"] })) {
    expect(event.plan_id).toBeTruthy();
    expect(event).not.toHaveProperty("recipes");
  }
});

it("Cart Sent To Store is first_for_plan only the first time for a week", () => {
  setState({ profile, plan });
  const props = { store: "dia" as const, method: "vtex_link" as const, lines: 30, added: 28, failed: 2, total: 50000 };
  expect(markSentToStore(props)).toBe(true);
  markSentToStore(props);
  expect(events("Cart Sent To Store").map((p) => p.first_for_plan)).toEqual([true, false]);
  expect(getState().tweaks.shoppedFor).toBe(plan.id);
});

it("a list copied first does not make the cart sent after it a repeat", () => {
  setState({ profile, plan });
  // «Copiar la lista» marks the week as shopped (markShopped), but no cart reached the store.
  markShopped();
  markSentToStore({ store: "jumbo", method: "vtex_link", lines: 30, added: 30, failed: 0, total: 50000 });
  expect(events("Cart Sent To Store").map((p) => p.first_for_plan)).toEqual([true]);
});

it("Store Fetch Failed carries the request's size and kind, once per store and kind every 10 minutes", async () => {
  mockResolve.mockImplementation(async (r: CartRequest) => {
    const { summarizeLines } = jest.requireActual("@/lib/cart");
    return { store: r.store, ...summarizeLines(r.store, r.lines.map((l) => ({ ingredientId: l.ingredientId, needed: l.needed, status: "error", estCost: 100 }))), fetchedAt: new Date().toISOString() };
  });
  resetCartCache();
  const req = { store: "dia" as const, lines: [{ ingredientId: "arroz", needed: 500 }, { ingredientId: "fideos", needed: 500 }] };
  await fetchCart(req, { force: true });
  await fetchCart(req, { force: true });
  expect(events("Store Fetch Failed")).toEqual([{ store: "dia", kind: "down", failed_lines: 2, lines: 2, background: false }]);
  jest.setSystemTime(Date.now() + FETCH_FAILED_EVERY_MS);
  await fetchCart(req, { force: true, background: true });
  expect(events("Store Fetch Failed")).toHaveLength(2);
  expect(events("Store Fetch Failed")[1]).toMatchObject({ background: true });
});

it("a failed comparison prefetch never hides the failure of the cart the person is looking at", async () => {
  mockResolve.mockImplementation(async (r: CartRequest) => {
    const { summarizeLines } = jest.requireActual("@/lib/cart");
    return { store: r.store, ...summarizeLines(r.store, r.lines.map((l) => ({ ingredientId: l.ingredientId, needed: l.needed, status: "error", estCost: 100 }))), fetchedAt: new Date().toISOString() };
  });
  resetCartCache();
  const req = { store: "vea" as const, lines: [{ ingredientId: "arroz", needed: 500 }] };
  await fetchCart(req, { force: true, background: true });
  await fetchCart(req, { force: true });
  expect(events("Store Fetch Failed").map((p) => p.background)).toEqual([true, false]);
});

it("a cart that finishes loading after a new week was planned counts for its own week", () => {
  const next = generatePlan(profile, catalog, { seed: 2, startDate: new Date(2026, 10, 23, 12) });
  setState({ profile, plan: next });
  // The old week's Coto load ends now: it was for `plan`, not for the week on screen.
  markSentToStore({ store: "coto", method: "coto_in_app", lines: 10, added: 10, failed: 0, total: null }, { planId: plan.id });
  // The first real cart of the new week is still a first.
  markSentToStore({ store: "coto", method: "coto_in_app", lines: 10, added: 10, failed: 0, total: null });
  expect(events("Cart Sent To Store").map((p) => p.first_for_plan)).toEqual([true, true]);
});
