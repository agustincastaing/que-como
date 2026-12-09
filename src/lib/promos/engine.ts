// The savings engine: for each day × store × payment method, what the week's
// cart really costs with the bank and wallet promos the person can use.
// Pure and deterministic, like the planner. Design: docs/PROMOS.md §3,
// with the product decisions of §4: online purchase only, one payment per
// purchase (splitting the payment is phase 2), cuotas shown but never counted.
//
//   base(p)  = cart total − the aisles p excludes (carnicería)
//   p applies when base(p) ≥ its minimum
//   benefit  = min(base × pct, what's left of each cap this period)
//   + the promos that explicitly stack on p ("Extra BNA" on "MODO martes"), same payment
//   only confidence alta/media counts; a promo reported on this phone counts as baja
//
// The cart total is never changed: a reintegro is money back later ("te
// devuelven $X"), so `net` is what the purchase ends up costing.

import type { IngredientCategory, StoreId } from "../types";
import { dayRange, weekdayOf } from "../calendar";
import { effectiveConfidence, freshness, runsOn, showable } from "./feed-schema";
import { type Match, matchPromo } from "./match";
import type { Cap, CapUsage, ExclusionTag, Issuer, Promo, PromoFeed, UserWallet } from "./types";
import { periodKey } from "./wallet";

/** A store's cart, as Compras resolved it. */
export interface StoreCart {
  store: StoreId;
  total: number;
  /** Total per aisle, to take out what a promo excludes. */
  aisles: Partial<Record<IngredientCategory, number>>;
}

/** What each exclusion takes out of the cart. Our carts are food only: no alcohol, electro, perfumería or limpieza. */
const EXCLUDED_AISLES: Record<ExclusionTag, IngredientCategory[]> = {
  carniceria: ["carniceria"],
  "bebidas-alcoholicas": [],
  electro: [],
  perfumeria: [],
  limpieza: [],
  otras: [],
};

export interface Applied {
  promo: Promo;
  /** Benefit before caps. */
  raw: number;
  /** Benefit counted (after caps), whole pesos. */
  amount: number;
  /** The cap that bit, if one did. */
  cappedBy?: Cap;
  /** A cap over days/weeks/months whose use so far we don't know: say "hasta". */
  unknownUse: boolean;
  /** What's been used of the periodic cap this period (from CapUsage), when known. */
  used?: number;
}

export interface Option {
  day: string;
  store: StoreId;
  /** The cart total at the store (what's paid at checkout). */
  total: number;
  /** What the main promo applies to. */
  base: number;
  excluded: { tag: ExclusionTag; amount: number }[];
  match: Match;
  /** The main promo first, then the ones stacked on it. */
  applied: Applied[];
  savings: number;
  /** What the purchase ends up costing: total − savings. */
  net: number;
  /** "reintegro" when any part comes back later. */
  settlement: Promo["settlement"];
  /** The lowest of what's applied. */
  confidence: "alta" | "media";
  /** "hasta": a periodic cap whose use we don't know. */
  upTo: boolean;
  /** "si tenés crédito Visa": the person said "No sé". */
  conditional?: string;
}

/** A promo the person could use that day that doesn't add to the savings, and why. */
export interface Mention {
  day: string;
  store: StoreId;
  promo: Promo;
  match: Match;
  why: "cuotas" | "baja" | "minimo" | "tope";
  /** For "minimo": what's missing to reach it. */
  shortBy?: number;
}

export interface DayPlan {
  day: string;
  /** Every counted option, best first. */
  options: Option[];
  best: Option | null;
  mentions: Mention[];
}

export interface EngineInput {
  promos: readonly Promo[];
  issuers: ReadonlyMap<string, Issuer>;
  wallet: UserWallet | null;
  capUsage: readonly CapUsage[];
  /** The person's store first. */
  carts: readonly StoreCart[];
  days: readonly string[];
  today: string;
  reported?: ReadonlySet<string>;
}

const NONE: ReadonlySet<string> = new Set();

