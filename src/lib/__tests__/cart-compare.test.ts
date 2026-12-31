// Comparing the week's cart across stores: which ones, when they start, what each row of
// «Cambiar de súper» says and the line in the Compras total card.

import type { ResolvedLine } from "@/lib/cart";
import { beatenByPriced, type ComparableCart, cheapestLabel, comparable, compareState, compareSummary, comparisonStores, listNames, mainSettled } from "@/lib/cart-compare";
import { formatArs } from "@/lib/format";
import type { StoreId } from "@/lib/types";

const ok = (ingredientId: string, cost: number): ResolvedLine => ({ ingredientId, needed: 1, status: "ok", cost });
const failed = (ingredientId: string): ResolvedLine => ({ ingredientId, needed: 1, status: "error", estCost: 10 });
const IDS = ["a", "b", "c", "d", "e"];
const request = { lines: IDS.map((ingredientId) => ({ ingredientId, needed: 1 })) };

function cart(over: Partial<ComparableCart> & { lines?: ResolvedLine[] }): ComparableCart {
  const { lines, ...rest } = over;
  // Like cart-client: a line the store failed on (or none yet) puts part of the total at our estimate.
  const estimated = !lines || lines.length < request.lines.length || lines.some((l) => l.status === "error");
  return { status: "ok", stale: false, refreshing: false, data: lines ? { lines } : null, total: (lines ?? []).reduce((s, l) => s + (l.cost ?? l.estCost ?? 0), 0), request, estimated, ...rest };
}

const NAMES: Record<StoreId, string> = { coto: "Coto", dia: "Día", carrefour: "Carrefour", jumbo: "Jumbo", disco: "Disco", vea: "Vea", changomas: "ChangoMás", laanonima: "La Anónima" };
const name = (id: StoreId) => NAMES[id];
const priced = (id: StoreId, unit: number) => ({ id, lines: IDS.map((i) => ok(i, unit)) as readonly ResolvedLine[] });

describe("which stores", () => {
  it("compares against the first two other stores, Coto always among them", () => {
    expect(comparisonStores("coto")).toEqual(["dia", "carrefour"]);
    expect(comparisonStores("dia")).toEqual(["coto", "carrefour"]);
    expect(comparisonStores("jumbo")).toEqual(["coto", "dia"]);
  });

  it("La Anónima's people are compared with the chains that also sell in Patagonia", () => {
    expect(comparisonStores("laanonima")).toEqual(["carrefour", "changomas"]);
  });

  it("La Anónima is never compared without being asked for: it takes few searches", () => {
    for (const id of Object.keys(NAMES) as StoreId[]) expect(comparisonStores(id)).not.toContain("laanonima");
  });
});

describe("mainSettled: when the comparisons may start", () => {
  it("waits for every line of the current store's list, not just the first ones", () => {
    expect(mainSettled(cart({ status: "loading", lines: IDS.slice(0, 2).map((i) => ok(i, 1)) }))).toBe(false);
    expect(mainSettled(cart({ status: "loading", lines: undefined }))).toBe(false);
    expect(mainSettled(cart({ status: "idle", lines: undefined }))).toBe(false);
  });

  it("starts once the list is in, failed, or only re-asking some lines it already has", () => {
    expect(mainSettled(cart({ lines: IDS.map((i) => ok(i, 1)) }))).toBe(true);
    expect(mainSettled(cart({ status: "error", lines: undefined }))).toBe(true);
    // One line asked again (a new quantity, a product changed): the rest of the list is current.
    expect(mainSettled(cart({ status: "loading", stale: true, refreshing: false, lines: IDS.map((i) => ok(i, 1)) }))).toBe(true);
  });

  it("old lines from a previous session → not yet", () => {
    // A relaunch after 8 h (or a new week): every line comes from the saved ones and all of them are asked again.
    expect(mainSettled(cart({ status: "loading", stale: true, refreshing: true, lines: IDS.map((i) => ok(i, 1)) }))).toBe(false);
  });
});

