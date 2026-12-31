// While the person is in the store's site, the cart behind keeps changing (prices that arrive, a refresh): the visit
// and what is asked after it are about what was taken there, not about the list as it is now.

import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "test-renderer";
import { hydrateAppState } from "@/lib/app-state";
import { storeMeta } from "@/lib/store-meta";
import type { StoreId } from "@/lib/types";
import type { DisplayLine } from "../model";
import { HandoffSheet } from "../sheets";
import type { StoreCartModal } from "../store-cart";

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));
jest.mock("react-native-safe-area-context", () => require("react-native-safe-area-context/jest/mock").default);
jest.mock("@/components/ui/icons", () => new Proxy({}, { get: (_, k) => (k === "__esModule" ? true : () => null) }));
jest.mock("expo-router", () => ({ router: { push: jest.fn() }, useIsFocused: () => true }));
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn() }));
jest.mock("expo-notifications", () => ({ getPermissionsAsync: jest.fn(async () => ({ granted: true })), IosAuthorizationStatus: { PROVISIONAL: 3, EPHEMERAL: 4 } }));
jest.mock("expo-image", () => ({ Image: () => null }));
jest.mock("@/lib/use-la-anonima", () => ({ useLaAnonimaReach: () => "sells" }));
const mockShopped = jest.fn((_: unknown) => true);
jest.mock("@/lib/app-state", () => ({ ...jest.requireActual("@/lib/app-state"), markShopped: (a: unknown) => mockShopped(a) }));
type Site = ComponentProps<typeof StoreCartModal>;
const mockSite: { current: Site | null } = { current: null };
jest.mock("../store-cart", () => {
  const { useEffect } = require("react");
  return {
    StoreCartModal: (props: Site) => {
      useEffect(() => {
        mockSite.current = props;
      });
      useEffect(() => () => void (mockSite.current = null), []);
      return null;
    },
  };
});

const line = (id: string, ok: boolean) => ({ ingredientId: id, name: id, resolved: { ingredientId: id, needed: 1, status: ok ? "ok" : "pending", ...(ok ? { product: { skuId: id, name: id } } : {}) } }) as unknown as DisplayLine;
const cart = (inCart: string[], waiting: string[]) => ({
  handoff: { kind: "list" as const, items: inCart.map((id) => ({ skuId: id, productId: id, sellerId: null, qty: 1, name: id })) as never[] },
  added: inCart.length,
  missing: waiting,
  lines: [...inCart.map((id) => line(id, true)), ...waiting.map((id) => line(id, false))],
  listText: "LISTA",
});

async function press(root: Root, label: string) {
  const host = root.container.queryAll((n) => n.props.accessibilityLabel === label && n.props.accessibilityRole === "button").at(-1);
  let fiber = host?.unstable_fiber ?? null;
  while (fiber && !(fiber.memoizedProps?.label === label && typeof fiber.memoizedProps.onPress === "function")) fiber = fiber.return;
  if (!fiber) throw new Error(`no «${label}»`);
  const onPress = fiber.memoizedProps.onPress as () => unknown;
  await act(async () => void (await onPress()));
}

it.each<[StoreId, string]>([["laanonima", "La Anónima"], ["coto", "Coto"]])("%s: the site stays open and the question names what didn't go, whatever arrives meanwhile", async (id, short) => {
  await hydrateAppState();
  mockShopped.mockClear();
  const root = createRoot();
  const show = (c: Omit<ReturnType<typeof cart>, "handoff"> & { handoff: ReturnType<typeof cart>["handoff"] | null }) => act(async () => root.render(<HandoffSheet open onClose={() => {}} store={storeMeta(id)} postalCode="8400" {...c} />));
  await show(cart(["arroz", "papa"], ["cebolla", "ajo"]));
  await press(root, `Abrir ${short} y cargar el carrito`);
  expect(mockSite.current).toMatchObject({ open: true });

  // The wait ends: the cart can't be taken for a moment, and then the other two are in.
  await show({ ...cart(["arroz", "papa"], ["cebolla", "ajo"]), handoff: null });
  expect(mockSite.current).toMatchObject({ open: true });
  await show(cart(["arroz", "papa", "cebolla", "ajo"], []));
  expect(mockSite.current!.items.map((i) => i.skuId)).toEqual(["arroz", "papa"]);

  await act(async () => mockSite.current!.onClose({ added: 2, failed: [], pending: [], remaining: [] }));
  await press(root, "Faltaron cosas");
  expect(mockShopped).toHaveBeenCalledWith(expect.objectContaining({ notBought: ["cebolla", "ajo"] }));
  expect(root.container.queryAll((n) => ["cebolla", "ajo"].includes(n.props.accessibilityLabel as string) && n.type === "Text")).toHaveLength(2);
  await act(async () => root.unmount());
});

it("a visit that loaded nothing lets go of its copy: what arrived meanwhile goes in the next one", async () => {
  await hydrateAppState();
  const root = createRoot();
  const show = (c: ReturnType<typeof cart>) => act(async () => root.render(<HandoffSheet open onClose={() => {}} store={storeMeta("laanonima")} postalCode="8400" {...c} />));
  await show(cart(["arroz"], ["papa"]));
  await press(root, "Abrir La Anónima y cargar el carrito");
  await show(cart(["arroz", "papa"], []));
  expect(mockSite.current!.items).toHaveLength(1);
  await act(async () => mockSite.current!.onClose({ added: 0, failed: [], pending: [], remaining: [] }));
  await press(root, "Abrir La Anónima y cargar el carrito");
  expect(mockSite.current!.items.map((i) => i.skuId)).toEqual(["arroz", "papa"]);
  await act(async () => root.unmount());
});
