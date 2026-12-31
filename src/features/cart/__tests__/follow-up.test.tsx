// «¿Llegó todo al carrito?»: «Sí, ya está» notes the week as bought and offers the reminders the
// first time (in the same sheet); «Faltaron cosas» shows what didn't go in and copies it.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { act } from "react";
import { createRoot, type Root } from "test-renderer";
import { getState, hydrateAppState, resetAppStateForTests, setState } from "@/lib/app-state";
import { catalog } from "@/lib/catalog";
import { generatePlan } from "@/lib/planner";
import { currentFollowUp, onAppStateChange, resetFollowUp, startHandoff } from "@/lib/handoff-followup";
import { resetReminderOffer } from "@/lib/reminder-offer";
import type { Profile } from "@/lib/types";
import { BOUGHT, FollowUpSheet, type FollowUpView, productIngredients, useFollowUp } from "../FollowUp";

const mockCopied: string[] = [];
const mockToasts: string[] = [];
const mockPerm = { current: { granted: false, canAskAgain: true } };
jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
const mockFocused = { current: true };
jest.mock("expo-router", () => ({ router: { push: jest.fn(), navigate: jest.fn() }, useIsFocused: () => mockFocused.current }));
jest.mock("expo-clipboard", () => ({ setStringAsync: async (t: string) => void mockCopied.push(t) }));
jest.mock("expo-notifications", () => ({
  getPermissionsAsync: jest.fn(async () => mockPerm.current),
  requestPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  IosAuthorizationStatus: { PROVISIONAL: 3, EPHEMERAL: 4 },
}));
jest.mock("@/lib/ui-store", () => ({ ...jest.requireActual("@/lib/ui-store"), showToast: (m: string) => void mockToasts.push(m) }));

const profile: Profile = {
  adults: 2,
  kids: 0,
  budgetWeekly: 90000,
  diet: "omnivoro",
  avoidAllergens: [],
  dislikedProteins: [],
  dislikedIngredients: [],
  time: "normal",
  meals: ["cena"],
  days: 5,
  leftovers: false,
  store: "carrefour",
};

let done = 0;
let later = 0;
let resumed = 0;
type View = FollowUpView;
let view: View | null = null;
const seeView = (v: View) => {
  view = v;
};
interface ProbeProps {
  missing: string[];
  missingIds?: string[];
  left?: string[];
  planId?: string;
  resume?: boolean;
  onView: (v: View) => void;
}
function Probe({ missing, missingIds, left, planId, resume, onView }: ProbeProps) {
  const fu = useFollowUp({
    id: 1,
    handoff: { short: "Carrefour", missing, missingIds, left, listText: "LISTA ENTERA", planId },
    onDone: () => done++,
    onLater: () => later++,
    onResume: resume ? () => resumed++ : undefined,
    active: true,
  });
  onView(fu);
  return (
    <>
      {fu.body}
      {fu.footer}
    </>
  );
}

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function mount(missing: string[] = [], more: Omit<ProbeProps, "missing" | "onView"> = {}) {
  const root = createRoot();
  await act(async () => root.render(<Probe missing={missing} {...more} onView={seeView} />));
  await settle();
  return root;
}

async function press(root: Root, label: string) {
  // The host view of the Button, then up to the Button itself (its `onPress`).
  const host = root.container.queryAll((n) => n.props.accessibilityLabel === label && n.props.accessibilityRole === "button")[0];
  let fiber = host?.unstable_fiber ?? null;
  while (fiber && !(fiber.memoizedProps?.label === label && typeof fiber.memoizedProps.onPress === "function")) fiber = fiber.return;
  if (!fiber) throw new Error(`no «${label}»`);
  const onPress = fiber.memoizedProps.onPress as () => unknown;
  await act(async () => {
    await onPress();
  });
  await settle();
}

beforeEach(async () => {
  await AsyncStorage.clear();
  resetAppStateForTests();
  await hydrateAppState();
  setState({ profile, plan: generatePlan(profile, catalog, { seed: 7, startDate: new Date(2026, 10, 2) }) });
  resetReminderOffer();
  mockPerm.current = { granted: false, canAskAgain: true };
  mockCopied.length = 0;
  mockToasts.length = 0;
  done = 0;
  later = 0;
  resumed = 0;
  mockFocused.current = true;
  resetFollowUp();
});

it("asks first", async () => {
  const root = await mount();
  expect(view?.title).toBe("¿Llegó todo al carrito de Carrefour?");
  act(() => root.unmount());
});

it("«Sí, ya está» marks the week bought and offers the reminders, the first time", async () => {
  const root = await mount();
  await press(root, "Sí, ya está");
  expect(getState().tweaks.shoppedFor).toBe(getState().plan!.id);
  expect(view?.title).toBe("¿Te avisamos durante la semana?");
  expect(done).toBe(0);
  await press(root, "Ahora no");
  expect(done).toBe(1);
  act(() => root.unmount());
});

it("«Sí, ya está» just closes when the reminders can't be offered (permission denied)", async () => {
  mockPerm.current = { granted: false, canAskAgain: false };
  const root = await mount();
  await press(root, "Sí, ya está");
  expect(done).toBe(1);
  expect(mockToasts.at(-1)).toMatch(/despensa/);
  act(() => root.unmount());
});

it("after «Ahora no», a later «Sí, ya está» doesn't offer again", async () => {
  const first = await mount();
  await press(first, "Sí, ya está");
  await press(first, "Ahora no");
  act(() => first.unmount());
  done = 0;
  const again = await mount();
  await press(again, "Sí, ya está");
  expect(done).toBe(1);
  act(() => again.unmount());
});

