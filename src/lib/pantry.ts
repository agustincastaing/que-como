// The pantry ("Despensa"): what's already at home, per ingredient, with how
// much and since when. Pure: no storage, no React.
//
// An entry with an amount covers that much of the week's need (the cart buys
// the rest); one without ("ya lo tengo", "tengo lo básico") covers any amount,
// as the old all-or-nothing tick did. Each entry goes off `since` + the
// ingredient's shelf life (meat and fish count as frozen, like the planner).
//
// Starting a new week (`carryOver`): what the week drew from the pantry comes
// out of it, and, when the list went to the store, what its packs left over
// (bought − needed) goes in, so next week's cart doesn't buy it again. Anything
// gone off by then is dropped.

import { catalog, ingredientsById } from "./catalog";
import { addDays, daysBetween, isoDay, todayIso } from "./calendar";
import { boughtAmount, effectiveShelfLife, estimateCart, packFor, type PantryInput } from "./planner";
import type { CartLineEstimate, Ingredient, Plan } from "./types";

export interface PantryItem {
  /** How much is at home, in the ingredient's unit (g, ml or u). Missing: "tengo suficiente", covers any amount. */
  qty?: number;
  /** Local date (YYYY-MM-DD) it came home. It goes off this plus the ingredient's shelf life. */
  since: string;
}

/** By ingredient id. */
export type Pantry = Record<string, PantryItem>;

/** A remainder this small (share of a pack) counts as covered: nobody buys a pack for 30 g of arroz. */
const COVERED_SLACK = 0.05;
/** Pack leftovers smaller than this share of a pack aren't worth tracking (the 100 g rounding of weight-sold items). */
const MIN_LEFTOVER = 0.1;


/** Days an ingredient keeps at home. Meat and fish go to the freezer (the planner's `effectiveShelfLife`). */
function pantryShelfLife(ingredientId: string): number {
  const ing = ingredientsById.get(ingredientId);
  return ing ? effectiveShelfLife(ing) : 0;
}

/** First day it's no longer good (YYYY-MM-DD). */
export function expiresOn(ingredientId: string, item: PantryItem): string {
  return addDays(item.since, pantryShelfLife(ingredientId));
}

/** Days from `on` (today by default) to the first day it's no longer good: 1 = today is its last day, ≤ 0 = gone off. */
export function daysLeft(ingredientId: string, item: PantryItem, on: Date | string = new Date()): number {
  const from = typeof on === "string" ? on : isoDay(on);
  return daysBetween(from, expiresOn(ingredientId, item));
}

export function isExpired(ingredientId: string, item: PantryItem, on: Date | string = new Date()): boolean {
  return daysLeft(ingredientId, item, on) <= 0;
}

/** "Vence hoy" … "vence en 12 días", "venció". Months past ~two months: "dura meses". */
export function expiryPhrase(ingredientId: string, item: PantryItem, now = new Date()): string {
  const left = daysLeft(ingredientId, item, now);
  if (left <= 0) return "Ya venció";
  if (left === 1) return "Vence hoy";
  if (left === 2) return "Vence mañana";
  if (left > 60) return "Dura meses";
  return `Vence en ${left - 1} días`;
}

const roundQty = (ing: Ingredient | undefined, qty: number) => (ing?.pack.unit === "u" ? Math.round(qty * 10) / 10 : Math.round(qty));

// ---------------------------------------------------------------------------
// Cart

export interface PantrySplit {
  /** What still has to be bought: the need minus what's at home, rounded to packs again. */
  toBuy: CartLineEstimate[];
  /** Lines the pantry covers whole ("ya lo tengo"). */
  covered: CartLineEstimate[];
}

/** One line against the pantry: the same line, a smaller one (with `fromPantry`), or null when it's covered. */
export function lessPantry(line: CartLineEstimate, item: PantryItem | undefined): CartLineEstimate | null {
  if (!item) return line;
  if (item.qty === undefined) return null;
  const ing = ingredientsById.get(line.ingredientId);
  if (!ing) return line;
  const rest = line.needed - item.qty;
  if (rest <= ing.pack.size * COVERED_SLACK) return null;
  return { ...line, needed: rest, ...packFor(rest, ing), fromPantry: item.qty };
}

