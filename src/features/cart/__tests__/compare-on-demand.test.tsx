// «Cambiar de súper» › Comparar: a store asked for is compared and its row follows its cart to a total
// or to a failure, never «Comparando…» with nothing on its way. Runs the hooks as the Release build
// compiles them (React Compiler, see jest.config.js): with Coto as the store, a row stayed at
// «Comparando… 0 de 20» for minutes because useCart's state never saw the store's answers.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { act } from "react";
import { createRoot } from "test-renderer";
import { ComparePrefetch } from "@/features/cart/ComparePrefetch";
import { type CompareRow, useComparison } from "@/features/cart/useComparison";
import { type AppState, getState, hydrateAppState, setState, useAppState } from "@/lib/app-state";
import { buildRequest, FRESH_TTL, requestKey, resetCartCache, restoreCarts, useCart } from "@/lib/cart-client";
import { catalog } from "@/lib/catalog";
import { generatePlan } from "@/lib/planner";
import { STORAGE_KEYS } from "@/lib/storage";
import type { Profile, StoreId } from "@/lib/types";
import { askCompare, clearCompareAsked } from "@/lib/ui-store";
import appJson from "../../../../app.json";

// React Native has it; jest's environment doesn't.
const g = globalThis as unknown as { requestIdleCallback?: (cb: () => void) => number; cancelIdleCallback?: (h: number) => void };
g.requestIdleCallback ??= (cb) => setTimeout(cb, 0) as unknown as number;
g.cancelIdleCallback ??= (h) => clearTimeout(h);

type Req = { store: string; lines: { ingredientId: string; needed: number }[] };
type Opts = { onLine?: (line: unknown, index: number) => void };
const mockCalls: string[] = [];
/** How each store answers: one line every 100 ms ("ok"), only once the test releases it ("held"), or never. */
const mockMode: Record<string, "ok" | "held" | "never"> = {};
/** What each product costs per store (default: Coto 100, the rest 130). */
const mockCost: Record<string, number> = {};
/** Ingredients a store doesn't have. */
const mockNotFound: Record<string, string[]> = {};
/** Ingredients a store fails on (a store error line: our estimate in the total). */
const mockFailed: Record<string, string[]> = {};
let mockRelease: (() => void) | null = null;

jest.mock("@/lib/cart", () => {
  const actual = jest.requireActual("@/lib/cart");
  const line = (store: string, l: Req["lines"][number]) =>
    mockFailed[store]?.includes(l.ingredientId)
      ? { ingredientId: l.ingredientId, needed: l.needed, status: "error", estCost: 100 }
      : mockNotFound[store]?.includes(l.ingredientId)
      ? { ingredientId: l.ingredientId, needed: l.needed, status: "not-found", estCost: 100 }
      : {
          ingredientId: l.ingredientId,
          needed: l.needed,
          status: "ok",
          product: { store, skuId: `${store}-${l.ingredientId}`, productId: l.ingredientId, name: l.ingredientId, price: 100, listPrice: 100, image: null },
          qty: 1,
          cost: mockCost[store] ?? (store === "coto" ? 100 : 130),
        };
  const answer = async (req: Req, opts: Opts) => {
    const lines = req.lines.map((l) => line(req.store, l));
    for (let i = 0; i < lines.length; i++) {
      await new Promise((r) => setTimeout(r, 100));
      opts.onLine?.(lines[i], i);
    }
    return { store: req.store, ...actual.summarizeLines(req.store, lines), fetchedAt: new Date().toISOString() };
  };
  return {
    ...actual,
    resolveCart: (req: Req, opts: Opts = {}) => {
      mockCalls.push(req.store);
      const mode = mockMode[req.store] ?? "ok";
      if (mode === "never") return new Promise(() => {});
      if (mode === "held") return new Promise((r) => (mockRelease = () => r(answer(req, opts))));
      return answer(req, opts);
    },
  };
});

