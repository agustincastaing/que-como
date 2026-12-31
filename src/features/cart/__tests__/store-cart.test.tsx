// Coto in the app, as far as the follow-up depends on it: what the browser reports when it closes
// partway («Salir igual», the login wall) and the handoff sheet asking about it inline: what's left
// to load comes first, and «Seguir cargando» opens Coto again with only that.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { act } from "react";
import { Alert, type AlertButton } from "react-native";
import { createRoot, type Root } from "test-renderer";
import { getState, hydrateAppState, resetAppStateForTests, setState } from "@/lib/app-state";
import { catalog } from "@/lib/catalog";
import { markCotoPrivate } from "@/lib/coto-session";
import { resetFollowUp } from "@/lib/handoff-followup";
import { generatePlan } from "@/lib/planner";
import { resetReminderOffer } from "@/lib/reminder-offer";
import { COTO_HOME, COTO_SITE } from "@/lib/stores/coto";
import { cencosudSite } from "@/lib/stores/cencosud";
import type { StoreCartItem } from "@/lib/stores/site";
import type { Profile } from "@/lib/types";
import { sentBefore, StoreCartModal, type StoreCartResult, storeCartResult } from "../store-cart";
import type { DisplayLine } from "../model";
import { HandoffSheet } from "../sheets";

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("expo-router", () => ({ router: { push: jest.fn(), navigate: jest.fn() }, useIsFocused: () => true }));
jest.mock("expo-notifications", () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: false })),
  IosAuthorizationStatus: { PROVISIONAL: 3, EPHEMERAL: 4 },
}));
jest.mock("expo-clipboard", () => ({ setStringAsync: async () => {} }));
const mockTrack = jest.fn();
jest.mock("@/lib/analytics", () => ({ ...jest.requireActual("@/lib/analytics"), track: (...a: unknown[]) => mockTrack(...a) }));
const steps = () => mockTrack.mock.calls.filter(([n]) => n === "Store Site Step").map(([, p]) => p.step);
jest.mock("@/lib/ui-store", () => ({ ...jest.requireActual("@/lib/ui-store"), showToast: () => {} }));
// The WebView: its props, and the scripts injected into it.
const mockWeb: { props: Record<string, (e: unknown) => void>; scripts: string[] } = { props: {}, scripts: [] };
jest.mock("react-native-webview", () => {
  const { forwardRef: fr, useImperativeHandle: uih } = require("react");
  return {
    WebView: fr((props: Record<string, (e: unknown) => void>, ref: unknown) => {
      mockWeb.props = props;
      uih(ref, () => ({ injectJavaScript: (s: string) => mockWeb.scripts.push(s), goBack: () => {}, reload: () => {} }));
      return null;
    }),
  };
});

const item = (n: string): StoreCartItem => ({ skuId: `sku-${n}`, productId: `p-${n}`, qty: 1, name: `Producto ${n}` });
const items = ["a", "b", "c", "d", "e"].map(item);

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function press(root: Root, label: string) {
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

/** Coto's page has loaded; start loading the list and report `done` of them tried. */
async function loadSome(root: Root, label: string, report: Record<string, unknown>) {
  await act(async () => mockWeb.props.onNavigationStateChange({ url: COTO_HOME, canGoBack: false, loading: false }));
  await press(root, label);
  const id = /var ID="([^"]+)"/.exec(mockWeb.scripts.at(-1) ?? "")![1];
  await act(async () => mockWeb.props.onMessage({ nativeEvent: { url: COTO_HOME, data: JSON.stringify({ qc: id, ...report }) } }));
}

let alerts: AlertButton[][] = [];
beforeEach(async () => {
  await AsyncStorage.clear();
  mockWeb.props = {};
  mockWeb.scripts = [];
  mockTrack.mockClear();
  alerts = [];
  jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => void alerts.push(buttons ?? []));
});
afterEach(() => jest.restoreAllMocks());