/** What's left of a promo's caps for this method on this day. */
function capLeft(promo: Promo, match: Match, day: string, usage: readonly CapUsage[]) {
  let left = Infinity;
  let binding: Cap | undefined;
  let unknownUse = false;
  let used: number | undefined;
  for (const cap of promo.caps) {
    let room = cap.amount;
    if (cap.period !== "compra") {
      const u = usage.find((x) => x.key === capKey(promo, match, cap, day));
      if (u?.origin === "agotado") room = 0;
      else if (u) {
        room = cap.amount - u.used;
        used = u.used;
      } else unknownUse = true;
    }
    if (room < left) {
      left = room;
      binding = cap;
    }
  }
  return { left: Math.max(0, left), binding, unknownUse, used };
}

/** CapUsage key: `${group}:${who}:${period}` ("modo-dia:galicia:2026-11"). */
export function capKey(promo: Pick<Promo, "id" | "stacking" | "validFrom" | "validTo">, match: Match, cap: Cap, day: string): string {
  const group = promo.stacking.exclusiveGroup ?? promo.id;
  const who = cap.per === "banco" ? match.method.issuer : cap.per === "cuenta" || cap.per === "tarjeta" ? match.method.id : "persona";
  return `${group}:${who}:${cap.period === "compra" ? "compra" : periodKey(cap.period, day, promo)}`;
}

function exclusions(promo: Promo, cart: StoreCart) {
  const excluded: Option["excluded"] = [];
  for (const tag of promo.excludes) {
    const amount = EXCLUDED_AISLES[tag].reduce((s, a) => s + (cart.aisles[a] ?? 0), 0);
    if (amount > 0) excluded.push({ tag, amount: Math.round(amount) });
  }
  return { excluded, base: Math.max(0, cart.total - excluded.reduce((s, e) => s + e.amount, 0)) };
}

/** The benefit of one promo on `base`, or why it doesn't add up. */
function benefitOf(promo: Promo, match: Match, base: number, day: string, usage: readonly CapUsage[]): Applied | { why: "minimo"; shortBy: number } | { why: "tope" } | null {
  if (promo.benefit.type === "cuotas") return null;
  if (promo.minPurchase && base < promo.minPurchase) return { why: "minimo", shortBy: Math.ceil(promo.minPurchase - base) };
  const raw = promo.benefit.type === "porcentaje" ? (base * promo.benefit.pct) / 100 : promo.benefit.amount;
  const { left, binding, unknownUse, used } = capLeft(promo, match, day, usage);
  if (left <= 0) return { why: "tope" };
  const amount = Math.floor(Math.min(raw, left));
  return { promo, raw: Math.round(raw), amount, ...(raw > left && binding ? { cappedBy: binding } : {}), unknownUse, ...(used !== undefined ? { used } : {}) };
}

const confRank = { alta: 0, media: 1, baja: 2 } as const;

/** Ordering of two options for the same purchase: lower net, then en el acto, then no condition, then the person's store. */
function better(a: Option, b: Option, ownStore?: StoreId): number {
  return (
    a.net - b.net ||
    Number(a.settlement === "reintegro") - Number(b.settlement === "reintegro") ||
    Number(!!a.conditional) - Number(!!b.conditional) ||
    confRank[a.confidence] - confRank[b.confidence] ||
    Number(a.store !== ownStore) - Number(b.store !== ownStore) ||
    a.applied.length - b.applied.length
  );
}

