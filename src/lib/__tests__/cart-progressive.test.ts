// A store cart fills in line by line: each answer is kept and shown as it arrives, lines
// already being fetched are never asked for twice, and a cart that times out keeps what it got.

import type { CartRequest, ResolveOptions, ResolvedLine } from "@/lib/cart";
import { cartState, deriveCart, ERROR_RETRY_MS, FRESH_TTL, fetchCart, resetCartCache, type CartRequestBody } from "@/lib/cart-client";

const mockResolve = jest.fn();
jest.mock("@/lib/cart", () => {
  const actual = jest.requireActual("@/lib/cart");
  return { ...actual, resolveCart: (req: unknown, opts: unknown) => mockResolve(req, opts) };
});

const line = (l: CartRequest["lines"][number]): ResolvedLine => ({
  ingredientId: l.ingredientId,
  needed: l.needed,
  status: "ok",
  product: { skuId: `sku-${l.ingredientId}`, productId: l.ingredientId, name: l.ingredientId, price: 1000 } as ResolvedLine["product"],
  qty: 1,
  cost: 1000,
});

/** The store answers one line every `everyMs`, or stops answering after `upTo` lines. */
function slowStore(everyMs: number, upTo = Infinity) {
  mockResolve.mockImplementation((req: CartRequest, opts: ResolveOptions = {}) => {
    const { summarizeLines } = jest.requireActual("@/lib/cart");
    return new Promise((resolve) => {
      req.lines.forEach((l, i) => {
        if (i >= upTo) return;
        setTimeout(() => {
          opts.onLine?.(line(l), i);
          if (i === req.lines.length - 1) resolve({ store: req.store, ...summarizeLines(req.store, req.lines.map(line)), fetchedAt: new Date().toISOString() });
        }, everyMs * (i + 1));
      });
    });
  });
}

const req: CartRequestBody = {
  store: "coto",
  lines: ["arroz", "fideos-spaghetti", "cebolla", "ajo"].map((ingredientId) => ({ ingredientId, needed: 500 })),
};

beforeEach(() => {
  jest.useFakeTimers();
  resetCartCache();
  mockResolve.mockReset();
});
afterEach(() => jest.useRealTimers());

it("shows each line as soon as the store answers it, without asking again for the ones on their way", async () => {
  slowStore(1000);
  const done = fetchCart(req);
  expect(cartState(req).status).toBe("loading");
  await jest.advanceTimersByTimeAsync(1000);
  expect(deriveCart(req).data?.lines.map((l) => l.ingredientId)).toEqual(["arroz"]);
  // The other three are still in flight: nothing new to fetch, the cart is loading them.
  const mid = cartState(req);
  expect(mid.missingReq).toBeNull();
  expect(mid.status).toBe("loading");
  expect(mid.pending).toEqual(["fideos-spaghetti", "cebolla", "ajo"]);
  await jest.advanceTimersByTimeAsync(3000);
  await done;
  expect(cartState(req)).toMatchObject({ status: "ok", missingReq: null, pending: [] });
  expect(mockResolve).toHaveBeenCalledTimes(1);
});

it("a cart that times out keeps the lines it got, prices the rest with our estimate and waits ERROR_RETRY_MS before asking for them", async () => {
  slowStore(10_000, 2);
  const done = fetchCart(req).catch((e: Error) => e.message);
  await jest.advanceTimersByTimeAsync(25_000);
  expect(await done).toBe("timeout");
  const after = cartState(req);
  expect(after.derived?.data?.lines.map((l) => [l.ingredientId, l.status])).toEqual([
    ["arroz", "ok"],
    ["fideos-spaghetti", "ok"],
    ["cebolla", "error"],
    ["ajo", "error"],
  ]);
  expect(after.derived!.data!.lines.slice(2).every((l) => (l.estCost ?? 0) > 0)).toBe(true);
  // Failed, not loading: no «Cargando precio», nothing asked again yet.
  expect(after.missingReq).toBeNull();
  expect(after.pending).toEqual([]);
  expect(after.status).toBe("error");
  await jest.advanceTimersByTimeAsync(ERROR_RETRY_MS);
  const retry = cartState(req);
  expect(retry.status).toBe("loading");
  expect(retry.missingReq?.lines.map((l) => l.ingredientId)).toEqual(["cebolla", "ajo"]);
});