describe("what Coto reports when it closes", () => {
  it("storeCartResult: what was never tried, by name and as items to resume", () => {
    expect(storeCartResult(items, 2, 1, ["Producto b"])).toEqual({ added: 1, failed: ["Producto b"], pending: ["Producto c", "Producto d", "Producto e"], remaining: items.slice(2) });
    expect(storeCartResult(items, 5, 5, [])).toMatchObject({ pending: [], remaining: [] });
  });

  it("sentBefore: resuming never takes out what this same list already put in", () => {
    // Last week's load put in a and z; today's list stopped after its first two items (a, b).
    const sent = { [items[0].skuId]: 2, z: 1 };
    expect(sentBefore(sent, items, 2)).toEqual({ z: 1 });
    expect(sentBefore(sent, items, 0)).toEqual(sent);
  });

  async function open() {
    const closed: StoreCartResult[] = [];
    const root = createRoot();
    await act(async () => root.render(<StoreCartModal site={COTO_SITE} open items={items} onClose={(r) => closed.push(r)} />));
    await settle();
    return { root, closed };
  }

  it("«Salir igual» mid-load: what went in, what failed, and the products never tried", async () => {
    const { root, closed } = await open();
    await loadSome(root, "Cargar 5 productos", { type: "progress", done: 2, total: 5, added: 1, failed: ["Producto b"] });
    await press(root, "Cerrar Coto");
    expect(closed).toEqual([]);
    const leave = alerts[0].find((b) => b.text === "Salir igual")!;
    await act(async () => leave.onPress?.());
    expect(closed).toEqual([{ added: 1, failed: ["Producto b"], pending: ["Producto c", "Producto d", "Producto e"], remaining: items.slice(2) }]);
    act(() => root.unmount());
  });

  it("stopped by the login wall, then closed: from where it stopped", async () => {
    const { root, closed } = await open();
    await loadSome(root, "Cargar 5 productos", { type: "login", at: 3, added: 3, failed: [] });
    await press(root, "Cerrar Coto");
    expect(alerts).toEqual([]);
    expect(closed).toEqual([{ added: 3, failed: [], pending: ["Producto d", "Producto e"], remaining: items.slice(3) }]);
    expect(steps()).toEqual(["opened", "load_tapped", "login_required", "closed"]);
    act(() => root.unmount());
  });

  it.each([
    [2, "loaded"],
    [0, "nothing_added"],
  ])("a load that ends with %i added says «%s»", async (added, step) => {
    const { root } = await open();
    await loadSome(root, "Cargar 5 productos", { type: "done", total: 5, added, failed: items.slice(added).map((i) => i.name) });
    expect(steps()).toEqual(["opened", "load_tapped", step]);
    act(() => root.unmount());
  });

  it("tells a site that never came from one where nobody signed in", async () => {
    const load = async (status?: number) => {
      const { root } = await open();
      mockTrack.mockClear();
      const at = { nativeEvent: { url: COTO_HOME } };
      await act(async () => mockWeb.props.onLoadStart(at));
      if (status) await act(async () => mockWeb.props.onHttpError({ nativeEvent: { url: COTO_HOME, statusCode: status } }));
      await act(async () => mockWeb.props.onLoadEnd(at));
      if (!status) {
        const id = /var ID="([^"]+)"/.exec(mockWeb.scripts.at(-1) ?? "")![1];
        await act(async () => mockWeb.props.onMessage({ nativeEvent: { url: COTO_HOME, data: JSON.stringify({ qc: id, type: "session", loggedIn: false }) } }));
      }
      await press(root, "Cerrar Coto");
      act(() => root.unmount());
      return steps();
    };
    expect(await load()).toEqual(["page_loaded", "signed_out", "closed"]);
    expect(await load(403)).toEqual(["page_failed", "closed"]);
    expect(await load(503)).toEqual(["page_failed", "closed"]);
  });

  it("says how far a visit got, step by step: closed without trying, or a page that never came", async () => {
    const { root } = await open();
    expect(steps()).toEqual(["opened"]);
    await act(async () => mockWeb.props.onError({}));
    await act(async () => mockWeb.props.onError({}));
    await press(root, "Cerrar Coto");
    expect(steps()).toEqual(["opened", "page_failed", "closed"]);
    act(() => root.unmount());
  });
});