/** True when `qty` at home covers a need of `needed` (what's left is within the slack). */
export function coversNeed(ingredientId: string, needed: number, qty: number): boolean {
  const ing = ingredientsById.get(ingredientId);
  return !!ing && needed - qty <= ing.pack.size * COVERED_SLACK;
}

const NICE_STEPS = [1, 5, 10, 25, 50, 100, 250, 500];

/** Step for "cuánto tenés": about a quarter pack, rounded to a friendly amount; 100 g for weight-sold items, whole units (halves for 1–2 u packs). */
export function pantryStep(ingredientId: string): number {
  const ing = ingredientsById.get(ingredientId);
  if (!ing) return 1;
  if (ing.pack.unit === "u") return ing.pack.size <= 2 ? 0.5 : 1;
  if (ing.soldByWeight) return 100;
  return NICE_STEPS.filter((n) => n <= ing.pack.size / 4).pop() ?? 1;
}

/**
 * A week's shopping lines against the pantry. Entries gone off by `on` (today
 * by default; the plan's first day when it starts later) cover nothing: the
 * list buys them again, as the pantry sheet's "Ya venció" says.
 */
export function splitByPantry(lines: CartLineEstimate[], pantry: Pantry, on: Date | string = new Date()): PantrySplit {
  const toBuy: CartLineEstimate[] = [];
  const covered: CartLineEstimate[] = [];
  const from = typeof on === "string" ? on : isoDay(on);
  for (const line of lines) {
    const item = pantry[line.ingredientId];
    const rest = lessPantry(line, item && !isExpired(line.ingredientId, item, from) ? item : undefined);
    if (rest) toBuy.push(rest);
    else covered.push(line);
  }
  return { toBuy, covered };
}

/**
 * "Ya lo tengo" ticked (enough, whatever the amount) or unticked (gone from the pantry). `on`: the day the list
 * counts the pantry from (splitByPantry). Ticked, it's theirs for that list: one that would be gone off by then
 * (last week's, or fresh food for a week that starts on Monday) counts from that day, or the tick did nothing.
 */
export function withHave(pantry: Pantry, id: string, have: boolean, now = new Date(), on = todayIso(now)): Pantry {
  const { [id]: prev, ...rest } = pantry;
  return have ? { ...rest, [id]: { since: goodSince(id, prev, now, on) } } : rest;
}

const goodSince = (id: string, prev: PantryItem | undefined, now: Date, on?: string) => {
  const since = prev?.since ?? todayIso(now);
  return on && isExpired(id, { since }, on) ? on : since;
};

/** Set how much is at home (null or ≤ 0 takes it out). Keeps the date it came home; `on`, from the list, as in withHave. */
export function withQty(pantry: Pantry, id: string, qty: number | null, now = new Date(), on?: string): Pantry {
  const { [id]: prev, ...rest } = pantry;
  if (!qty || qty <= 0) return rest;
  return { ...rest, [id]: { qty: roundQty(ingredientsById.get(id), qty), since: goodSince(id, prev, now, on) } };
}

/**
 * The onboarding "Lo que ya tenés" chips are a list of ids: entries still
 * ticked stay as they are (amount and date), new ticks come in as "enough"
 * from today, unticked ones go.
 */
export function pantryFromIds(pantry: Pantry, ids: string[], now = new Date()): Pantry {
  const out: Pantry = {};
  for (const id of ids) out[id] = pantry[id] ?? { since: todayIso(now) };
  return out;
}

/**
 * What bundles before the pantry (state v3 and older) read: a list of ids
 * whose cart line is dropped whole. Entries without an amount, and those whose
 * amount covers this plan's need. A partial amount is left out on purpose: an
 * older bundle buys the whole line, which is better than not buying enough.
 */