describe("compareState: a row of «Cambiar de súper»", () => {
  it("never asked → Comparar", () => {
    expect(compareState(null)).toEqual({ kind: "idle" });
    expect(compareState(cart({ status: "idle", lines: undefined }))).toEqual({ kind: "idle" });
  });

  it("saved prices of a store not asked for count only while current", () => {
    // All within FRESH_TTL: nothing to ask again, the cart is "ok" without fetching.
    expect(compareState(cart({ status: "ok", lines: IDS.map((i) => ok(i, 100)) }))).toEqual({ kind: "priced", total: 500, estimated: false });
    // Some out of date (and not asked for, so not refreshing): no old total passed off as today's.
    expect(compareState(cart({ status: "idle", stale: false, lines: IDS.map((i) => ok(i, 100)) }))).toEqual({ kind: "idle" });
  });

  it("loading says how far it got, instead of a bare skeleton", () => {
    expect(compareState(cart({ status: "loading", lines: undefined }))).toEqual({ kind: "loading", done: 0, of: 5 });
    expect(compareState(cart({ status: "loading", stale: true, lines: [ok("a", 1), ok("b", 1)] }))).toEqual({ kind: "loading", done: 2, of: 5 });
  });

  it("a refresh of prices we have keeps showing them", () => {
    expect(compareState(cart({ status: "loading", stale: true, lines: IDS.map((i) => ok(i, 100)) }))).toEqual({ kind: "priced", total: 500, estimated: false });
  });

  it("a failure says why: the 25 s timeout, or the store not answering", () => {
    expect(compareState(cart({ status: "error", lines: undefined }))).toEqual({ kind: "failed", reason: "Tardó demasiado en responder" });
    expect(compareState(cart({ status: "error", stale: true, lines: [ok("a", 1)] }))).toEqual({ kind: "failed", reason: "Tardó demasiado en responder" });
    // The request ended fine, but most lines are store errors (circuit breaker): no total to show.
    expect(compareState(cart({ lines: [ok("a", 1), ...IDS.slice(1).map(failed)] }))).toEqual({ kind: "failed", reason: "No responde ahora" });
  });

  it("a request we cut (timeout) took too long, even with its unanswered lines turned into store errors", () => {
    // cart-client turns every line still unanswered at the timeout into an "error" line: most of them looks "down".
    expect(compareState(cart({ status: "error", lines: [ok("a", 1), ...IDS.slice(1).map(failed)] }))).toEqual({ kind: "failed", reason: "Tardó demasiado en responder" });
  });

  it("a few lines at our estimate: the total, said as «estimado»", () => {
    const lines = [...IDS.slice(0, 4).map((i) => ok(i, 100)), failed("e")];
    expect(compareState(cart({ status: "error", lines }))).toEqual({ kind: "priced", total: 410, estimated: true });
    expect(compareState(cart({ status: "ok", lines }))).toEqual({ kind: "priced", total: 410, estimated: true });
  });
});

describe("comparable: what counts like for like", () => {
  it("only current, complete answers from a store that is responding", () => {
    const lines = IDS.map((i) => ok(i, 1));
    expect(comparable(cart({ lines }))).toBe(lines);
    expect(comparable(cart({ stale: true, status: "loading", lines }))).toBeNull();
    expect(comparable(cart({ status: "error", lines }))).toBeNull();
    expect(comparable(cart({ lines: [ok("a", 1), ...IDS.slice(1).map(failed)] }))).toBeNull();
    expect(comparable(null)).toBeNull();
  });

  it("never a cart with part of it at our estimate: no «El más barato» next to «estimado»", () => {
    expect(comparable(cart({ lines: [...IDS.slice(0, 4).map((i) => ok(i, 1)), failed("e")] }))).toBeNull();
    expect(comparable(cart({ lines: IDS.map((i) => ok(i, 1)), estimated: true }))).toBeNull();
  });
});

