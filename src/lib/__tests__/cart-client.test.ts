import type { AppState } from "@/lib/app-state";
import type { CartRequest, ResolvedLine } from "@/lib/cart";
import { boughtByCart, buildRequest, cartState, deriveCart, ERROR_RETRY_MS, fetchCart, FRESH_TTL, isFreshAt, knownLine, listAsText, liveTotal, requestKey, resetCartCache, type CartRequestBody } from "@/lib/cart-client";
import { lastReprice } from "@/lib/calendar";
import { catalog, ingredientsById } from "@/lib/catalog";
import { estimateFor } from "@/lib/derive";
import { generatePlan } from "@/lib/planner";
import type { Profile } from "@/lib/types";
import { choiceKey } from "@/lib/cart-tweaks";
import { handoffReady } from "@/features/cart/model";

// The store answer is faked: one product per line, priced by its position.
const mockResolve = jest.fn();
jest.mock("@/lib/cart", () => {
  const actual = jest.requireActual("@/lib/cart");
  return { ...actual, resolveCart: (req: unknown, opts?: unknown) => mockResolve(req, opts) };
});

function fakeLine(l: CartRequest["lines"][number], i: number, price: number): ResolvedLine {
  const product = { skuId: l.preferredSku ?? `sku-${l.ingredientId}`, productId: `p-${l.ingredientId}`, name: `Producto ${l.ingredientId}`, price, image: `https://img/${l.ingredientId}.png` };
  return { ingredientId: l.ingredientId, needed: l.needed, status: "ok", product: product as ResolvedLine["product"], qty: 1, cost: price + i };
}

beforeEach(() => {
  resetCartCache();
  mockResolve.mockReset();
  mockResolve.mockImplementation(async (req: CartRequest) => {
    const { summarizeLines } = jest.requireActual("@/lib/cart");
    return { store: req.store, ...summarizeLines(req.store, req.lines.map((l, i) => fakeLine(l, i, 1000))), fetchedAt: new Date().toISOString() };
  });
});

const profile: Profile = {
  adults: 2,
  kids: 1,
  budgetWeekly: 120_000,
  diet: "omnivoro",
  avoidAllergens: [],
  dislikedProteins: [],
  dislikedIngredients: [],
  time: "normal",
  meals: ["almuerzo", "cena"],
  days: 5,
  leftovers: true,
  store: "coto",
};
const plan = generatePlan(profile, catalog, { seed: 4242, startDate: new Date(2026, 10, 2, 12) });

function state(over: Partial<AppState> = {}, tweaks: Partial<AppState["tweaks"]> = {}): AppState {
  return {
    profile,
    plan,
    store: "coto",
    history: [],
    wallet: null,
    capUsage: [],
    ...over,
    tweaks: { pantry: {}, productChoice: {}, qtyOverride: {}, ...tweaks },
  };
}

describe("lastReprice", () => {
  it("is 06:00 in Argentina (09:00 UTC) today, or yesterday's before that hour", () => {
    expect(lastReprice(Date.UTC(2027, 0, 15, 9))).toBe(Date.UTC(2027, 0, 15, 9));
    expect(lastReprice(Date.UTC(2027, 0, 15, 23, 59))).toBe(Date.UTC(2027, 0, 15, 9));
    expect(lastReprice(Date.UTC(2027, 0, 16, 2))).toBe(Date.UTC(2027, 0, 15, 9)); // 23:00 in Argentina
    expect(lastReprice(Date.UTC(2027, 0, 16, 8, 59))).toBe(Date.UTC(2027, 0, 15, 9));
    expect(lastReprice(Date.UTC(2027, 0, 16, 9))).toBe(Date.UTC(2027, 0, 16, 9));
  });

  it("an answer stands while younger than FRESH_TTL and from after the last repricing", () => {
    const sixAm = Date.UTC(2027, 0, 15, 9);
    expect(isFreshAt(sixAm - 60_000, sixAm - 1)).toBe(true);
    expect(isFreshAt(sixAm - 60_000, sixAm)).toBe(false);
    expect(isFreshAt(sixAm, sixAm + FRESH_TTL - 1)).toBe(true);
    expect(isFreshAt(sixAm, sixAm + FRESH_TTL)).toBe(false);
  });
});

