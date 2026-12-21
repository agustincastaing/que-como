// A new week is served once: what creates a plan marks it, Semana's first render of that plan sets
// the days down and consumes the mark with one thud (none after armando, whose success haptic
// already said it). A swap lands with one thud of its own; its "Deshacer" ticks.

import { act } from "react";
import { createRoot } from "test-renderer";
import { landHaptic, tapHaptic } from "@/components/ui/haptics";
import { getState, resetAppStateForTests, setState } from "@/lib/app-state";
import { catalog } from "@/lib/catalog";
import { generatePlan } from "@/lib/planner";
import type { Profile } from "@/lib/types";
import { serveWeek, servingFor, showToast, takeServing } from "@/lib/ui-store";
import { applySwap, planNextWeek, regenerateWeek } from "../actions";
import { endFlight, startFlight, useFlight } from "@/features/table/flight";
import { useArrival, useServedWeek } from "../PlanScreen";

const mockFocus = { on: true };
jest.mock("react-native-worklets", () => ({}));
// The shared mock's builders are functions; a Keyframe is constructed (`new Keyframe(...)`).
jest.mock("react-native-reanimated", () => {
  const mock = require("../../../../jest/reanimated-mock");
  class Keyframe {
    duration = () => this;
    delay = () => this;
    reduceMotion = () => this;
  }
  return new Proxy(mock, { get: (t, k) => (k === "Keyframe" ? Keyframe : t[k]) });
});
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("expo-router", () => ({ router: { push: jest.fn(), navigate: jest.fn(), setParams: jest.fn() }, useLocalSearchParams: () => ({}), useIsFocused: () => mockFocus.on, Link: () => null }));
jest.mock("expo-notifications", () => ({}));
jest.mock("react-native-webview", () => ({ WebView: () => null }));
jest.mock("@/components/ui/haptics", () => ({ tapHaptic: jest.fn(), softHaptic: jest.fn(), landHaptic: jest.fn(), notifyHaptic: jest.fn() }));
jest.mock("@/lib/ui-store", () => ({ ...jest.requireActual("@/lib/ui-store"), showToast: jest.fn() }));

const profile: Profile = { adults: 2, kids: 0, budgetWeekly: 60000, diet: "omnivoro", avoidAllergens: [], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["cena"], days: 5, leftovers: false, store: "coto" };
const current = generatePlan(profile, catalog, { seed: 1, startDate: new Date(2026, 10, 2, 12) });

let served: boolean[] = [];
function Probe({ planId }: { planId: string }) {
  served.push(useServedWeek(planId));
  return null;
}
const roots: ReturnType<typeof createRoot>[] = [];
async function show(planId: string, root?: ReturnType<typeof createRoot>) {
  const r = root ?? createRoot();
  if (!root) roots.push(r);
  await act(async () => r.render(<Probe planId={planId} />));
  return r;
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 10, 5, 12), doNotFake: ["nextTick", "setImmediate"] });
  resetAppStateForTests();
  setState({ profile, plan: current });
  served = [];
  jest.mocked(landHaptic).mockClear();
  jest.mocked(tapHaptic).mockClear();
});
afterEach(async () => {
  for (const r of roots.splice(0)) await act(async () => r.unmount());
  jest.useRealTimers();
});

it("a plan nobody just created (launch, coming back to the tab) is not served", async () => {
  const root = await show(current.id);
  await show(current.id, root);
  expect(served.every((s) => !s)).toBe(true);
  expect(landHaptic).not.toHaveBeenCalled();
});

it("a rebuilt week is served once, with one thud; the next renders don't serve it again", async () => {
  regenerateWeek(profile, current);
  const plan = getState().plan!;
  expect(plan.id).not.toBe(current.id);
  const root = await show(plan.id);
  expect(served[0]).toBe(true);
  expect(landHaptic).toHaveBeenCalledTimes(1);
  // Consuming the mark re-renders once without it; so does anything after.
  expect(served.at(-1)).toBe(false);
  served = [];
  await show(plan.id, root);
  expect(served).toEqual([false]);
  expect(landHaptic).toHaveBeenCalledTimes(1);
});