describe("compareSummary: the line in the total card", () => {
  it("while the default comparisons run, says with whom", () => {
    expect(compareSummary({ current: "coto", carts: [priced("coto", 100)], pending: ["dia", "carrefour"], name })).toEqual({
      kind: "pending",
      text: "Comparando con Día y Carrefour…",
    });
  });

  it("on the cheapest store, celebrates it in money against the next cheapest", () => {
    const out = compareSummary({ current: "coto", carts: [priced("coto", 100), priced("dia", 180), priced("carrefour", 140)], pending: [], name });
    expect(out).toEqual({ kind: "cheapest", text: `El más barato de 3 · ${formatArs(200)} menos que Carrefour`, tied: false });
  });

  it("on a pricier store, the saving at the cheapest one", () => {
    const out = compareSummary({ current: "carrefour", carts: [priced("carrefour", 140), priced("coto", 100), priced("dia", 180)], pending: [], name });
    expect(out).toEqual({ kind: "saving", id: "coto", saving: 200, text: `Con Coto te ahorrás ${formatArs(200)}`, tied: false });
  });

  it("counts only the stores priced: a failed default store drops out, an on-demand one joins", () => {
    const two = compareSummary({ current: "coto", carts: [priced("coto", 100), { id: "dia", lines: null }, priced("carrefour", 140)], pending: [], name });
    expect(two?.text).toBe(`El más barato de 2 · ${formatArs(200)} menos que Carrefour`);
    const four = compareSummary({ current: "coto", carts: [priced("coto", 100), priced("dia", 180), priced("carrefour", 140), priced("jumbo", 110)], pending: [], name });
    expect(four?.text).toBe(`El más barato de 4 · ${formatArs(50)} menos que Jumbo`);
  });

  it("compares like for like: a store missing products can't look cheaper with our estimate", () => {
    // Día found 4 of 5 (the missing one estimated at $1): over the 4 common ones Coto is still cheaper.
    const dia = { id: "dia" as const, lines: [...IDS.slice(0, 4).map((i) => ok(i, 120)), { ingredientId: "e", needed: 1, status: "not-found", estCost: 1 } as ResolvedLine] };
    const out = compareSummary({ current: "coto", carts: [priced("coto", 100), dia], pending: [], name });
    expect(out).toEqual({ kind: "cheapest", text: `El más barato de 2 · ${formatArs(80)} menos que Día`, tied: false });
  });

  it("says nothing when the row totals on screen disagree with the like-for-like order", () => {
    // Día lacks "e": over the 4 common products Coto is cheaper ($ 400 vs $ 480), but Día's row adds our
    // estimate for "e" ($ 1) and shows $ 481, under Coto's $ 500. «El más barato» on Coto would contradict it.
    const dia = { id: "dia" as const, lines: [...IDS.slice(0, 4).map((i) => ok(i, 120)), { ingredientId: "e", needed: 1, status: "not-found", estCost: 1 } as ResolvedLine], total: 481 };
    expect(compareSummary({ current: "coto", carts: [{ ...priced("coto", 100), total: 500 }, dia], pending: [], name })).toBeNull();
    expect(compareSummary({ current: "dia", carts: [dia, { ...priced("coto", 100), total: 500 }], pending: [], name })).toBeNull();
    // Same products, with a row total that agrees (our estimate for "e" is $ 150): the claim stands.
    const out = compareSummary({ current: "coto", carts: [{ ...priced("coto", 100), total: 500 }, { ...dia, total: 630 }], pending: [], name });
    expect(out?.kind).toBe("cheapest");
  });

  it("a tie at the minimum is said as one, never «El más barato» alone", () => {
    // Coto and Día cost the same on everything; Carrefour is dearer.
    const asCoto = compareSummary({ current: "coto", carts: [priced("coto", 100), priced("dia", 100), priced("carrefour", 140)], pending: [], name });
    expect(asCoto).toEqual({ kind: "cheapest", text: "El más barato de 3, igual que Día", tied: true });
    // From Carrefour: the saving at either of them is the same, and the sheet marks neither (tied).
    const asCarrefour = compareSummary({ current: "carrefour", carts: [priced("carrefour", 140), priced("coto", 100), priced("dia", 100)], pending: [], name });
    expect(asCarrefour).toEqual({ kind: "saving", id: "coto", saving: 200, text: `Con Coto te ahorrás ${formatArs(200)}`, tied: true });
  });

  it("says the same money between two stores from either side, however many stores are compared", () => {
    // Carrefour charges Coto's price for "e" only: $ 40 more on the other 4.
    const carrefour = { id: "carrefour" as const, lines: IDS.map((i) => ok(i, i === "e" ? 100 : 140)) };
    // Jumbo didn't find "a": the products all five found are b–e, where Carrefour is only $ 120 dearer.
    const jumbo = { id: "jumbo" as const, lines: [{ ingredientId: "a", needed: 1, status: "not-found", estCost: 1 } as ResolvedLine, ...IDS.slice(1).map((i) => ok(i, 200))] };
    const asCoto = compareSummary({ current: "coto", carts: [priced("coto", 100), priced("dia", 180), carrefour], pending: [], name });
    expect(asCoto?.text).toBe(`El más barato de 3 · ${formatArs(160)} menos que Carrefour`);
    const asCarrefour = compareSummary({ current: "carrefour", carts: [carrefour, priced("coto", 100), priced("dia", 180), jumbo, priced("disco", 200)], pending: [], name });
    expect(asCarrefour).toEqual({ kind: "saving", id: "coto", saving: 160, text: `Con Coto te ahorrás ${formatArs(160)}`, tied: false });
  });

  it("says nothing it can't back: current store not priced, nothing else priced, or a tie with no saving", () => {
    expect(compareSummary({ current: "coto", carts: [{ id: "coto", lines: null }, priced("dia", 100)], pending: [], name })).toBeNull();
    expect(compareSummary({ current: "coto", carts: [priced("coto", 100), { id: "dia", lines: null }], pending: [], name })).toBeNull();
    expect(compareSummary({ current: "dia", carts: [priced("dia", 100), priced("coto", 100)], pending: [], name })).toEqual({
      kind: "cheapest",
      text: "El más barato de 2, igual que Coto",
      tied: true,
    });
  });
});