describe("buildRequest", () => {
  it("is null without a plan", () => {
    expect(buildRequest(state({ plan: null }))).toBeNull();
  });

  it("asks for every estimated line, rounded to 2 decimals, for the active store", () => {
    const req = buildRequest(state())!;
    const est = estimateFor(plan);
    expect(req.store).toBe("coto");
    expect(req.lines.map((l) => l.ingredientId)).toEqual(est.map((l) => l.ingredientId));
    req.lines.forEach((l, i) => {
      expect(l.needed).toBe(Math.round(est[i].needed * 100) / 100);
      expect(l).not.toHaveProperty("preferredSku");
    });
    expect(req).not.toHaveProperty("avoid");
    expect(req.postalCode).toBeUndefined();
  });

  it("drops what's at home and applies quantity overrides", () => {
    const [first, second] = estimateFor(plan);
    const req = buildRequest(state({}, { pantry: { [first.ingredientId]: { since: "2026-11-02" } }, qtyOverride: { [second.ingredientId]: 1234.5678 } }))!;
    expect(req.lines.some((l) => l.ingredientId === first.ingredientId)).toBe(false);
    expect(req.lines.find((l) => l.ingredientId === second.ingredientId)!.needed).toBe(1234.57);
  });

  it("asks only for what's left when part of a line is at home", () => {
    const line = estimateFor(plan).find((l) => l.needed > 200 && ingredientsById.get(l.ingredientId)!.pack.unit === "g")!;
    const req = buildRequest(state({}, { pantry: { [line.ingredientId]: { qty: 100, since: "2026-11-02" } } }))!;
    expect(req.lines.find((l) => l.ingredientId === line.ingredientId)!.needed).toBe(Math.round((line.needed - 100) * 100) / 100);
  });

  it("uses the product choice saved for that store only", () => {
    const [line] = estimateFor(plan);
    const tweaks = { productChoice: { [choiceKey("carrefour", line.ingredientId)]: "sku-99" } };
    expect(buildRequest(state({}, tweaks))!.lines[0]).not.toHaveProperty("preferredSku");
    expect(buildRequest(state({}, tweaks), "carrefour")!.lines[0].preferredSku).toBe("sku-99");
    expect(buildRequest(state({}, tweaks), "carrefour")!.store).toBe("carrefour");
    expect(choiceKey("coto", "nalga")).toBe("coto:nalga");
  });

  it("carries the household's allergens so the store side filters products", () => {
    const req = buildRequest(state({ profile: { ...profile, avoidAllergens: ["gluten", "lacteos"] } }))!;
    expect(req.avoid).toEqual(["gluten", "lacteos"]);
  });

  it("only sends a valid 4-digit postal code", () => {
    expect(buildRequest(state({ profile: { ...profile, postalCode: "1414" } }))!.postalCode).toBe("1414");
    expect(buildRequest(state({ profile: { ...profile, postalCode: "C1414" } }))!.postalCode).toBeUndefined();
    expect(buildRequest(state({ profile: { ...profile, postalCode: "141" } }))!.postalCode).toBeUndefined();
  });

  it("works before onboarding finished (no profile)", () => {
    const req = buildRequest(state({ profile: null }))!;
    expect(req.lines.length).toBeGreaterThan(0);
    expect(req).not.toHaveProperty("avoid");
  });
});

describe("requestKey", () => {
  const base: CartRequestBody = {
    store: "coto",
    lines: [
      { ingredientId: "arroz", needed: 750.2 },
      { ingredientId: "cebolla", needed: 400 },
    ],
  };

  it("is stable and ignores sub-unit noise in quantities", () => {
    expect(requestKey(base)).toBe(requestKey({ ...base }));
    expect(requestKey(base)).toBe(requestKey({ ...base, lines: [{ ingredientId: "arroz", needed: 749.8 }, base.lines[1]] }));
    expect(requestKey(base)).toBe(requestKey({ ...base, postalCode: undefined, avoid: [] }));
  });

  it("changes with everything that changes the answer", () => {
    const k = requestKey(base);
    expect(requestKey({ ...base, store: "dia" })).not.toBe(k);
    expect(requestKey({ ...base, postalCode: "1414" })).not.toBe(k);
    expect(requestKey({ ...base, lines: [base.lines[0], { ingredientId: "cebolla", needed: 900 }] })).not.toBe(k);
    expect(requestKey({ ...base, lines: [{ ...base.lines[0], preferredSku: "123" }, base.lines[1]] })).not.toBe(k);
    expect(requestKey({ ...base, lines: [base.lines[0]] })).not.toBe(k);
  });

  it("a celiac cart never reuses a cached answer resolved without the gluten filter", () => {
    expect(requestKey({ ...base, avoid: ["gluten"] })).not.toBe(requestKey(base));
  });

  // BUG (reported, not fixed here): quantities are rounded to whole units in the
  // key, so for counted ingredients 1.04 u (→ 1 pack) and 1.4 u (→ 2 packs)
  // share a cache entry and the second request gets the first answer.
  it("distinguishes counted quantities that buy a different number of packs", () => {
    const a = requestKey({ store: "coto", lines: [{ ingredientId: "palta", needed: 1.04 }] });
    const b = requestKey({ store: "coto", lines: [{ ingredientId: "palta", needed: 1.4 }] });
    expect(a).not.toBe(b);
  });
});

