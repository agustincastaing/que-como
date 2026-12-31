// Comparing the week's cart across stores (Compras › Cambiar de súper, and the total card). Pure.

import { type ResolvedLine, storeHealth } from "./cart";
import { formatArs } from "./format";
import type { StoreId } from "./types";

/** The stores priced next to the current one, in this order. Coto is always in the comparison (it is often the cheapest). */
export const COMPARE_ORDER: StoreId[] = ["coto", "dia", "carrefour", "jumbo", "changomas"];

/**
 * The two stores compared against `current` without asking. More would cost the same again each
 * (one search per product, 150–370 KB of JSON to parse per search, on the JS thread): the rest are
 * compared on demand from «Cambiar de súper».
 */
export function comparisonStores(current: StoreId): [StoreId, StoreId] {
  // La Anónima sells online in Patagonia and the south of Buenos Aires province, where Coto and Día don't deliver:
  // its people are compared with the two chains that do.
  if (current === "laanonima") return ["carrefour", "changomas"];
  const [a, b] = COMPARE_ORDER.filter((id) => id !== current);
  return [a, b];
}

/** Share of a cart's lines that every compared store must have found for a "cheapest" claim to stand. */
const COMPARE_MIN_COMMON = 0.8;

export interface StoreComparison<Id extends string = StoreId> {
  /** The cheapest store over the products all of them found; null when the claim can't be backed. */
  cheapest: Id | null;
  /** Per store: the cost of those common products only (no estimates). */
  totals: Map<Id, number>;
}

/**
 * Compare stores like for like: only products every store actually found
 * count, never our estimate for one a store doesn't have (a chain missing a
 * few items would otherwise look cheapest). Every store must be priced and
 * share most of the list; otherwise there is no "cheapest".
 */
export function compareStores<Id extends string>(carts: { id: Id; lines: readonly ResolvedLine[] | null }[]): StoreComparison<Id> {
  const totals = new Map<Id, number>();
  if (carts.length < 2 || carts.some((c) => !c.lines || !c.lines.length)) return { cheapest: null, totals };
  const found = carts.map((c) => foundCosts(c.lines!));
  const all = new Set(carts.flatMap((c) => c.lines!.map((l) => l.ingredientId)));
  const common = [...all].filter((id) => found.every((f) => f.has(id)));
  if (!common.length || common.length < all.size * COMPARE_MIN_COMMON) return { cheapest: null, totals };
  carts.forEach((c, i) => totals.set(c.id, common.reduce((s, id) => s + found[i].get(id)!, 0)));
  let cheapest: Id | null = null;
  for (const [id, t] of totals) if (cheapest === null || t < totals.get(cheapest)!) cheapest = id;
  return { cheapest, totals };
}

/** What the store charges for each product it found (no estimates), by ingredient. */
function foundCosts(lines: readonly ResolvedLine[]): Map<string, number> {
  return new Map(lines.filter((l) => l.status === "ok" && l.cost !== undefined).map((l) => [l.ingredientId, l.cost!]));
}

/**
 * What `b` costs minus what `a` costs, over the products both found. Every figure about two stores
 * («$ 18.131 menos que Carrefour», «Con Coto te ahorrás $ 18.131») is this one, so it reads the same
 * whichever of the two is the current store and however many others are compared (the products all
 * of them found shrink with each store added).
 */
export function pairGap(a: readonly ResolvedLine[], b: readonly ResolvedLine[]): number {
  const fa = foundCosts(a);
  let gap = 0;
  for (const [id, cost] of foundCosts(b)) if (fa.has(id)) gap += cost - fa.get(id)!;
  return gap;
}

/** The badge on the cheapest store: not every chain is compared, and it says how many were. */
export function cheapestLabel(compared: number, listed: number, beforePromos = false): string {
  // With a bank promo making another store come out cheaper, this is about shelf prices, and says so.
  if (beforePromos) return "El más barato sin promos";
  return compared < listed ? `El más barato de ${compared}` : "El más barato hoy";
}

// --- What the screens show ------------------------------------------------------------------