/** Every option for every day. Days with nothing counted have `best: null`. */
export function planDays(input: EngineInput): DayPlan[] {
  const { promos, issuers, wallet, capUsage, carts, days, today } = input;
  const reported = input.reported ?? NONE;
  const own = carts[0]?.store;
  const usable = promos.filter((p) => showable(p, today));
  const matches = new Map(usable.map((p) => [p.id, matchPromo(p, wallet, issuers)]));

  return days.map((day) => {
    const wd = weekdayOf(day);
    const running = usable.filter((p) => runsOn(p, day, wd) && matches.get(p.id)!.length);
    const options: Option[] = [];
    const mentions: Mention[] = [];
    for (const cart of carts) {
      if (!(cart.total > 0)) continue;
      const here = running.filter((p) => p.stores.includes(cart.store));
      for (const promo of here) {
        for (const match of matches.get(promo.id)!) {
          const conf = effectiveConfidence(promo, reported);
          if (promo.benefit.type === "cuotas") {
            mentions.push({ day, store: cart.store, promo, match, why: "cuotas" });
            continue;
          }
          if (conf === "baja") {
            mentions.push({ day, store: cart.store, promo, match, why: "baja" });
            continue;
          }
          const { excluded, base } = exclusions(promo, cart);
          const main = benefitOf(promo, match, base, day, capUsage);
          if (!main) continue;
          if ("why" in main) {
            mentions.push({ day, store: cart.store, promo, match, ...main });
            continue;
          }
          const applied: Applied[] = [main];
          // Promos that say they stack on this one, paid with the same method.
          for (const extra of here) {
            if (extra === promo || !extra.stacking.stacksWith?.includes(promo.id)) continue;
            if (extra.stacking.exclusiveGroup && extra.stacking.exclusiveGroup === promo.stacking.exclusiveGroup) continue;
            if (effectiveConfidence(extra, reported) === "baja") continue;
            const m = matches.get(extra.id)!.find((x) => x.method.id === match.method.id && (!x.via || x.via === match.via));
            if (!m) continue;
            const b = benefitOf(extra, m, exclusions(extra, cart).base, day, capUsage);
            if (b && !("why" in b) && b.amount > 0) applied.push(b);
          }
          const option = (parts: Applied[]): Option | null => {
            const savings = Math.min(cart.total, parts.reduce((s, a) => s + a.amount, 0));
            if (savings <= 0) return null;
            return {
              day,
              store: cart.store,
              total: Math.round(cart.total),
              base: Math.round(base),
              excluded,
              match,
              applied: parts,
              savings,
              net: Math.round(cart.total) - savings,
              settlement: parts.some((a) => a.promo.settlement === "reintegro") ? "reintegro" : "en-el-acto",
              confidence: parts.every((a) => effectiveConfidence(a.promo, reported) === "alta") ? "alta" : "media",
              upTo: parts.some((a) => a.unknownUse),
              ...(match.conditional ? { conditional: match.conditional } : {}),
            };
          };
          const full = option(applied);
          if (full) options.push(full);
          // An "Extra" with less confidence than the main promo: keep the certain part on its own too,
          // so what can be promised (alta) doesn't vanish with it.
          if (full && full.confidence === "media" && applied.length > 1 && conf === "alta") {
            const sure = option(applied.filter((a, i) => i === 0 || effectiveConfidence(a.promo, reported) === "alta"));
            if (sure && sure.confidence === "alta") options.push(sure);
          }
        }
      }
    }
    options.sort((a, b) => better(a, b, own));
    // One mention per promo, store and reason (several cards can meet the same promo).
    const said = new Set<string>();
    const unique = mentions.filter((m) => {
      const k = `${m.promo.id}|${m.store}|${m.why}`;
      return said.has(k) ? false : (said.add(k), true);
    });
    return { day, options, best: options[0] ?? null, mentions: unique };
  });
}

/** What the purchase costs at the person's own store on `d`: its best option that passes `ok`, else its plain total. */
function ownNet(d: DayPlan, own: StoreId, ownTotal: number, ok: (o: Option) => boolean = () => true) {
  const mine = d.options.find((o) => o.store === own && ok(o));
  return Math.min(Math.round(ownTotal), mine?.net ?? Infinity);
}

/**
 * The best option over `window` (the days it makes sense to shop). `strict`
 * keeps only what can be promised without a doubt: confidence alta, no "si
 * tenés…". `sure` only drops the "si tenés…" ones. `store` limits it to one store.
 * With `ownTotal` (the person's cart at `own`), another store only counts when
 * it ends up cheaper than buying at their own store that day: a store without a
 * promo has no option, so its plain price has to be put in here.
 */
export function pickBest(
  days: readonly DayPlan[],
  window: ReadonlySet<string>,
  { strict = false, sure = strict, store, own, ownTotal }: { strict?: boolean; sure?: boolean; store?: StoreId; own?: StoreId; ownTotal?: number } = {},
): Option | null {
  let best: Option | null = null;
  const ok = (o: Option) => (!store || o.store === store) && (!strict || o.confidence === "alta") && (!sure || !o.conditional);
  for (const d of days) {
    if (!window.has(d.day)) continue;
    const bar = own && ownTotal && ownTotal > 0 ? ownNet(d, own, ownTotal, ok) : Infinity;
    for (const o of d.options) {
      if (!ok(o)) continue;
      if (o.store !== own && o.net >= bar) continue;
      // Ties go to the later day: closer to the start, fresher food.
      if (!best || better(o, best, own) < 0 || (better(o, best, own) === 0 && o.day > best.day)) best = o;
    }
  }
  return best;
}