describe("listAsText", () => {
  it("renders groups, skips empty ones and ends with the total", () => {
    const text = listAsText(
      "Coto",
      [
        { label: "Verdulería", items: [{ name: "Cebolla", detail: "1 kg", price: 1500 }, { name: "Ajo", detail: "" }] },
        { label: "Carnicería", items: [] },
      ],
      1500,
      (n) => `$${n}`,
    );
    expect(text).toBe(["Lista de compras · Qué Como · Coto", "", "VERDULERÍA", "- Cebolla (1 kg) · $1500", "- Ajo", "", "Total aproximado: $1500"].join("\n"));
  });

  it("what was added by hand goes last, without a price, and the total says it isn't in it", () => {
    const groups = [{ label: "Verdulería", items: [{ name: "Cebolla", detail: "1 kg", price: 1500 }] }];
    expect(listAsText("Coto", groups, 1500, (n) => `$${n}`, ["Yerba", "Papel higiénico"])).toBe(
      ["Lista de compras · Qué Como · Coto", "", "VERDULERÍA", "- Cebolla (1 kg) · $1500", "", "OTRAS COSAS", "- Yerba", "- Papel higiénico", "", "Total aproximado, sin las otras cosas: $1500"].join("\n"),
    );
    // Everything else at home: just those, with no $0.
    expect(listAsText("Coto", [], 0, (n) => `$${n}`, ["Yerba"])).toBe(["Lista de compras · Qué Como · Coto", "", "OTRAS COSAS", "- Yerba"].join("\n"));
  });
});


describe("boughtByCart", () => {
  it("is what the store's products cover, for the lines answered at the amount asked", async () => {
    expect(boughtByCart(state()).size).toBe(0);
    const [first, second] = estimateFor(plan);
    mockResolve.mockImplementation(async (req: CartRequest) => {
      const { summarizeLines } = jest.requireActual("@/lib/cart");
      const lines = req.lines.map((l, i) => ({ ...fakeLine(l, i, 1000), covers: l.ingredientId === second.ingredientId ? l.needed / 2 : l.needed + 7 }));
      return { store: req.store, ...summarizeLines(req.store, lines), fetchedAt: new Date().toISOString() };
    });
    await fetchCart(buildRequest(state())!);
    const bought = boughtByCart(state());
    expect(bought.get(first.ingredientId)).toBe(Math.round(first.needed * 100) / 100 + 7);
    // Covering less than asked is a bad answer: the estimate decides.
    expect(bought.has(second.ingredientId)).toBe(false);
    // Another amount (a hand-set one) hasn't been answered yet.
    expect(boughtByCart(state({}, { qtyOverride: { [first.ingredientId]: first.needed * 3 } })).has(first.ingredientId)).toBe(false);
  });
});