/** The parts of a cart (cart-client's CartView) a comparison reads. */
export interface ComparableCart {
  status: "idle" | "loading" | "ok" | "error";
  stale: boolean;
  data: { lines: readonly ResolvedLine[] } | null;
  total: number;
  request: { lines: readonly unknown[] } | null;
  /** The whole list is being asked again (pull to refresh, retry, or every line out of date) while the old one shows. */
  refreshing: boolean;
  /** Part of `total` is our estimate for lines the store hasn't answered (yet, or for this amount) or failed on (cart-client). */
  estimated: boolean;
}

/** Every requested line has an answer (current or last known): nothing is priced with our estimate for lack of one. */
const complete = (cart: ComparableCart) => !!cart.data && cart.data.lines.length >= (cart.request?.lines.length ?? 0);

/**
 * The current store's list is in: every line answered (or the request ended). Comparisons start
 * then, so they never compete with the list the person is looking at. A list that is all old lines
 * being asked again (a relaunch after FRESH_TTL, a new week, pull to refresh) is complete but not in:
 * it is `refreshing`, and the comparisons wait for it.
 */
export function mainSettled(cart: ComparableCart): boolean {
  if (cart.status === "ok" || cart.status === "error") return true;
  return cart.status === "loading" && !cart.refreshing && complete(cart) && !!cart.request?.lines.length;
}

/**
 * Priced like for like: the store answered every line of this request, now (not saved prices being refreshed,
 * none it failed on or still to answer) and not mostly with failures. A cart with a part at our estimate isn't
 * compared: no "cheapest" next to a total that says «estimado».
 */
export function comparable(cart: ComparableCart | null): readonly ResolvedLine[] | null {
  if (!cart || cart.status !== "ok" || cart.stale || cart.estimated || !cart.data?.lines.length) return null;
  return storeHealth(cart.data.lines).down ? null : cart.data.lines;
}

/** One row of «Cambiar de súper». */
export type CompareState =
  /** `estimated`: part of the total is our estimate (lines the store failed on or hasn't answered): the row says «estimado». */
  | { kind: "priced"; total: number; estimated: boolean }
  /** `done` of `of` products answered so far. */
  | { kind: "loading"; done: number; of: number }
  | { kind: "failed"; reason: string }
  /** Not compared (yet): one tap compares it. */
  | { kind: "idle" };

/** What a store's row says, from its cart (null: never asked). */
export function compareState(cart: ComparableCart | null): CompareState {
  if (!cart) return { kind: "idle" };
  const lines = cart.data?.lines ?? [];
  const down = lines.length > 0 && storeHealth(lines).down;
  const of = cart.request?.lines.length ?? 0;
  const whole = complete(cart) && !down;
  const priced = { kind: "priced" as const, total: cart.total, estimated: cart.estimated };
  switch (cart.status) {
    case "ok":
      // Answered, mostly with failures: resolveCart stopped asking a store that kept failing.
      return down ? { kind: "failed", reason: "No responde ahora" } : priced;
    case "loading":
      // A refresh of prices we already have keeps showing them; a first comparison counts up.
      return whole ? priced : { kind: "loading", done: Math.min(lines.length, of), of };
    case "error":
      // A rejected request is our timeout (cart-client, 25 s; 60 s for a comparison): we cut it, the store didn't
      // say it was down. The lines it never answered come back as "error" lines (our estimate), which can make it
      // look down; it still took too long. A few of them: the total, «estimado».
      if (whole) return priced;
      return { kind: "failed", reason: "Tardó demasiado en responder" };
    default:
      // Not asked and something is out of date (saved prices older than FRESH_TTL, or never priced): showing
      // the old total would pass it off as today's. A store whose saved prices are all current is "ok".
      return { kind: "idle" };
  }
}

/** The comparison's line in the Compras total card. */
export type CompareSummary<Id extends string = StoreId> =
  /** The automatic comparisons are still running. */
  | { kind: "pending"; text: string }
  /** The current store is the cheapest of the ones priced. `tied`: another one costs the same (no store is "the cheapest"). */
  | { kind: "cheapest"; text: string; tied: boolean }
  /** Another store is cheaper: the link to change says by how much. `tied`: another one costs the same as it. */
  | { kind: "saving"; id: Id; saving: number; text: string; tied: boolean };

/** "Día", "Día y Carrefour", "Día, Jumbo y Carrefour". */
export function listNames(names: string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
}