it("«Faltaron cosas» lists what didn't go in and copies only that", async () => {
  const root = await mount(["Polenta", "Merluza"]);
  await press(root, "Faltaron cosas");
  expect(view?.title).toBe("Lo que falta buscar");
  await press(root, "Copiar lo que falta");
  expect(mockCopied).toEqual(["Falta en Carrefour:\n• Polenta\n• Merluza"]);
  expect(done).toBe(1);
  act(() => root.unmount());
});

it("«Faltaron cosas» without known missing copies the whole list", async () => {
  const root = await mount();
  await press(root, "Faltaron cosas");
  await press(root, "Copiar la lista");
  expect(mockCopied).toEqual(["LISTA ENTERA"]);
  act(() => root.unmount());
});

it("«Sí, ya está» for a week planned again since: nothing marked, nothing promised about the pantry", async () => {
  mockPerm.current = { granted: false, canAskAgain: false };
  const root = await mount([], { planId: "otro-plan" });
  await press(root, "Sí, ya está");
  expect(getState().tweaks.shoppedFor).toBeUndefined();
  expect(mockToasts.at(-1)).toBe("Listo.");
  act(() => root.unmount());
});

it("«Sí, ya está» for the week of the handoff promises the pantry, and keeps what never reached the cart out of it", async () => {
  mockPerm.current = { granted: false, canAskAgain: false };
  const plan = getState().plan!;
  const root = await mount(["Polenta"], { planId: plan.id, missingIds: ["polenta"] });
  await press(root, "Sí, ya está");
  expect(getState().tweaks).toMatchObject({ shoppedFor: plan.id, notBought: ["polenta"] });
  expect(mockToasts.at(-1)).toBe(BOUGHT);
  act(() => root.unmount());
});

it("«Faltaron cosas» notes what never reached the cart, so its packs don't count as leftovers", async () => {
  const plan = getState().plan!;
  const root = await mount(["Polenta", "Merluza"], { planId: plan.id, missingIds: ["polenta", "merluza"] });
  await press(root, "Faltaron cosas");
  expect(getState().tweaks).toMatchObject({ shoppedFor: plan.id, notBought: ["polenta", "merluza"] });
  act(() => root.unmount());
});

it("«Después lo veo» and closing the sheet while asking put it off; once answered, closing is done", async () => {
  const root = await mount();
  await press(root, "Después lo veo");
  expect(later).toBe(1);
  act(() => view!.dismiss());
  expect(later).toBe(2);
  await press(root, "Faltaron cosas");
  act(() => view!.dismiss());
  expect(later).toBe(2);
  expect(done).toBe(1);
  act(() => root.unmount());
});

describe("Coto stopped partway", () => {
  it("skips «¿Llegó todo?» and opens on what's left to load, plus what didn't go in", async () => {
    const root = await mount(["Polenta", "Arroz", "Fideos"], { left: ["Arroz", "Fideos"], resume: true });
    expect(view?.title).toBe("Faltan 2 por cargar");
    const text = root.container.queryAll((n) => typeof n.props.accessibilityLabel === "string").map((n) => n.props.accessibilityLabel);
    expect(text).toEqual(expect.arrayContaining(["Arroz", "Fideos", "Polenta"]));
    await press(root, "Seguir cargando");
    expect(resumed).toBe(1);
    act(() => root.unmount());
  });

  it("copies everything that's missing and notes the week, minus those", async () => {
    const plan = getState().plan!;
    const root = await mount(["Polenta", "Arroz"], { left: ["Arroz"], planId: plan.id, missingIds: ["polenta", "arroz"] });
    expect(view?.title).toBe("Falta 1 por cargar");
    await press(root, "Copiar lo que falta");
    expect(mockCopied).toEqual(["Falta en Carrefour:\n• Polenta\n• Arroz"]);
    expect(getState().tweaks).toMatchObject({ shoppedFor: plan.id, notBought: ["polenta", "arroz"] });
    expect(done).toBe(1);
    act(() => root.unmount());
  });
});

it("productIngredients maps Coto's product names back to the cart's ingredients", () => {
  const ok = (ingredientId: string, name: string) => ({ ingredientId, resolved: { ingredientId, needed: 1, status: "ok" as const, product: { name } as never } });
  const lines = [ok("arroz", "Arroz Gallo 1 kg"), ok("polenta", "Polenta Presto"), { ingredientId: "merluza", resolved: { ingredientId: "merluza", needed: 1, status: "not-found" as const } }];
  expect(productIngredients(lines, ["Polenta Presto", "Otra cosa"])).toEqual(["polenta"]);
});

describe("FollowUpSheet", () => {
  // The sheet's Modal renders its content only while visible (the jest mock of Modal).
  const sheetOpen = (root: Root) => root.container.queryAll((n) => n.props.accessibilityLabel === "Sí, ya está").length > 0;
  const ask = () => {
    startHandoff({ short: "Carrefour", missing: [], listText: "L" }, Date.now() - 10 * 60_000);
    onAppStateChange("background");
    onAppStateChange("active");
  };

  it("waits for Compras to be in view (a notification may have opened a recipe)", async () => {
    mockFocused.current = false;
    const root = createRoot();
    await act(async () => root.render(<FollowUpSheet />));
    await act(async () => ask());
    expect(currentFollowUp()).not.toBeNull();
    expect(sheetOpen(root)).toBe(false);
    mockFocused.current = true;
    await act(async () => root.render(<FollowUpSheet />));
    expect(sheetOpen(root)).toBe(true);
    act(() => root.unmount());
  });
});