describe("Jumbo, Disco and Vea", () => {
  const site = cencosudSite("jumbo");
  async function open(list = items) {
    const closed: StoreCartResult[] = [];
    const root = createRoot();
    await act(async () => root.render(<StoreCartModal site={site} open items={list} onClose={(r) => closed.push(r)} />));
    await settle();
    return { root, closed };
  }
  const report = async (m: Record<string, unknown>) => {
    const id = /var ID="([^"]+)"/.exec(mockWeb.scripts.findLast((s) => s.includes("var ID=")) ?? "")![1];
    await act(async () => mockWeb.props.onMessage({ nativeEvent: { url: site.home, data: JSON.stringify({ qc: id, ...m }) } }));
  };

  it("loads without an account, shows the cart by reloading the page, and can load it again", async () => {
    const { root, closed } = await open();
    await act(async () => mockWeb.props.onNavigationStateChange({ url: site.home, canGoBack: false, loading: false }));
    await press(root, "Cargar 5 productos");
    expect(mockWeb.scripts.at(-1)).toContain("/api/checkout/pub/orderForm");
    await report({ type: "done", added: 4, total: 5, failed: ["Producto b"] });
    expect(mockWeb.scripts.at(-1)).toContain("location.reload()");
    // The login may come back with an empty cart. A second load that fails takes nothing away from the first.
    await press(root, "Cargar de nuevo");
    await report({ type: "error" });
    await press(root, "Cargar 5 productos");
    await report({ type: "done", added: 5, total: 5, failed: [] });
    await press(root, "Listo");
    expect(closed).toEqual([{ added: 5, failed: [], pending: [], remaining: [] }]);
    act(() => root.unmount());
  });

  it("«Ver el carrito» leaves the screen to the store's cart: our bar keeps only its two ways out", async () => {
    const { root, closed } = await open();
    await act(async () => mockWeb.props.onNavigationStateChange({ url: site.home, canGoBack: false, loading: false }));
    await press(root, "Cargar 5 productos");
    await report({ type: "done", added: 5, total: 5, failed: [] });
    // Not while the page reloads with the cart: the tap would be lost on the page that is leaving.
    const see = () => root.container.queryAll((n) => n.props.accessibilityLabel === "Ver el carrito" && n.props.accessibilityRole === "button")[0];
    await act(async () => mockWeb.props.onLoadStart({ nativeEvent: {} }));
    expect(see().props.accessibilityState.disabled).toBe(true);
    await act(async () => mockWeb.props.onLoadEnd({ nativeEvent: { url: site.home } }));
    expect(see().props.accessibilityState.disabled).toBe(false);
    await press(root, "Ver el carrito");
    expect(mockWeb.scripts.at(-1)).not.toContain("minicart");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 450));
    });
    expect(mockWeb.scripts.at(-1)).toContain("minicart");
    expect(JSON.stringify(root.container.toJSON())).not.toContain("Agregamos 5 de 5");
    // And there is a way back to the rest of it.
    await press(root, "Más opciones");
    expect(JSON.stringify(root.container.toJSON())).toContain("Agregamos 5 de 5");
    await press(root, "Listo");
    expect(closed).toEqual([{ added: 5, failed: [], pending: [], remaining: [] }]);
    act(() => root.unmount());
  });

  it("the private session, whose cart ends with the screen, says to pay before closing it", async () => {
    await markCotoPrivate();
    const { root } = await open();
    await act(async () => mockWeb.props.onNavigationStateChange({ url: site.home, canGoBack: false, loading: false }));
    await press(root, "Cargar 5 productos");
    await report({ type: "done", added: 5, total: 5, failed: [] });
    expect(JSON.stringify(root.container.toJSON())).toContain("se pierde si cerrás esta pantalla");
    act(() => root.unmount());
  });

  it("on the store's checkout, loading goes back to its main site first", async () => {
    const { root } = await open();
    await act(async () => mockWeb.props.onNavigationStateChange({ url: "https://checkout.jumbo.com.ar/", canGoBack: true, loading: false }));
    await press(root, "Cargar 5 productos");
    expect(mockWeb.scripts.at(-1)).toBe('location.href="https://www.jumbo.com.ar/";true;');
    act(() => root.unmount());
  });

  it("a cart that failed to load says so and loads nothing", async () => {
    const { root, closed } = await open();
    await act(async () => mockWeb.props.onNavigationStateChange({ url: site.home, canGoBack: false, loading: false }));
    await press(root, "Cargar 5 productos");
    await report({ type: "error" });
    await press(root, "Cerrar Jumbo");
    expect(closed).toEqual([{ added: 0, failed: [], pending: items.map((i) => i.name), remaining: items }]);
    act(() => root.unmount());
  });
});