/**
 * Every day in `window` on which `best` is worth exactly the same (same store, net, way to pay and terms),
 * earliest first; `best` itself when its day isn't in the window. pickBest gives a tie to the later day, so
 * without this a promo that runs all week would tell someone standing there today to wait for nothing.
 * When `today` is worth the same with ANOTHER way to pay, today stands alone, with its own way: the days
 * aren't joined (the line under them names one way to pay), and nobody waits for the same money.
 */
export function bestDays(days: readonly DayPlan[], window: ReadonlySet<string>, best: Option, today?: string): Option[] {
  const sameWorth = (o: Option) =>
    o.store === best.store && Math.round(o.net) === Math.round(best.net) && o.settlement === best.settlement && !!o.upTo === !!best.upTo && (o.conditional ?? "") === (best.conditional ?? "");
  const same = (o: Option) => sameWorth(o) && o.match.method.id === best.match.method.id && o.match.via === best.match.via;
  if (!window.has(best.day)) return [best];
  const out: Option[] = [];
  for (const d of days) {
    if (!window.has(d.day)) continue;
    const o = d.day === best.day ? best : d.options.find(same);
    if (o) out.push(o);
  }
  if (today && window.has(today) && !out.some((o) => o.day === today)) {
    // (As sure as the best one: pickBest may have preferred the later day for being confirmed.)
    const now = days.find((d) => d.day === today)?.options.find((o) => sameWorth(o) && o.confidence === best.confidence);
    if (now) return [now];
  }
  return out.length ? out.sort((x, y) => (x.day < y.day ? -1 : 1)) : [best];
}

// ---------------------------------------------------------------------------
// "Si comprás hoy, te arriesgás a perder unos $X"

export interface Risk {
  /** Rounded down to $100. */
  amount: number;
  /** Today at the person's store with their best method, even if not certain (null = no promo today). */
  today: Option | null;
  best: Option;
  /** The cart total today, at the person's store. */
  total: number;
}

/** Below this, it isn't worth interrupting the handoff. */
export function riskThreshold(total: number) {
  return Math.max(1500, total * 0.03);
}

/**
 * Buying today vs the best day in the window, at the person's own store (the
 * cart being handed off), counting only what's certain. Null when today is
 * already the best, or the difference is too small to mention.
 */
export function riskOf(days: readonly DayPlan[], window: ReadonlySet<string>, store: StoreId, today: string, total: number): Risk | null {
  if (!(total > 0)) return null;
  const best = pickBest(days, window, { strict: true, store });
  if (!best || best.day === today) return null;
  // Today counts everything that might apply (media, "si tenés…"): the difference can only come out smaller.
  const now = pickBest(days, new Set([today]), { store });
  const amount = Math.floor(((now?.net ?? total) - best.net) / 100) * 100;
  if (amount < riskThreshold(total)) return null;
  return { amount, today: now, best, total };
}

// ---------------------------------------------------------------------------
// The whole picture for a screen

export type AdviceStatus =
  /** Never answered "¿Con qué pagás?" (or skipped it). */
  | "sin-billetera"
  /** "No tengo tarjetas ni billeteras". */
  | "sin-tarjetas"
  /** The feed is older than 72 h: promos without figures, "a confirmar al pagar". */
  | "sin-confirmar"
  /** Wallet and fresh feed, but nothing counts in this window. */
  | "sin-promos"
  | "ok";

export interface Unconfirmed {
  promo: Promo;
  store: StoreId;
  /** The days in the strip it runs. */
  days: string[];
  match: Match;
}

export interface Advice {
  status: AdviceStatus;
  /** Empty unless status is "ok" or "sin-promos": no figures from an old feed, ever. */
  days: DayPlan[];
  window: string[];
  /** Best over the window (alta and media; may carry "si tenés…"). */
  best: Option | null;
  /** Without a best in the window: the best later in the strip (next purchase), so the card never says there's none this week when there is. */
  later?: Option | null;
  /** For "sin-confirmar": what would apply, without numbers. */
  unconfirmed: Unconfirmed[];
  /** The person's store and its cart total, what another store's option is compared against. */
  own?: { store: StoreId; total: number };
}

