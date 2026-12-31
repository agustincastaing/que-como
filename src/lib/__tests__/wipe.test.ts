import { cotoPrivate } from "@/lib/coto-session";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getState, hydrateAppState, resetAppStateForTests, setState } from "@/lib/app-state";
import type { CartRequest } from "@/lib/cart";
import { fetchCart, knownLine, resetCartCache, type CartRequestBody } from "@/lib/cart-client";
import { EMPTY_STATE } from "@/lib/app-state-schema";
import { productBySku, rememberChosenProduct, type StoreProduct } from "@/lib/stores";
import { wipeAll } from "@/lib/wipe";

const mockDisable = jest.fn(async () => {
  // Like the real one: it writes the preference before cancelling.
  await AsyncStorage.setItem("que-como:reminders", "0");
});
jest.mock("@/lib/notifications", () => ({ disableReminders: () => mockDisable(), resetReminderSources: () => {} }));
// The theme module pulls in Reanimated; only the appearance reset matters here.
const mockSetAppearance = jest.fn(async (_pref: string) => {});
jest.mock("@/theme", () => ({ setAppearance: (pref: string) => mockSetAppearance(pref) }));

const mockResolve = jest.fn();
jest.mock("@/lib/cart", () => {
  const actual = jest.requireActual("@/lib/cart");
  return { ...actual, resolveCart: (req: unknown) => mockResolve(req) };
});

const ING = "arroz";
const req: CartRequestBody = { store: "coto", lines: [{ ingredientId: ING, needed: 500 }] };
const product = { store: "coto", productId: "p1", skuId: "sku-1", sellerId: null, ean: null, name: "Arroz 1 kg", brand: null, price: 1000, listPrice: 1000, unitPrice: 1000, unit: "kg", cartUnitSize: 1, weighable: false } as StoreProduct;

function answer(r: CartRequest) {
  const { summarizeLines } = jest.requireActual("@/lib/cart");
  return { store: r.store, ...summarizeLines(r.store, r.lines.map((l) => ({ ingredientId: l.ingredientId, needed: l.needed, status: "ok", product, qty: 1, cost: 1000 }))), fetchedAt: new Date().toISOString() };
}

beforeEach(async () => {
  resetAppStateForTests();
  resetCartCache();
  await AsyncStorage.clear();
  mockDisable.mockClear();
  mockResolve.mockReset();
  mockResolve.mockImplementation(async (r: CartRequest) => answer(r));
});

it("removes every que-como:* key, and only those", async () => {
  const keys = [
    "que-como:state",
    "que-como:v1",
    "que-como:backup:1761800000000",
    "que-como:draft",
    "que-como:carts",
    "que-como:carts:v2",
    "que-como:chosen-products",
    "que-como:reminders",
    "que-como:theme",
    "que-como:una-clave-del-futuro",
  ];
  for (const k of keys) await AsyncStorage.setItem(k, "x");
  await AsyncStorage.setItem("expo-otra-cosa", "y");

  await wipeAll();

  // Only the flag that keeps the next person out of the old Coto login (coto-session.ts) is written back.
  expect([...(await AsyncStorage.getAllKeys())].sort()).toEqual(["expo-otra-cosa", "que-como:coto-privado"]);
  expect(await cotoPrivate()).toBe(true);
  expect(mockDisable).toHaveBeenCalled();
  expect(mockSetAppearance).toHaveBeenCalledWith("system");
});

it("clears the in-memory state and caches", async () => {
  await hydrateAppState();
  setState({ store: "dia", tweaks: { pantry: { [ING]: { since: "2026-11-02" } }, productChoice: {}, qtyOverride: {}, extras: [{ id: "yerba", name: "Yerba", picked: false }] } });
  await fetchCart(req);
  rememberChosenProduct(product);
  expect(knownLine(req, ING)).toBeDefined();
  expect(productBySku("coto", "sku-1")).toBeDefined();

  await wipeAll();

  expect(getState()).toEqual(EMPTY_STATE);
  expect(knownLine(req, ING)).toBeUndefined();
  expect(productBySku("coto", "sku-1")).toBeUndefined();
  // Debounced writes queued before the wipe don't bring anything back.
  await new Promise((r) => setTimeout(r, 1000));
  expect(await AsyncStorage.getAllKeys()).toEqual(["que-como:coto-privado"]);
});

it("ignores a store answer that arrives after the wipe", async () => {
  let release!: () => void;
  mockResolve.mockImplementation((r: CartRequest) => new Promise((resolve) => (release = () => resolve(answer(r)))));
  const pending = fetchCart(req);
  await wipeAll();
  release();
  await pending;
  expect(knownLine(req, ING)).toBeUndefined();
  await new Promise((r) => setTimeout(r, 1000));
  expect(await AsyncStorage.getItem("que-como:carts:v2")).toBeNull();
});