it("the next week is marked when it's planned; a stale mark never serves a different plan", async () => {
  planNextWeek(profile);
  const next = getState().plan!;
  expect(servingFor(next.id)).toBeTruthy();
  await show(current.id);
  expect(served).toEqual([false]);
  expect(servingFor(next.id)).toBeTruthy();
});

it("armando's week is served quietly (its success haptic already said it)", async () => {
  serveWeek("plan-x", { quiet: true });
  await show("plan-x");
  expect(served[0]).toBe(true);
  expect(landHaptic).not.toHaveBeenCalled();
});

it("a swap lands with one thud and doesn't serve the week; «Deshacer» ticks", async () => {
  const cena = current.meals[0];
  const other = catalog.recipes.find((r) => r.id !== cena.recipeId)!;
  applySwap(current, cena.day, cena.meal, other.id);
  expect(landHaptic).toHaveBeenCalledTimes(1);
  expect(servingFor(getState().plan!.id)).toBeNull();
  jest.mocked(showToast).mock.lastCall![1]!.onClick();
  expect(tapHaptic).toHaveBeenCalledTimes(1);
  expect(landHaptic).toHaveBeenCalledTimes(1);
  expect(getState().plan).toBe(current);
});

describe("arriving from the table", () => {
  const flying: boolean[] = [];
  function Arrival() {
    useArrival(current, { tweaks: getState().tweaks });
    flying.push(!!useFlight());
    return null;
  }
  const arrive = async (root: ReturnType<typeof createRoot>) => act(async () => root.render(<Arrival />));
  beforeEach(() => {
    mockFocus.on = true;
    jest.mocked(showToast).mockClear();
    endFlight();
    // Consumed by useServedWeek in the screen.
    takeServing(current.id);
  });

  it("says once that the list is ready, after the plates have landed", async () => {
    serveWeek(current.id, { quiet: true });
    const root = createRoot();
    roots.push(root);
    await arrive(root);
    expect(showToast).not.toHaveBeenCalled();
    await act(async () => jest.advanceTimersByTime(2000));
    expect(jest.mocked(showToast).mock.calls.map(([m]) => m)).toEqual([expect.stringMatching(/^Tu lista ya está: \d+ productos\.$/)]);
    await act(async () => jest.advanceTimersByTime(10_000));
    expect(showToast).toHaveBeenCalledTimes(1);
  });

  it("says nothing on any other opening of the week", async () => {
    const root = createRoot();
    roots.push(root);
    await arrive(root);
    await act(async () => jest.advanceTimersByTime(5000));
    expect(showToast).not.toHaveBeenCalled();
  });

  it("leaving before that cancels it, and takes the plates off the screen", async () => {
    serveWeek(current.id, { quiet: true });
    startFlight([{ slot: "0-cena", recipeId: "locro", x: 0, y: 0, size: 60 }]);
    const root = createRoot();
    roots.push(root);
    await arrive(root);
    expect(flying.at(-1)).toBe(true);
    mockFocus.on = false;
    await arrive(root);
    expect(flying.at(-1)).toBe(false);
    await act(async () => jest.advanceTimersByTime(5000));
    expect(showToast).not.toHaveBeenCalled();
  });
});

it("the photos never stay hidden: a flight that nobody ends, ends", async () => {
  const up: boolean[] = [];
  function Watch() {
    up.push(!!useFlight());
    return null;
  }
  const root = createRoot();
  roots.push(root);
  startFlight([{ slot: "0-cena", recipeId: "locro", x: 0, y: 0, size: 60 }]);
  await act(async () => root.render(<Watch />));
  expect(up.at(-1)).toBe(true);
  await act(async () => jest.advanceTimersByTime(3000));
  expect(up.at(-1)).toBe(false);
});