export interface AdviceInput extends Omit<EngineInput, "days" | "promos"> {
  feed: PromoFeed;
  /** The strip: today and the next days. */
  days: readonly string[];
  /** Subset of `days` when shopping makes sense (today until the week starts). */
  window: readonly string[];
  now: Date;
}

export function advise(input: AdviceInput): Advice {
  const { wallet, feed, days, now } = input;
  const window = [...input.window];
  const empty: Advice = { status: "sin-billetera", days: [], window, best: null, unconfirmed: [] };
  if (!wallet || wallet.status === "salteado") return empty;
  if (wallet.status === "sin-tarjetas") return { ...empty, status: "sin-tarjetas" };
  if (freshness(feed, now).stale) {
    const unconfirmed: Unconfirmed[] = [];
    const reported = input.reported ?? NONE;
    for (const promo of feed.promos) {
      if (!showable(promo, input.today) || promo.benefit.type === "cuotas" || effectiveConfidence(promo, reported) === "baja") continue;
      const match = matchPromo(promo, wallet, input.issuers)[0];
      if (!match) continue;
      for (const cart of input.carts) {
        if (!promo.stores.includes(cart.store)) continue;
        const on = days.filter((d) => runsOn(promo, d, weekdayOf(d)));
        if (on.length) unconfirmed.push({ promo, store: cart.store, days: on, match });
      }
    }
    return { ...empty, status: "sin-confirmar", unconfirmed };
  }
  const planned = planDays({ ...input, promos: feed.promos, days });
  const first = input.carts[0];
  const own = first ? { store: first.store, total: Math.round(first.total) } : undefined;
  const vs = { own: own?.store, ownTotal: own?.total };
  const best = pickBest(planned, new Set(window), vs);
  if (best) return { status: "ok", days: planned, window, best, unconfirmed: [], own };
  const later = pickBest(planned, new Set(days.filter((d) => !window.includes(d))), vs);
  return { status: "sin-promos", days: planned, window, best: null, later, unconfirmed: [], own };
}

// ---------------------------------------------------------------------------
// Without a cart: the store step and the counters

/** Showable promos for this wallet that run some day in `days`, counted ones only (no cuotas, no baja). */
export function promosFor(promos: readonly Promo[], wallet: UserWallet | null, issuers: ReadonlyMap<string, Issuer>, days: readonly string[], { stores, reported = NONE }: { stores?: readonly StoreId[]; reported?: ReadonlySet<string> } = {}): Promo[] {
  const today = days[0];
  return promos.filter(
    (p) =>
      showable(p, today) &&
      p.benefit.type !== "cuotas" &&
      effectiveConfidence(p, reported) !== "baja" &&
      (!stores || p.stores.some((s) => stores.includes(s))) &&
      days.some((d) => runsOn(p, d, weekdayOf(d))) &&
      matchPromo(p, wallet, issuers).length > 0,
  );
}

const pctOf = (p: Promo) => (p.benefit.type === "porcentaje" ? p.benefit.pct : 0);
/** Highest %, then lowest minimum, then most certain. */
const byHighlight = (a: Promo, b: Promo) => pctOf(b) - pctOf(a) || (a.minPurchase ?? 0) - (b.minPurchase ?? 0) || confRank[a.confidence] - confRank[b.confidence];

/** The best promo of a store for this wallet (highest %, then lowest minimum), for the store step. */
export function storeHighlight(promos: readonly Promo[], store: StoreId, wallet: UserWallet | null, issuers: ReadonlyMap<string, Issuer>, days: readonly string[], reported?: ReadonlySet<string>): { promo: Promo; match: Match } | null {
  const found = promosFor(promos, wallet, issuers, days, { stores: [store], reported }).sort(byHighlight)[0];
  if (!found) return null;
  return { promo: found, match: matchPromo(found, wallet, issuers)[0] };
}

/** Days the payment and store steps both look at: "esta semana" is today and the next 6. */
export const PROMO_STEP_DAYS = 7;

export interface StorePromos {
  store: StoreId;
  /** Its best promo, the one the store step shows. */
  best: { promo: Promo; match: Match };
  /** Every promo counted at this store (the best included). */
  count: number;
  /** Their ids, best first. */
  ids: string[];
}

export interface PromoSummary {
  /** Distinct promos: what "Hay N promos" counts. One MODO promo at five stores is one promo. */
  total: number;
  /** Only the stores with at least one promo, in the order given. */
  stores: StorePromos[];
}