describe("the cart is built from lines we know", () => {
  const full = () => buildRequest(state())!;

  it("`known` keeps its identity when another store's line arrives, and changes with its own", async () => {
    // Semana memoizes per-portion prices on it: comparisons running behind it must not recompute them.
    await fetchCart(full());
    const known = cartState(full()).known;
    expect(cartState(full()).known).toBe(known);
    await fetchCart(buildRequest(state(), "dia")!);
    expect(cartState(full()).known).toBe(known);
    // A line of its own (a new quantity) is new knowledge: a new function.
    await fetchCart(buildRequest(state({}, { qtyOverride: { [first]: 7 } }))!);
    const after = cartState(full()).known;
    expect(after).not.toBe(known);
    expect(after(first)?.needed).toBe(7);
    // "Borrar todo" forgets them all.
    resetCartCache();
    expect(cartState(full()).known).not.toBe(after);
    expect(cartState(full()).known(first)).toBeUndefined();
  });
  const withHave = (...ids: string[]) => buildRequest(state({}, { pantry: Object.fromEntries(ids.map((id) => [id, { since: "2026-11-02" }])) }))!;
  const [first, second] = estimateFor(plan).map((l) => l.ingredientId);

  it("ticking a line (a smaller request) needs no network and keeps every product", async () => {
    const all = await fetchCart(full());
    expect(mockResolve).toHaveBeenCalledTimes(1);

    const req = withHave(first);
    const st = cartState(req);
    expect(st.missingReq).toBeNull();
    expect(st.status).toBe("ok");
    expect(st.pending).toEqual([]);
    expect(st.reloading).toBe(false);
    const data = st.derived!.data!;
    expect(data.lines.map((l) => l.ingredientId)).toEqual(req.lines.map((l) => l.ingredientId));
    // Same line objects: product, thumbnail and name stay put.
    data.lines.forEach((l) => expect(l).toBe(all.lines.find((a) => a.ingredientId === l.ingredientId)));
    const gone = all.lines.find((l) => l.ingredientId === first)!;
    expect(liveTotal(data)).toBe(liveTotal(all) - gone.cost!);
    expect(mockResolve).toHaveBeenCalledTimes(1);
  });

  it("unticking it again is also free once the line has been seen", async () => {
    await fetchCart(full());
    const st = cartState(withHave(first));
    expect(st.status).toBe("ok");
    const back = cartState(full());
    expect(back.status).toBe("ok");
    expect(back.derived!.missing).toEqual([]);
    expect(back.derived!.data!.lines).toHaveLength(full().lines.length);
    expect(mockResolve).toHaveBeenCalledTimes(1);
  });

  it("rebuilds the checkout handoff for the lines left", async () => {
    await fetchCart(full());
    const data = cartState(withHave(first, second)).derived!.data!;
    expect(data.handoff.kind).toBe("list"); // Coto
    const skus = data.handoff.kind === "list" ? data.handoff.items.map((i) => i.skuId) : [];
    expect(skus).toHaveLength(full().lines.length - 2);
    expect(skus).not.toContain(`sku-${first}`);
    expect(skus).not.toContain(`sku-${second}`);
  });

  it("a line we never resolved is the only thing fetched, and the rest stays put", async () => {
    await fetchCart(withHave(first));
    const req = full();
    const st = cartState(req);
    expect(st.missingReq!.lines.map((l) => l.ingredientId)).toEqual([first]);
    expect(st.derived!.unknown).toEqual([first]);
    // Everything else is on screen already; only the new line's price is loading.
    expect(st.status).toBe("loading");
    expect(st.reloading).toBe(false);
    expect(st.pending).toEqual([first]);
    expect(st.derived!.data!.lines).toHaveLength(req.lines.length - 1);

    await fetchCart(st.missingReq!);
    expect(mockResolve).toHaveBeenLastCalledWith(expect.objectContaining({ lines: [expect.objectContaining({ ingredientId: first })] }), expect.anything());
    const after = cartState(req);
    expect(after.status).toBe("ok");
    expect(after.derived!.data!.lines).toHaveLength(req.lines.length);
  });

  it("a new quantity keeps the previous answer on screen while only that line reloads", async () => {
    const all = await fetchCart(full());
    const req = buildRequest(state({}, { qtyOverride: { [second]: 9999 } }))!;
    const st = cartState(req);
    expect(st.missingReq!.lines.map((l) => l.ingredientId)).toEqual([second]);
    expect(st.derived!.unknown).toEqual([]);
    expect(st.pending).toEqual([second]);
    const shown = st.derived!.data!.lines.find((l) => l.ingredientId === second);
    expect(shown).toBe(all.lines.find((l) => l.ingredientId === second));
    expect(st.derived!.data!.lines).toHaveLength(req.lines.length);
  });

  it("a new product choice reloads that line only", async () => {
    await fetchCart(full());
    const req = buildRequest(state({}, { productChoice: { [choiceKey("coto", second)]: "sku-9" } }))!;
    expect(cartState(req).pending).toEqual([second]);
  });

  it("never mixes answers across stores, postal codes or allergens", async () => {
    await fetchCart(full());
    expect(deriveCart(buildRequest(state(), "dia")!).data).toBeNull();
    expect(deriveCart(buildRequest(state({ profile: { ...profile, postalCode: "1414" } }))!).data).toBeNull();
    expect(deriveCart(buildRequest(state({ profile: { ...profile, avoidAllergens: ["gluten"] } }))!).data).toBeNull();
    expect(knownLine(full(), first)).toBeDefined();
    expect(knownLine(buildRequest(state(), "dia")!, first)).toBeUndefined();
  });

  it("a first load is a loading state with nothing to show", () => {
    const st = cartState(full());
    expect(st.status).toBe("loading");
    expect(st.derived!.data).toBeNull();
    expect(st.reloading).toBe(false);
    expect(st.pending).toHaveLength(full().lines.length);
    expect(cartState(full(), false).status).toBe("idle");
  });

  it("a forced refresh keeps the list and reports a proper reload; a failed one reads as offline", async () => {
    await fetchCart(full());
    let release!: () => void;
    mockResolve.mockImplementationOnce(() => new Promise((_, reject) => (release = () => reject(new Error("offline")))));
    const refresh = fetchCart(full(), { force: true }).catch(() => {});
    const during = cartState(full());
    expect(during.status).toBe("loading");
    expect(during.reloading).toBe(true);
    expect(during.pending).toEqual([]);
    expect(during.derived!.data!.lines).toHaveLength(full().lines.length);
    release();
    await refresh;
    const after = cartState(full());
    expect(after.status).toBe("error");
    expect(after.derived!.data).not.toBeNull();
  });

  describe("lines the store failed on", () => {
    const failing = async (req: CartRequest) => {
      const { summarizeLines } = jest.requireActual("@/lib/cart");
      const lines: ResolvedLine[] = req.lines.map((l) => ({ ingredientId: l.ingredientId, needed: l.needed, status: "error", estCost: 1000 }));
      return { store: req.store, ...summarizeLines(req.store, lines), fetchedAt: new Date().toISOString() };
    };
    let now: jest.SpyInstance;
    const at = (ms: number) => now.mockReturnValue(1_800_000_000_000 + ms);
    beforeEach(() => {
      now = jest.spyOn(Date, "now");
      at(0);
    });
    afterEach(() => now.mockRestore());

    it("are not cached for the session: after ERROR_RETRY_MS they are asked again", async () => {
      mockResolve.mockImplementationOnce(failing);
      await fetchCart(full());
      const during = cartState(full());
      expect(during.status).toBe("ok");
      expect(during.missingReq).toBeNull();
      expect(during.derived!.data!.lines.every((l) => l.status === "error")).toBe(true);

      at(ERROR_RETRY_MS + 1);
      const later = cartState(full());
      expect(later.missingReq!.lines).toHaveLength(full().lines.length);
      expect(later.status).toBe("loading");
      // The failed lines keep showing (estimated) while they load again.
      expect(later.derived!.data!.lines).toHaveLength(full().lines.length);

      await fetchCart(later.missingReq!);
      expect(mockResolve).toHaveBeenCalledTimes(2);
      const after = cartState(full());
      expect(after.status).toBe("ok");
      expect(after.derived!.data!.lines.every((l) => l.status === "ok")).toBe(true);
    });

    it("never replace a real answer", async () => {
      const good = await fetchCart(full());
      mockResolve.mockImplementationOnce(failing);
      await fetchCart(full(), { force: true });
      const st = cartState(full());
      expect(st.derived!.data!.lines.every((l) => l.status === "ok")).toBe(true);
      expect(knownLine(full(), first)).toBe(good.lines.find((l) => l.ingredientId === first));
      at(ERROR_RETRY_MS + 1);
      expect(cartState(full()).missingReq).toBeNull();
    });

    it("one flaky search asked again doesn't block «Llevar al carrito»; a line whose amount changed does", async () => {
      mockResolve.mockImplementationOnce(async (req: CartRequest) => {
        const { summarizeLines } = jest.requireActual("@/lib/cart");
        const lines = req.lines.map((l, i) => (l.ingredientId === first ? { ingredientId: l.ingredientId, needed: l.needed, status: "error" as const, estCost: 1000 } : fakeLine(l, i, 1000)));
        return { store: req.store, ...summarizeLines(req.store, lines), fetchedAt: new Date().toISOString() };
      });
      await fetchCart(full());
      const view = (req: CartRequestBody) => {
        const st = cartState(req);
        const data = st.derived!.data;
        return { data, status: st.status, stale: st.status === "loading" && !!data, pending: new Set(st.pending), refreshing: st.reloading, known: (id: string) => knownLine(req, id) };
      };
      expect(handoffReady(view(full()))).toBe(true);
      // The error expires: that line is loading again, the rest of the cart is in.
      at(ERROR_RETRY_MS + 1);
      const retrying = view(full());
      expect(retrying.status).toBe("loading");
      expect([...retrying.pending]).toEqual([first]);
      expect(handoffReady(retrying)).toBe(true);
      // A new amount for a line the store had found: its price is on its way, wait for it.
      const changed = buildRequest(state({}, { qtyOverride: { [second]: 4321 } }))!;
      expect(handoffReady(view(changed))).toBe(false);
    });

    it("a rejected fetch is retried after ERROR_RETRY_MS instead of sticking as an error", async () => {
      mockResolve.mockRejectedValueOnce(new Error("timeout"));
      await fetchCart(full()).catch(() => {});
      expect(cartState(full()).status).toBe("error");
      at(ERROR_RETRY_MS + 1);
      expect(cartState(full()).status).toBe("loading");
      await fetchCart(full());
      expect(mockResolve).toHaveBeenCalledTimes(2);
      expect(cartState(full()).status).toBe("ok");
    });
  });

  describe("answers that get old or arrive in pieces", () => {
    let now: jest.SpyInstance;
    // 2027-01-15 06:00 in Argentina, right at the overnight repricing.
    const at = (ms: number) => now.mockReturnValue(Date.UTC(2027, 0, 15, 9) + ms);
    beforeEach(() => {
      now = jest.spyOn(Date, "now");
      at(0);
    });
    afterEach(() => now.mockRestore());

    it("an answer older than FRESH_TTL (8 h) is asked again within the session (an app kept open for days), and keeps showing meanwhile", async () => {
      expect(FRESH_TTL).toBe(8 * 3600_000);
      await fetchCart(full());
      at(FRESH_TTL - 60_000);
      expect(cartState(full()).missingReq).toBeNull();
      at(FRESH_TTL + 60_000);
      const later = cartState(full());
      expect(later.missingReq!.lines).toHaveLength(full().lines.length);
      expect(later.status).toBe("loading");
      expect(later.derived!.data!.lines).toHaveLength(full().lines.length);
    });

    it("an answer from before 06:00 (Argentina) is asked again at 06:00, however young: stores reprice overnight", async () => {
      at(-3600_000); // 05:00
      await fetchCart(full());
      at(-60_000);
      expect(cartState(full()).missingReq).toBeNull();
      at(0);
      expect(cartState(full()).missingReq!.lines).toHaveLength(full().lines.length);
      // Answered again after 06:00: it stands until FRESH_TTL, past midnight and up to the next 06:00.
      await fetchCart(full());
      expect(mockResolve).toHaveBeenCalledTimes(2);
      at(FRESH_TTL - 60_000);
      expect(cartState(full()).missingReq).toBeNull();
    });

    it("lines answered before the cart timed out are kept: only the rest is missing", async () => {
      mockResolve.mockImplementationOnce(async (req: CartRequest, opts: { onLine: (l: ResolvedLine, i: number) => void }) => {
        req.lines.slice(0, 2).forEach((l, i) => opts.onLine(fakeLine(l, i, 1000), i));
        throw new Error("timeout");
      });
      await fetchCart(full()).catch(() => {});
      const st = cartState(full());
      expect(st.derived!.data!.lines.filter((l) => l.status === "ok")).toHaveLength(2);
      // The rest failed with the request: priced with our estimate, asked again after ERROR_RETRY_MS.
      expect(st.derived!.data!.lines.slice(2).every((l) => l.status === "error" && (l.estCost ?? 0) > 0)).toBe(true);
      expect(st.missingReq).toBeNull();
      at(ERROR_RETRY_MS + 1);
      expect(cartState(full()).missingReq!.lines.map((l) => l.ingredientId)).toEqual(full().lines.slice(2).map((l) => l.ingredientId));
    });
  });

  it("a failed fetch for one line leaves the rest, and that line reads as failed (our estimate), not loading", async () => {
    await fetchCart(withHave(first));
    mockResolve.mockRejectedValueOnce(new Error("blocked"));
    await fetchCart(cartState(full()).missingReq!).catch(() => {});
    const st = cartState(full());
    expect(st.status).not.toBe("loading");
    expect(st.pending).toEqual([]);
    expect(st.derived!.data!.lines).toHaveLength(full().lines.length);
    expect(st.derived!.data!.lines.find((l) => l.ingredientId === first)!.status).toBe("error");
  });
});