describe("labels", () => {
  it("says how many chains were compared", () => {
    expect(cheapestLabel(3, 7)).toBe("El más barato de 3");
    expect(cheapestLabel(7, 7)).toBe("El más barato hoy");
  });

  it("lists names in Spanish", () => {
    expect(listNames(["Día"])).toBe("Día");
    expect(listNames(["Día", "Carrefour"])).toBe("Día y Carrefour");
    expect(listNames(["Día", "Jumbo", "Carrefour"])).toBe("Día, Jumbo y Carrefour");
  });
});

describe("the cheapest store's badge", () => {
  it("says it is about shelf prices when a bank promo makes another store come out cheaper", () => {
    expect(cheapestLabel(3, 6)).toBe("El más barato de 3");
    expect(cheapestLabel(6, 6)).toBe("El más barato hoy");
    expect(cheapestLabel(3, 6, true)).toBe("El más barato sin promos");
  });
});

describe("beatenByPriced: the best-day card never sends the list somewhere dearer than a store already priced", () => {
  const row = (id: string, total: number, notFound = 0, estimated = false) => ({ id, state: { kind: "priced" as const, total, estimated }, notFound });
  // At ChangoMás, the card would say «Comprá hoy en Día»: $ 65.073 with the promo, 2 products missing.
  const dia = { store: "dia", net: 65_073, missing: 2 };
  it("a store with the whole list for less beats it, however many stores are compared", () => {
    expect(beatenByPriced([row("changomas", 88_599, 1), row("dia", 72_303, 2), row("coto", 53_987)], "changomas", dia)).toBe(true);
    expect(beatenByPriced([row("changomas", 88_599, 1), row("dia", 72_303, 2), row("coto", 53_987), row("carrefour", 79_000, 2), row("jumbo", 81_000, 1)], "changomas", dia)).toBe(true);
  });
  it("not a dearer store, one missing more of the list, an estimated total, the person's own store or the target itself", () => {
    expect(beatenByPriced([row("coto", 66_000)], "changomas", dia)).toBe(false);
    expect(beatenByPriced([row("coto", 53_987, 5)], "changomas", dia)).toBe(false);
    expect(beatenByPriced([row("coto", 53_987, 0, true)], "changomas", dia)).toBe(false);
    expect(beatenByPriced([row("changomas", 50_000), row("dia", 60_000, 2)], "changomas", dia)).toBe(false);
    expect(beatenByPriced([{ id: "coto", state: { kind: "idle" as const }, notFound: 0 }], "changomas", dia)).toBe(false);
  });
});