/**
 * The one set both onboarding steps talk about: the payment step counts it
 * ("Hay 3 promos para vos esta semana en Carrefour y ChangoMás") and the store
 * step shows it, store by store (best one, "y 1 más"). Same days, same stores,
 * same rules as promosFor, so the two can't drift apart: every promo counted is
 * under at least one store, and every promo under a store is counted once.
 */
export function promoSummary(promos: readonly Promo[], wallet: UserWallet | null, issuers: ReadonlyMap<string, Issuer>, days: readonly string[], stores: readonly StoreId[], reported?: ReadonlySet<string>): PromoSummary {
  const found = promosFor(promos, wallet, issuers, days, { stores, reported });
  const out: StorePromos[] = [];
  for (const store of stores) {
    const here = found.filter((p) => p.stores.includes(store)).sort(byHighlight);
    if (!here.length) continue;
    out.push({ store, best: { promo: here[0], match: matchPromo(here[0], wallet, issuers)[0] }, count: here.length, ids: here.map((p) => p.id) });
  }
  return { total: new Set(out.flatMap((x) => x.ids)).size, stores: out };
}

export interface Headline {
  option: Option;
  /** After the shopping window (the next purchase). */
  later: boolean;
  /** The option is at another store: how much less it ends up costing than at the person's own store that day. */
  cheaperThan?: { store: StoreId; amount: number };
}

/**
 * What the "Mejor día para comprar" card leads with: the best option in the
 * shopping window, or else the best later in the strip (`later`), so a promo
 * on Thursday is shown with its figure instead of "hoy y mañana no hay".
 * Null: nothing to say with a figure.
 */
export function headlineOption(advice: Pick<Advice, "status" | "best" | "later"> & Partial<Pick<Advice, "days" | "own">>): Headline | null {
  if (advice.status !== "ok" && advice.status !== "sin-promos") return null;
  const option = advice.best ?? advice.later ?? null;
  if (!option) return null;
  const head: Headline = { option, later: !advice.best };
  const cheaperThan = cheaperThanOwn(advice, option);
  if (cheaperThan) head.cheaperThan = cheaperThan;
  return head;
}

/**
 * How much less `option` (at another store) ends up costing than the person's own store on that same day,
 * with whatever promo their store has that day. Undefined at their own store, or when it isn't less.
 */
export function cheaperThanOwn(advice: Partial<Pick<Advice, "days" | "own">>, option: Option): Headline["cheaperThan"] {
  const own = advice.own;
  const day = advice.days?.find((d) => d.day === option.day);
  if (!own || own.total <= 0 || !day || option.store === own.store) return undefined;
  const amount = ownNet(day, own.store, own.total) - option.net;
  return amount > 0 ? { store: own.store, amount } : undefined;
}

/** More of the list missing at a store than this share, and its total can't be held against the person's own (as cart-compare refuses to). */
const UNBACKED = 0.2;

/**
 * What the best-day card leads with: headlineOption, unless that is another store missing too much of the
 * list, or another store for the next purchase (by then the list is another one). Then the best at the
 * person's own store over the same days (the shopping window, or the days after it for a «later» headline),
 * or nothing.
 */
export function backedHeadline(
  advice: Pick<Advice, "status" | "best" | "later" | "days"> & Partial<Pick<Advice, "own">>,
  win: { window: readonly string[]; days: readonly string[] },
  own: StoreId,
  missingAt: (store: StoreId) => number = () => 0,
  lines = 0,
): Headline | null {
  const head = headlineOption(advice);
  if (!head || head.option.store === own) return head;
  if (!head.later && (!lines || missingAt(head.option.store) <= lines * UNBACKED)) return head;
  const window = new Set(win.window);
  const mine = pickBest(advice.days, head.later ? new Set(win.days.filter((d) => !window.has(d))) : window, { store: own });
  return mine ? { option: mine, later: head.later } : null;
}

// ---------------------------------------------------------------------------
// The best-day card with no figure to lead with: one quiet line, never a false "no hay"

