// When "Armando tu semana…" opens the plan, for store carts that take the time measured from
// this Mac (Coto 2.7 s, Carrefour 4.9 s) and the review's 3G estimates (12 s, 30 s), with the
// store answering its first line within a second. And when it fails: a store that answers
// nothing, or answers with most lines failed (offline, down).
// Fake timers; the price fetch is a timer. Also the before/after measurement for the PR.

import { act } from "react";
import { createRoot } from "test-renderer";
import { router } from "expo-router";
import { handPlan, handSeed, handStart } from "@/features/onboarding/draft";
import { getState, hydrateAppState, setState } from "@/lib/app-state";
import type { ResolvedLine } from "@/lib/cart";
import { answeredSince, fetchCart } from "@/lib/cart-client";
import { notifyHaptic, softHaptic } from "@/components/ui/haptics";
import { FINISH_HOLD_MS, LIFT_MS } from "@/features/plan/Generating";
import { catalog, recipesById } from "@/lib/catalog";
import { generatePlan, isEligible } from "@/lib/planner";
import type { Profile } from "@/lib/types";

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("expo-router", () => ({ router: { replace: jest.fn() }, Redirect: () => null, useIsFocused: () => true }));
jest.mock("@/components/ui/haptics", () => ({ tapHaptic: jest.fn(), softHaptic: jest.fn(), landHaptic: jest.fn(), notifyHaptic: jest.fn() }));
jest.mock("@/lib/cart-client", () => ({ ...jest.requireActual("@/lib/cart-client"), fetchCart: jest.fn(), answeredSince: jest.fn() }));

const profile: Profile = {
  adults: 2,
  kids: 1,
  budgetWeekly: 120000,
  diet: "omnivoro",
  avoidAllergens: [],
  dislikedProteins: [],
  dislikedIngredients: [],
  time: "normal",
  meals: ["almuerzo", "cena"],
  days: 7,
  leftovers: false,
  store: "coto",
};

const okLine = { ingredientId: "arroz", needed: 1, status: "ok" } as ResolvedLine;
const failedLine = { ingredientId: "arroz", needed: 1, status: "error" } as ResolvedLine;

/**
 * ms from mount until the plan opens (router.replace), or until the failure screen shows. The whole
 * cart takes `priceMs`; its first line lands after `firstLineMs` (never: Infinity).
 */
async function timeToPlan(priceMs: number, { firstLineMs = 800, lines = [okLine] }: { firstLineMs?: number; lines?: ResolvedLine[] } = {}) {
  jest.mocked(router.replace).mockClear();
  // A week already saved (the previous case's) would send a bare /armando to Semana instead.
  setState({ plan: null });
  const start = Date.now();
  jest.mocked(answeredSince).mockImplementation(() => (Date.now() - start >= firstLineMs ? 1 : 0));
  jest.mocked(fetchCart).mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({ lines } as never), priceMs)));
  const { Generating } = require("@/features/plan/Generating");
  const root = createRoot();
  await act(async () => root.render(<Generating />));
  let out: { opened?: number; failed?: number } = {};
  for (let t = 50; t <= 40_000 && !out.opened && !out.failed; t += 50) {
    await act(async () => {
      jest.advanceTimersByTime(50);
    });
    if (jest.mocked(router.replace).mock.calls.length) out = { opened: t };
    else if (JSON.stringify(root.container.toJSON()).includes("No pudimos traer los precios")) out = { failed: t };
  }
  await act(async () => root.unmount());
  return out;
}

beforeAll(async () => {
  await hydrateAppState();
  setState({ profile });
});
beforeEach(() => jest.useFakeTimers({ now: new Date(2026, 10, 2, 12) }));
afterEach(() => jest.useRealTimers());

const CASES = [2700, 4900, 12_000, 30_000];

it("opens the plan after at most ~3.5 s of waiting for prices, and never fails on a slow store", async () => {
  const results: Record<number, { opened?: number; failed?: number }> = {};
  for (const ms of CASES) {
    results[ms] = await timeToPlan(ms);
  }
  for (const ms of CASES) {
    expect(results[ms].failed).toBeUndefined();
    // Never faster than the 2.5 s minimum, never more than the 3.5 s price wait (+ one 50 ms step),
    // plus the beat the full line holds before the week opens.
    expect(results[ms].opened).toBeGreaterThanOrEqual(2500 + FINISH_HOLD_MS);
    expect(results[ms].opened).toBeLessThanOrEqual(Math.max(2500, Math.min(ms, 3500)) + FINISH_HOLD_MS + LIFT_MS + 100);
  }
});

it("fails (instead of opening a week without prices) when the store doesn't answer a single line, or is down", async () => {
  const silent = await timeToPlan(60_000, { firstLineMs: Infinity });
  expect(silent.opened).toBeUndefined();
  // ERROR_MS, give or take one 250 ms check.
  expect(silent.failed).toBeGreaterThanOrEqual(25_000);
  expect(silent.failed).toBeLessThanOrEqual(25_400);
  const down = await timeToPlan(1500, { lines: [failedLine, failedLine, okLine] });
  expect(down.opened).toBeUndefined();
  expect(down.failed).toBeLessThanOrEqual(1600);
});

it("opens the week at our estimates, without failing, when the store's prices have to wait", async () => {
  const waiting = { ...failedLine, status: "pending" as const, wait: { until: Date.now() + 600_000, blocked: true, seen: false } };
  const out = await timeToPlan(300, { firstLineMs: Infinity, lines: [waiting, waiting] });
  expect(out.failed).toBeUndefined();
  expect(out.opened).toBeLessThanOrEqual(2500 + FINISH_HOLD_MS + LIFT_MS + 100);
});

it("a week it plans itself lands with a few light notches, never a buzz, and the finish is one success haptic, held a beat before the week opens", async () => {
  jest.mocked(softHaptic).mockClear();
  jest.mocked(notifyHaptic).mockClear();
  const { opened } = await timeToPlan(2700);
  // Fourteen plates, felt only for the first ones.
  expect(jest.mocked(softHaptic).mock.calls.length).toBeGreaterThan(0);
  expect(jest.mocked(softHaptic).mock.calls.length).toBeLessThanOrEqual(5);
  expect(notifyHaptic).toHaveBeenCalledTimes(1);
  expect(notifyHaptic).toHaveBeenCalledWith("success");
  expect(opened).toBeGreaterThanOrEqual(2500 + FINISH_HOLD_MS);
});

it("opens the very week that was on the onboarding's table, and never one the household can't eat", async () => {
  const start = new Date(2026, 10, 2, 12);
  const table = generatePlan(profile, catalog, { seed: 99, startDate: start });
  const open = async (p: Profile) => {
    setState({ profile: p });
    handSeed(5);
    handStart(start);
    handPlan(table);
    await timeToPlan(2700);
    return getState().plan!;
  };
  expect((await open(profile)).meals).toEqual(table.meals);
  // An answer that changed after the table was drawn: that week is planned again.
  const banned = recipesById.get(table.meals[0].recipeId)!.ingredients[0].ingredientId;
  const strict = { ...profile, dislikedIngredients: [banned] };
  const plan = await open(strict);
  expect(plan.meals.every((m) => isEligible(recipesById.get(m.recipeId)!, strict))).toBe(true);
  setState({ profile });
});
