// What a swap («Cambiar») changes in the week's shopping, as the cart will see it. Pure.

import type { ResolvedLine } from "./cart";
import { catalog, ingredientsById } from "./catalog";
import { estimateFor } from "./derive";
import type { Pantry } from "./pantry";
import { estimateCart, packFor, replaceMeal } from "./planner";
import { unitsFor } from "./stores/match";
import { isPrice } from "./stores/util";
import type { MealType, Plan } from "./types";

export interface SwapCost {
  /** What the week's cart changes by, in ARS (negative: less). */
  week: number;
  /** Part of it is our estimate: an ingredient whose amount changes has no price from the store in use. */
  estimated: boolean;
}

/** Amounts set by hand for ingredients whose dishes changed were for the old ones: they go. */
export function overridesAfter(qtyOverride: Record<string, number>, before: Pick<Plan, "meals">, after: Pick<Plan, "meals">): Record<string, number> {
  const usedBy = (p: Pick<Plan, "meals">) => new Map(estimateCart(p, catalog).map((l) => [l.ingredientId, [...l.usedBy].sort().join(",")]));
  const a = usedBy(before);
  const b = usedBy(after);
  return Object.fromEntries(Object.entries(qtyOverride).filter(([id]) => a.get(id) === b.get(id)));
}

/** What the cart asks the store for, per ingredient (cart-client's buildRequest): the week minus the pantry, amounts set by hand. */
function needs(plan: Pick<Plan, "meals" | "startDate">, pantry: Pantry, qtyOverride: Record<string, number>): Map<string, number> {
  return new Map(estimateFor(plan, pantry).map((l) => [l.ingredientId, Math.round((qtyOverride[l.ingredientId] ?? l.needed) * 100) / 100]));
}

/**
 * One cart line, as the cart prices it: the store's product (the one it answered for this ingredient) in the
 * packs or weight steps this amount takes; our estimate, in whole packs, when the store has no product for it
 * (never asked, doesn't carry it, failed).
 */
export function lineCost(ingredientId: string, needed: number, known: (ingredientId: string) => ResolvedLine | undefined): { cost: number; estimated: boolean } {
  const ing = ingredientsById.get(ingredientId);
  if (!ing) return { cost: 0, estimated: false };
  const k = known(ingredientId);
  if (k?.status === "ok" && k.product && isPrice(k.product.price)) {
    const u = unitsFor(k.product, ing, needed);
    if (u) return { cost: Math.round(u.qty * k.product.price), estimated: false };
  }
  return { cost: packFor(needed, ing).estCost, estimated: true };
}

interface SwapContext {
  plan: Plan;
  day: number;
  meal: MealType;
  pantry?: Pantry;
  qtyOverride?: Record<string, number>;
  known: (ingredientId: string) => ResolvedLine | undefined;
}

/**
 * What to ask the store for so these swaps have its prices and not our estimate: the ingredients they'd add or
 * change that it hasn't answered for yet, in the amounts the cart would ask after the swap.
 */
export function unpricedLines({ plan, day, meal, pantry = {}, qtyOverride = {}, known }: SwapContext, recipeIds: readonly string[]): { ingredientId: string; needed: number }[] {
  const before = needs(plan, pantry, qtyOverride);
  const out = new Map<string, number>();
  for (const recipeId of recipeIds) {
    const after = replaceMeal(plan, day, meal, recipeId);
    for (const [id, needed] of needs(after, pantry, overridesAfter(qtyOverride, plan, after))) {
      if (out.has(id) || before.get(id) === needed) continue;
      const status = known(id)?.status;
      if (status !== "ok" && status !== "not-found") out.set(id, needed);
    }
  }
  return [...out].map(([ingredientId, needed]) => ({ ingredientId, needed }));
}

/**
 * What putting `recipeId` in a slot does to the week's cart: the cart after the swap minus the cart now,
 * line by line. So a pack another meal already buys costs nothing, an ingredient no other meal uses goes
 * with its whole pack, the pantry covers what it covers, and hand-set amounts behave as they will after
 * the swap. Each ingredient is priced the same way on both sides (the store's product, or our estimate):
 * never one dish at the store's prices against the other at ours.
 */
export function swapCost({ plan, day, meal, pantry = {}, qtyOverride = {}, known }: SwapContext, recipeId: string): SwapCost {
  const after = replaceMeal(plan, day, meal, recipeId);
  const before = needs(plan, pantry, qtyOverride);
  const next = needs(after, pantry, overridesAfter(qtyOverride, plan, after));
  let week = 0;
  let estimated = false;
  for (const id of new Set([...before.keys(), ...next.keys()])) {
    const a = before.get(id);
    const b = next.get(id);
    if (a === b) continue;
    const was = a === undefined ? null : lineCost(id, a, known);
    const now = b === undefined ? null : lineCost(id, b, known);
    week += (now?.cost ?? 0) - (was?.cost ?? 0);
    if (was?.estimated || now?.estimated) estimated = true;
  }
  return { week, estimated };
}