const profile: Profile = { adults: 2, kids: 0, budgetWeekly: 120000, diet: "omnivoro", avoidAllergens: ["gluten"], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["cena"], days: 5, leftovers: false, store: "coto" };
const plan = generatePlan(profile, catalog, { seed: 3, startDate: new Date(2026, 10, 2) });

type Shown = { rows: CompareRow[]; summary: string | undefined; status: string; cheapest: StoreId | null };
/** What the last render of Compras showed. */
const mockShown = new Map<"last", Shown>();
const shown = () => mockShown.get("last")!;
const row = (id: string) => shown().rows.find((r) => r.meta.id === id)!.state;

/** Compras: the list and the comparison, as CartView builds them. */
function Compras() {
  const app = useAppState() as AppState;
  const cart = useCart(app);
  const cmp = useComparison(app, cart);
  mockShown.set("last", { rows: cmp.rows, summary: cmp.summary?.text, status: cart.status, cheapest: cmp.cheapest });
  return null;
}

async function advance(ms: number) {
  for (let t = 0; t < ms; t += 100) await act(async () => jest.advanceTimersByTimeAsync(100));
}

let root: ReturnType<typeof createRoot> | null = null;
beforeEach(async () => {
  // Noon in Argentina: an answer from an hour ago is after this morning's repricing (cart-client).
  jest.useFakeTimers({ now: Date.UTC(2027, 0, 15, 15) });
  resetCartCache();
  clearCompareAsked();
  mockCalls.length = 0;
  for (const m of [mockMode, mockCost, mockNotFound, mockFailed]) for (const k of Object.keys(m)) delete m[k];
  await AsyncStorage.clear();
  await hydrateAppState();
  setState({ profile, plan, store: "coto" });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  jest.useRealTimers();
});

/** Lines a previous session saved for `store`, answered `ageMs` ago (as cart-client persists them). */
async function saveLines(store: StoreId, ageMs: number) {
  const req = buildRequest(getState(), store)!;
  const ctx = JSON.stringify(JSON.parse(requestKey(req)).slice(0, 3));
  const amount = (id: string, needed: number) => (catalog.ingredients.get(id)?.pack.unit === "u" ? Math.round(needed * 100) / 100 : Math.round(needed));
  const saved = req.lines.map((l) => [
    JSON.stringify([ctx, l.ingredientId, amount(l.ingredientId, l.needed), ""]),
    Date.now() - ageMs,
    { ingredientId: l.ingredientId, needed: l.needed, status: "ok", product: { skuId: `old-${l.ingredientId}`, name: l.ingredientId, price: 50 }, qty: 1, cost: 50 },
  ]);
  await AsyncStorage.setItem(STORAGE_KEYS.carts, JSON.stringify(saved));
  await act(async () => restoreCarts());
}

async function open() {
  root = createRoot();
  await act(async () =>
    root!.render(
      <>
        <ComparePrefetch />
        <Compras />
      </>,
    ),
  );
}

