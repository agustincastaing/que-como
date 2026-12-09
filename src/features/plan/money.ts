// The money lines of the week: its total (Semana) and what a swap changes (Cambiar). Pure.

import { storeHealth } from "@/lib/cart";
import type { CartView } from "@/lib/cart-client";
import type { SwapCost } from "@/lib/swap-cost";
import { formatArs } from "@/lib/format";

/**
 * Semana's figure: the cart's total, the same one Compras shows, and one note after it.
 * - «$ 52.700 en Coto Digital · estimado» while part of it is our estimate for lines the store hasn't
 *   answered (yet, or for this amount) or failed on: Compras says «Total en Coto · estimado» then.
 * - «$ 58.468 en Coto Digital · 2 productos a precio estimado» once every line is answered but the store
 *   doesn't carry some of them (they count at our estimate): what Compras says in its notice.
 * - «$ 58.468 en Coto Digital» when every product is the store's.
 */
export function weekTotalText(cart: Pick<CartView, "total" | "isLive" | "estimated" | "data">, storeName: string): { amount: string; estimated: boolean; note: string | null } {
  const estimated = !cart.isLive || cart.estimated;
  const notCarried = cart.data ? storeHealth(cart.data.lines).notFound : 0;
  const note = estimated ? "estimado" : notCarried ? `${notCarried === 1 ? "1 producto" : `${notCarried} productos`} a precio estimado` : null;
  return { amount: `${formatArs(cart.total)}${cart.isLive ? ` en ${storeName}` : ""}`, estimated, note };
}

/**
 * A swap's price, as what the week's cart changes by. At the store's prices: «$ 2.386 menos en la
 * semana». When part of it is our estimate (an ingredient the store hasn't priced): «unos $ 2.400 menos
 * en la semana», rounded to $ 100, and the "unos" is what says so.
 */
export function swapPriceText(cost: SwapCost): { text: string; cheaper: boolean } {
  const week = cost.estimated ? Math.round(cost.week / 100) * 100 : Math.round(cost.week);
  if (week === 0) return { text: "mismo precio", cheaper: false };
  return { text: `${cost.estimated ? "unos " : ""}${formatArs(Math.abs(week))} ${week < 0 ? "menos" : "más"} en la semana`, cheaper: week < 0 };
}

/** Over by less than this share of the budget, the total's own «te pasás» says enough. */
const WORTH_FIXING = 0.1;

/** Whether the week is far enough over its budget to offer what to do about it: at the store's prices, never while some are still our estimate on their way. */
export function offersBudgetFix(cart: Pick<CartView, "total" | "isLive" | "status">, budget: number | null): boolean {
  return budget !== null && cart.isLive && cart.status === "ok" && cart.total > budget * (1 + WORTH_FIXING);
}