/**
 * Compare the priced carts (the current one among them) like for like and say it in money:
 * «El más barato de los 3 que comparamos · $ 19.578 menos que Carrefour» or «Con Coto te ahorrás $ 19.578».
 * Which store is the cheapest is decided over the products all of them found (compareStores); the money is
 * between two stores, over the products both found (pairGap): against the closest one, or at the cheapest.
 * Null when there is nothing to back a claim.
 */
export function compareSummary<Id extends string>({
  current,
  carts,
  pending,
  name,
}: {
  current: Id;
  /**
   * Every compared store, the current one included; `lines` null when it isn't priced (see comparable).
   * `total`: what its row shows (our estimate included for products it doesn't have).
   */
  carts: { id: Id; lines: readonly ResolvedLine[] | null; total?: number }[];
  /** Stores compared by default that are still loading. */
  pending: Id[];
  name: (id: Id) => string;
}): CompareSummary<Id> | null {
  if (pending.length) return { kind: "pending", text: `Comparando con ${listNames(pending.map(name))}…` };
  const priced = carts.filter((c) => c.lines);
  if (!priced.some((c) => c.id === current)) return null;
  const { cheapest, totals } = compareStores(priced);
  if (!cheapest) return null;
  // Whole pesos, as shown: the stores at the lowest like-for-like cost (more than one is a tie).
  const min = Math.round(totals.get(cheapest)!);
  const lowest = [...totals.keys()].filter((id) => Math.round(totals.get(id)!) === min);
  if (!agreesWithRows(priced, lowest)) return null;
  const lines = new Map(priced.map((c) => [c.id, c.lines!]));
  const mine = lines.get(current)!;
  if (!lowest.includes(current)) {
    const best = lowest[0];
    const saving = Math.round(pairGap(lines.get(best)!, mine));
    return saving > 0 ? { kind: "saving", id: best, saving, text: `Con ${name(best)} te ahorrás ${formatArs(saving)}`, tied: lowest.length > 1 } : null;
  }
  const lead = `El más barato de ${totals.size}`;
  // A tie is said as one: neither store is "the cheapest" on its own.
  const tiedWith = lowest.find((id) => id !== current);
  if (tiedWith) return { kind: "cheapest", text: `${lead}, igual que ${name(tiedWith)}`, tied: true };
  // The closest store: the smallest claim in money.
  const [next] = priced
    .filter((c) => c.id !== current)
    .map((c) => ({ id: c.id, diff: Math.round(pairGap(mine, c.lines!)) }))
    .sort((a, b) => a.diff - b.diff);
  if (next.diff > 0) return { kind: "cheapest", text: `${lead} · ${formatArs(next.diff)} menos que ${name(next.id)}`, tied: false };
  if (next.diff === 0) return { kind: "cheapest", text: `${lead}, igual que ${name(next.id)}`, tied: true };
  // Cheaper overall but not against that store on the products both have: no figure.
  return { kind: "cheapest", text: lead, tied: false };
}

/**
 * The like-for-like winner is also the lowest total on its row. Those totals add our estimate for what a
 * store doesn't have, so a store missing a few products can show less than the one we'd call cheapest:
 * then neither the badge nor a figure is said (they would contradict the numbers right next to them).
 */
function agreesWithRows<Id extends string>(priced: { id: Id; total?: number }[], lowest: Id[]): boolean {
  const shown = (id: Id) => priced.find((c) => c.id === id)?.total;
  if (priced.some((c) => c.total === undefined)) return true;
  const top = Math.max(...lowest.map((id) => Math.round(shown(id)!)));
  return priced.every((c) => lowest.includes(c.id) || Math.round(c.total!) > top);
}

/**
 * A store already priced beats sending the list to `target` with its promo: it has at least as much of the
 * list and comes to no more than `target.net`. Measured on the picker's own totals (not the like-for-like
 * summary, which goes quiet when the stores compared share too little of the list), so comparing more
 * stores never switches it off. `own` and the target itself don't count.
 */
export function beatenByPriced<Id extends string>(rows: readonly { id: Id; state: CompareState; notFound: number }[], own: Id, target: { store: Id; net: number; missing: number }): boolean {
  return rows.some((r) => r.id !== own && r.id !== target.store && r.state.kind === "priced" && !r.state.estimated && r.notFound <= target.missing && r.state.total <= target.net);
}