it("runs the hooks the way the Release build compiles them", () => {
  // app.json has experiments.reactCompiler on: the hook carries the compiler's memo cache.
  expect(appJson.expo.experiments.reactCompiler).toBe(true);
  expect(String(useCart)).toMatch(/compilerRuntime|_c\(/);
});

it("a store asked for once Coto's list is in is compared, and its row ends with its total", async () => {
  await open();
  await advance(15_000);
  expect(shown().status).toBe("ok");
  expect([row("dia").kind, row("carrefour").kind, row("jumbo").kind]).toEqual(["priced", "priced", "idle"]);
  expect(shown().summary).toMatch(/^El más barato de 3/);

  await act(async () => askCompare("jumbo"));
  await advance(500);
  expect(mockCalls.filter((s) => s === "jumbo")).toHaveLength(1);
  // It counts up as the store answers.
  expect(row("jumbo")).toMatchObject({ kind: "loading" });
  expect((row("jumbo") as { done: number }).done).toBeGreaterThan(0);
  await advance(5_000);
  expect(row("jumbo").kind).toBe("priced");
  expect(shown().summary).toMatch(/^El más barato de 4/);
});

it("nothing is asked of La Anónima in the background, only when the person compares it", async () => {
  await open();
  await advance(60_000);
  expect(mockCalls).not.toContain("laanonima");
  await act(async () => askCompare("laanonima"));
  await advance(500);
  expect(mockCalls).toContain("laanonima");
});

it("asked while Coto's list is still loading, it starts right away instead of pretending to", async () => {
  mockMode.coto = "held";
  await open();
  await advance(1_000);
  expect(shown().status).toBe("loading");
  await act(async () => askCompare("jumbo"));
  await advance(1_000);
  expect(mockCalls).toContain("jumbo");
  expect((row("jumbo") as { done: number }).done).toBeGreaterThan(0);
  await advance(5_000);
  expect(row("jumbo").kind).toBe("priced");
  await act(async () => mockRelease?.());
  await advance(5_000);
  expect(shown().status).toBe("ok");
});

it("a comparison the store never answers ends as failed (Probá de nuevo), not «Comparando…» for ever", async () => {
  mockMode.jumbo = "never";
  await open();
  await advance(15_000);
  await act(async () => askCompare("jumbo"));
  await advance(1_000);
  expect(row("jumbo")).toEqual({ kind: "loading", done: 0, of: expect.any(Number) });
  // cart-client's timeout for a cart the person asked for: 25 s.
  await advance(25_000);
  expect(row("jumbo")).toEqual({ kind: "failed", reason: "Tardó demasiado en responder" });
});

it("a store not asked for this session shows its saved prices only while they are current", async () => {
  // Jumbo was compared yesterday: 20 h old, past FRESH_TTL. Not asked for now, so it isn't asked again.
  await saveLines("jumbo", FRESH_TTL + 12 * 3600_000);
  await open();
  await advance(15_000);
  expect(row("jumbo")).toEqual({ kind: "idle" });
  expect(mockCalls).not.toContain("jumbo");
  await act(async () => root!.unmount());
  root = null;

  // Compared an hour ago: those are today's prices.
  resetCartCache();
  await saveLines("jumbo", 3600_000);
  await open();
  await advance(15_000);
  expect(row("jumbo")).toMatchObject({ kind: "priced" });
  expect(mockCalls).not.toContain("jumbo");
});

it("a row says how many products the store doesn't have (its total counts our estimate for them)", async () => {
  const req = buildRequest(getState(), "dia")!;
  mockNotFound.dia = [req.lines[0].ingredientId, req.lines[1].ingredientId];
  await open();
  await advance(15_000);
  const dia = shown().rows.find((r) => r.meta.id === "dia")!;
  expect(dia.state.kind).toBe("priced");
  expect(dia.notFound).toBe(2);
  expect(shown().rows.find((r) => r.meta.id === "coto")!.notFound).toBe(0);
});

it("a tie at the lowest price marks no store as «El más barato»", async () => {
  mockCost.dia = 100;
  await open();
  await advance(15_000);
  expect([row("coto").kind, row("dia").kind, row("carrefour").kind]).toEqual(["priced", "priced", "priced"]);
  expect(shown().summary).toBe("El más barato de 3, igual que Día");
  expect(shown().cheapest).toBeNull();
});

it("no «El más barato» while part of the current store's total is our estimate (a line it failed on)", async () => {
  mockFailed.coto = [buildRequest(getState(), "coto")!.lines[0].ingredientId];
  await open();
  await advance(15_000);
  expect(shown().status).toBe("ok");
  expect(row("coto")).toEqual({ kind: "priced", total: expect.any(Number), estimated: true });
  expect([row("dia").kind, row("carrefour").kind]).toEqual(["priced", "priced"]);
  expect(shown().summary).toBeUndefined();
  expect(shown().cheapest).toBeNull();
});