/** What the quiet line says, most useful first. */
export type QuietPick =
  /** A promo for this person at a priced store this week whose minimum this cart doesn't reach. */
  | { kind: "minimo"; day: string; store: StoreId; promo: Promo; match: Match; shortBy: number }
  /** A promo for this person at a store whose cart isn't priced yet: no figure, named as the store step names it. */
  | { kind: "sin-precio"; day: string; store: StoreId; promo: Promo; match: Match }
  /** A promo that applies to this cart, after the strip: for the next purchase. */
  | { kind: "proxima"; day: string; store: StoreId; promo: Promo; match: Match }
  /** A promo at another store that applies, but the cart there still costs more than at the person's own. */
  | { kind: "mas-caro"; day: string; store: StoreId; promo: Promo; match: Match; own: StoreId }
  /** A promo through an app the person doesn't have ("¿Tenés MODO?"). */
  | { kind: "app"; day: string; store: StoreId; promo: Promo; via: string }
  /** Nothing for these stores until `until`. */
  | { kind: "nada"; until: string };

export interface QuietInput {
  promos: readonly Promo[];
  issuers: ReadonlyMap<string, Issuer>;
  wallet: UserWallet | null;
  capUsage: readonly CapUsage[];
  /** The carts Compras has, the person's first; a total of 0 is a store not priced yet. */
  carts: readonly StoreCart[];
  /** The days the strip shows. */
  strip: readonly string[];
  today: string;
  reported?: ReadonlySet<string>;
}

/**
 * The line under Compras when the card has no figure to lead with. It looks at
 * the same 7 days the onboarding counter counted, so the app never says "no hay"
 * minutes after saying "Hay 1 promo". Priced stores go through the engine (a
 * minimum not reached says what's missing, a used-up cap says nothing); a store
 * without a price is named the way the store step names it. The person's own
 * promos come before "¿Tenés MODO?".
 */
export function quietPromo(input: QuietInput): QuietPick {
  const { promos, issuers, wallet, capUsage, carts, strip, today } = input;
  const reported = input.reported ?? NONE;
  const week = dayRange(today, Math.max(PROMO_STEP_DAYS, strip.length));
  const inStrip = new Set(strip);
  const priced = carts.filter((c) => c.total > 0);
  const own = carts[0];
  const plan = priced.length ? planDays({ promos, issuers, wallet, capUsage, carts: priced, days: week, today, reported }) : [];

  // In the strip first, then later; within a day, the engine's order.
  const byDay = [...plan].sort((a, b) => Number(!inStrip.has(a.day)) - Number(!inStrip.has(b.day)) || (a.day < b.day ? -1 : 1));
  const min = byDay.flatMap((d) => d.mentions.filter((m) => m.why === "minimo"))[0];
  if (min) return { kind: "minimo", day: min.day, store: min.store, promo: min.promo, match: min.match, shortBy: min.shortBy ?? 0 };

  const unpriced = carts.filter((c) => !(c.total > 0)).map((c) => c.store);
  const named = promoSummary(promos, wallet, issuers, week, unpriced, reported).stores[0];
  if (named) {
    const day = week.find((d) => runsOn(named.best.promo, d, weekdayOf(d)))!;
    return { kind: "sin-precio", day, store: named.store, ...named.best };
  }

  let dearer: QuietPick | null = null;
  for (const d of byDay) {
    for (const o of d.options) {
      const cheaper = !own || o.store === own.store || !(own.total > 0) || o.net < ownNet(d, own.store, own.total);
      const pick = { day: d.day, store: o.store, promo: o.applied[0].promo, match: o.match };
      if (cheaper && !inStrip.has(d.day)) return { kind: "proxima", ...pick };
      if (!cheaper && !dearer && own) dearer = { kind: "mas-caro", ...pick, own: own.store };
    }
  }
  if (dearer) return dearer;

  const stores = carts.map((c) => c.store);
  const has = (w: string) => !!wallet?.methods.some((m) => m.id === `wallet:${w}`);
  for (const p of promos) {
    if (!showable(p, today) || p.benefit.type !== "porcentaje" || effectiveConfidence(p, reported) === "baja") continue;
    const store = stores.find((st) => p.stores.includes(st));
    const via = p.requires.find((r) => r.via && !r.issuers?.length && !r.kinds?.length && !r.networks?.length)?.via;
    const day = week.find((d) => runsOn(p, d, weekdayOf(d)));
    if (store && via && day && !has(via)) return { kind: "app", day, store, promo: p, via };
  }
  return { kind: "nada", until: week[week.length - 1] };
}
