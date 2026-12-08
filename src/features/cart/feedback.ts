// What a tap in Compras says back in the hand. One haptic per tap: a plain tick, or the outcome when
// the tap completed something (the last row of an aisle) or took the total over the budget.

import { useEffect, useRef } from "react";
import { notifyHaptic, tapHaptic } from "@/components/ui";
import type { AisleGroup } from "./model";

/** Ticking `id` leaves every row of its aisle ticked. */
export function completesAisle(groups: readonly AisleGroup[], id: string): boolean {
  const aisle = groups.find((g) => g.lines.some((l) => l.ingredientId === id));
  return !!aisle && aisle.lines.every((l) => l.ingredientId === id || l.have);
}

/** From within the budget to over it. Never with no budget ("lo más barato posible"). */
export function crossesBudget(before: number, after: number, budget: number | null): boolean {
  return budget !== null && before <= budget && after > budget;
}

/**
 * Warns once (notifyHaptic("warning")) when something the person did takes the total over the
 * budget, judged when the cart has settled (the new prices are in): `arm()` from the action.
 * Loading, refreshing and prices that merely arrive never arm it, so they never buzz; back under
 * says nothing. `arm({ tap: true })` also owns the tap's own tick, so a tap that crosses gives the
 * warning instead of the tick, never both. Switching `store` arms it by itself (from any screen).
 */
export function useBudgetCrossing({ total, budget, settled, store }: { total: number; budget: number | null; settled: boolean; store: string }) {
  // The last total the person saw with the cart settled: what an action is measured from.
  const last = useRef<number | null>(null);
  const armed = useRef<{ before: number; tap: boolean } | null>(null);
  const lastStore = useRef(store);

  // Every commit: cheap ref checks, and it must see the render right after the action even when the total didn't move.
  useEffect(() => {
    // Here, not in an effect of its own: a store already compared is settled on its first render, and
    // the switch must be measured from the old store's total, before `last` moves to the new one.
    if (store !== lastStore.current) {
      lastStore.current = store;
      if (last.current !== null) armed.current = { before: armed.current?.before ?? last.current, tap: !!armed.current?.tap };
    }
    const a = armed.current;
    if (a) {
      const crossed = settled && crossesBudget(a.before, total, budget);
      if (crossed) notifyHaptic("warning");
      else if (a.tap) tapHaptic();
      a.tap = false;
      if (settled) armed.current = null;
    }
    if (settled) last.current = total;
  });

  return {
    arm({ tap = false }: { tap?: boolean } = {}) {
      if (last.current === null) {
        if (tap) tapHaptic();
        return;
      }
      // A second action before the first settled keeps the first one's starting point.
      armed.current = { before: armed.current?.before ?? last.current, tap: tap || !!armed.current?.tap };
    },
  };
}