// Persona test 2026-11-01 (bug 2): 13 of 19 prices on «Cargando precio» for minutes, «Llevar al carrito»
// answering «Esperá un toque» every time. A timed-out cart only marked its request key as failed, so
// once the set of missing lines changed (here, one late answer) the rest read as loading again and
// were asked again right away, while the old run was still going.
describe("a store that stops answering mid-cart", () => {
  /** Answers each line after its delay (Infinity: never), like resolveCart; records whether it was told to stop. */
  const runs: { cancelled?: () => boolean }[] = [];
  function store(delays: Record<string, number>) {
    mockResolve.mockImplementation((r: CartRequest, opts: ResolveOptions = {}) => {
      runs.push(opts);
      return new Promise(() => {
        r.lines.forEach((l, i) => {
          const d = delays[l.ingredientId] ?? 1000;
          if (Number.isFinite(d)) setTimeout(() => opts.onLine?.(line(l), i), d);
        });
      });
    });
  }
  beforeEach(() => (runs.length = 0));

  it("after the timeout the unanswered lines read as failed until ERROR_RETRY_MS, even when one of them answers late", async () => {
    store({ arroz: 1000, "fideos-spaghetti": 2000, cebolla: 30_000, ajo: Infinity });
    fetchCart(req).catch(() => {});
    await jest.advanceTimersByTimeAsync(25_000);
    // The cart that timed out is told to stop asking the store.
    expect(runs[0].cancelled?.()).toBe(true);
    await jest.advanceTimersByTimeAsync(5_000);
    const late = cartState(req);
    // The late answer counts…
    expect(late.derived!.data!.lines.find((l) => l.ingredientId === "cebolla")!.status).toBe("ok");
    // …and the line still unanswered stays failed (estimated), not «Cargando precio» asked again at once.
    expect(late.derived!.data!.lines.find((l) => l.ingredientId === "ajo")!.status).toBe("error");
    expect(late.pending).toEqual([]);
    expect(late.missingReq).toBeNull();
    expect(late.status).not.toBe("loading");
    // Its turn comes after ERROR_RETRY_MS, alone.
    await jest.advanceTimersByTimeAsync(ERROR_RETRY_MS - 5_000);
    expect(cartState(req).missingReq?.lines.map((l) => l.ingredientId)).toEqual(["ajo"]);
  });

  it("a plan change while the store is stuck doesn't put the failed lines back on «Cargando precio»", async () => {
    store({ arroz: 1000, "fideos-spaghetti": Infinity, cebolla: Infinity, ajo: Infinity });
    fetchCart(req).catch(() => {});
    await jest.advanceTimersByTimeAsync(25_000);
    // One more dish: a new line. Only that one is loading; the three that failed wait their turn.
    const more: CartRequestBody = { ...req, lines: [...req.lines, { ingredientId: "papa", needed: 1000 }] };
    const st = cartState(more);
    expect(st.missingReq?.lines.map((l) => l.ingredientId)).toEqual(["papa"]);
    expect(st.pending).toEqual(["papa"]);
  });

  it("lines with an old answer (past FRESH_TTL) that time out aren't asked again at once when the missing set changes; they keep their product", async () => {
    // Monday's answers, all of them.
    store({});
    fetchCart(req).catch(() => {});
    await jest.advanceTimersByTimeAsync(1000);
    expect(cartState(req).status).toBe("ok");
    // Next day: every line is out of date and asked again; the store is stuck now.
    await jest.advanceTimersByTimeAsync(FRESH_TTL);
    store({ arroz: 1000, "fideos-spaghetti": Infinity, cebolla: Infinity, ajo: Infinity });
    const again = cartState(req).missingReq!;
    expect(again.lines).toHaveLength(4);
    fetchCart(again).catch(() => {});
    await jest.advanceTimersByTimeAsync(25_000);
    // A new dish: only its line is asked for. The three that failed wait ERROR_RETRY_MS, showing yesterday's product.
    const more: CartRequestBody = { ...req, lines: [...req.lines, { ingredientId: "papa", needed: 1000 }] };
    const st = cartState(more);
    expect(st.missingReq?.lines.map((l) => l.ingredientId)).toEqual(["papa"]);
    expect(st.pending).toEqual(["papa"]);
    expect(st.derived!.data!.lines.filter((l) => l.ingredientId !== "papa").map((l) => [l.ingredientId, l.status, l.product?.skuId])).toEqual([
      ["arroz", "ok", "sku-arroz"],
      ["fideos-spaghetti", "ok", "sku-fideos-spaghetti"],
      ["cebolla", "ok", "sku-cebolla"],
      ["ajo", "ok", "sku-ajo"],
    ]);
    // Without the new dish: nothing to ask, and failed (not loading) until their turn.
    expect(cartState(req)).toMatchObject({ missingReq: null, pending: [], status: "error" });
    await jest.advanceTimersByTimeAsync(ERROR_RETRY_MS);
    expect(cartState(more).missingReq?.lines.map((l) => l.ingredientId)).toEqual(["fideos-spaghetti", "cebolla", "ajo", "papa"]);
  });
});

it("comparison carts ask the store fewer searches at a time", async () => {
  slowStore(10);
  const both = Promise.all([fetchCart(req), fetchCart({ ...req, store: "dia" }, { background: true })]);
  await jest.advanceTimersByTimeAsync(100);
  await both;
  expect(mockResolve.mock.calls[0][1].concurrency).toBeUndefined();
  expect(mockResolve.mock.calls[1][1].concurrency).toBe(2);
});

it("a comparison cart gets longer before it counts as failed: it asks fewer searches at a time", async () => {
  slowStore(10_000);
  let settled: string | null = null;
  const done = fetchCart({ ...req, store: "dia" }, { background: true }).then(
    () => (settled = "ok"),
    (e: Error) => (settled = e.message),
  );
  await jest.advanceTimersByTimeAsync(30_000);
  // Past the main list's 25 s and still filling in: not "Tardó demasiado".
  expect(settled).toBeNull();
  expect(cartState({ ...req, store: "dia" }).status).toBe("loading");
  await jest.advanceTimersByTimeAsync(15_000);
  await done;
  expect(settled).toBe("ok");
});