// Simulator 2026-12-09: after «Atrás» in Coto the button stayed off until a reload.
it("a page that ended its load doesn't go back to loading because of the event that closes it", async () => {
  const root = createRoot();
  await act(async () => root.render(<StoreCartModal site={COTO_SITE} open items={items} onClose={() => {}} />));
  await settle();
  const page = { url: COTO_HOME, canGoBack: false, loading: true };
  await act(async () => mockWeb.props.onLoadStart({ nativeEvent: page }));
  await act(async () => mockWeb.props.onLoadEnd({ nativeEvent: page }));
  await act(async () => mockWeb.props.onNavigationStateChange(page));
  const button = root.container.queryAll((n) => n.props.accessibilityLabel === "Cargar 5 productos" && n.props.accessibilityRole === "button")[0];
  expect(button.props.accessibilityState?.disabled).not.toBe(true);
  act(() => root.unmount());
});

describe("the handoff sheet after Coto", () => {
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
    store: "coto",
  };
  const okLine = (ingredientId: string, name: string) => ({ ingredientId, resolved: { ingredientId, needed: 1, status: "ok", product: { name } } }) as unknown as DisplayLine;
  const lines = [okLine("arroz", "Producto a"), okLine("polenta", "Producto c"), okLine("lentejas", "Producto d"), okLine("cebolla", "Producto e"), okLine("papa", "Producto b")];

  beforeEach(async () => {
    resetAppStateForTests();
    await hydrateAppState();
    setState({ profile, plan: generatePlan(profile, catalog, { seed: 7, startDate: new Date(2026, 10, 2) }) });
    resetReminderOffer();
    resetFollowUp();
  });

  async function sheet() {
    let closed = 0;
    const root = createRoot();
    const store = { id: "coto", name: "Coto Digital" } as never;
    await act(async () =>
      root.render(<HandoffSheet open onClose={() => closed++} store={store} handoff={{ kind: "list", items }} added={5} missing={[]} lines={lines} listText="LISTA" />),
    );
    await settle();
    return { root, closed: () => closed };
  }
  const texts = (root: Root) => root.container.queryAll((n) => typeof n.props.accessibilityLabel === "string").map((n) => n.props.accessibilityLabel as string);

  it("a load cut short opens on what's left, not «¿Llegó todo?»; «Seguir cargando» reopens Coto with only that", async () => {
    const { root } = await sheet();
    await press(root, "Abrir Coto y cargar el carrito");
    await loadSome(root, "Cargar 5 productos", { type: "progress", done: 2, total: 5, added: 1, failed: ["Producto b"] });
    await press(root, "Cerrar Coto");
    await act(async () => alerts[0].find((b) => b.text === "Salir igual")!.onPress?.());
    await settle();
    expect(texts(root)).toEqual(expect.arrayContaining(["Seguir cargando", "Producto c", "Producto d", "Producto e", "Producto b"]));
    expect(texts(root)).not.toContain("Sí, ya está");

    await press(root, "Seguir cargando");
    // Only the three never tried: the first two would go in twice.
    await loadSome(root, "Cargar 3 productos", { type: "done", added: 3, total: 3, failed: [] });
    await press(root, "Listo");
    await settle();
    expect(texts(root)).toContain("Sí, ya está");
    act(() => root.unmount());
  });

  it("«Faltaron cosas» after a partial load keeps Coto's failures out of next week's pantry", async () => {
    const { root } = await sheet();
    await press(root, "Abrir Coto y cargar el carrito");
    await loadSome(root, "Cargar 5 productos", { type: "done", added: 4, total: 5, failed: ["Producto b"] });
    await press(root, "Listo");
    await press(root, "Faltaron cosas");
    expect(getState().tweaks).toMatchObject({ shoppedFor: getState().plan!.id, notBought: ["papa"] });
    act(() => root.unmount());
  });
});