export function legacyHaveAtHome(pantry: Pantry, plan: Pick<Plan, "meals"> | null): string[] {
  const needs = plan ? new Map(estimateCart(plan, catalog).map((l) => [l.ingredientId, l])) : new Map<string, CartLineEstimate>();
  return Object.entries(pantry)
    .filter(([id, item]) => {
      if (item.qty === undefined) return true;
      const line = needs.get(id);
      return !!line && !lessPantry(line, item);
    })
    .map(([id]) => id);
}

// ---------------------------------------------------------------------------
// Week to week

export interface CarryOverOptions {
  /** First day of the new week: anything gone off by then is dropped. */
  start: Date;
  /** Amount actually bought per ingredient (the store cart's `covers`), when known. Otherwise the estimate's packs. */
  bought?: ReadonlyMap<string, number>;
  /** Amounts asked for by hand (qtyOverride): what the estimate fallback buys instead of the need. */
  asked?: Readonly<Record<string, number>>;
  /**
   * The week's list was taken to the store (cart loaded, list shared or copied). Without it nothing
   * says the packs were bought, so no leftovers are credited: next week's cart would buy too little.
   */
  shopped?: boolean;
  /** Ingredients that never reached the store's cart («Faltaron cosas», not found, Coto couldn't add them): no leftovers of theirs. */
  notBought?: readonly string[];
}

/** Past this shelf life an entry without an amount is a staple (arroz, sal, aceite): "enough" lasts several weeks. */
export const STAPLE_SHELF_DAYS = 60;

/**
 * The pantry for the week after `week`: what the week used comes out, what
 * its packs left over comes in (if it keeps until `start`), what went off goes.
 */
export function carryOver(pantry: Pantry, week: Pick<Plan, "meals" | "startDate">, { start, bought, asked = {}, shopped = false, notBought = [] }: CarryOverOptions): Pantry {
  const startIso = isoDay(start);
  const lines = estimateCart(week, catalog);
  const need = new Map(lines.map((l) => [l.ingredientId, l.needed]));
  const out: Pantry = {};

  // What was at home: the week drew from it first.
  for (const [id, item] of Object.entries(pantry)) {
    let next: PantryItem | null = item;
    if (item.qty !== undefined) {
      const left = item.qty - (need.get(id) ?? 0);
      const ing = ingredientsById.get(id);
      next = ing && left > ing.pack.size * COVERED_SLACK ? { ...item, qty: roundQty(ing, left) } : null;
    } else if (need.has(id) && pantryShelfLife(id) <= STAPLE_SHELF_DAYS) {
      // "Ya lo tengo" without an amount, on something perishable the week cooked with: used up.
      next = null;
    }
    if (next && !isExpired(id, next, startIso)) out[id] = next;
  }

  // What the week bought and didn't use (only when the list went to the store).
  const skip = new Set(notBought);
  for (const line of shopped ? lines : []) {
    if (skip.has(line.ingredientId)) continue;
    const ing = ingredientsById.get(line.ingredientId);
    const toBuy = lessPantry(line, pantry[line.ingredientId]);
    if (!ing || !toBuy) continue;
    const got = bought?.get(line.ingredientId) ?? boughtAmount(asked[line.ingredientId] ? packFor(asked[line.ingredientId], ing) : toBuy, ing);
    const extra = got - toBuy.needed;
    if (extra < ing.pack.size * MIN_LEFTOVER) continue;
    const item: PantryItem = { qty: roundQty(ing, extra), since: week.startDate };
    if (isExpired(ing.id, item, startIso)) continue;
    const prev = out[ing.id];
    out[ing.id] = prev?.qty !== undefined ? { qty: roundQty(ing, prev.qty + extra), since: prev.since < item.since ? prev.since : item.since } : (prev ?? item);
  }
  return out;
}

/** The pantry as the planner reads it, for a plan starting `start`. Gone-off entries are left out. */
export function pantryForPlanner(pantry: Pantry, start: Date): PantryInput[] {
  const from = isoDay(start);
  return Object.entries(pantry)
    .map(([ingredientId, item]) => ({ ingredientId, ...(item.qty !== undefined ? { qty: item.qty } : {}), daysLeft: daysLeft(ingredientId, item, from) }))
    .filter((p) => p.daysLeft > 0);
}
