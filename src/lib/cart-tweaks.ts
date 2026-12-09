// What the person changes on the list (Compras): "ya lo tengo", an amount at
// home, a product picked by hand, an amount to buy. Pure: each takes the
// tweaks and returns new ones, for setState((st) => ({ tweaks: f(st.tweaks) })).

import type { CartTweaks } from "./app-state";
import { withHave, withQty } from "./pantry";
import type { StoreId } from "./types";

/** Product choices are stored per store: "coto:nalga" → sku. */
export const choiceKey = (store: StoreId, ingredientId: string) => `${store}:${ingredientId}`;

/** "Ya lo tengo": enough of it at home, whatever the amount. */
export function tweakHave(tweaks: CartTweaks, id: string, have: boolean, now = new Date(), on?: string): CartTweaks {
  return { ...tweaks, pantry: withHave(tweaks.pantry, id, have, now, on) };
}

/** An amount at home changes what's left to buy, so an amount asked for by hand no longer applies. */
export function tweakAtHome(tweaks: CartTweaks, id: string, qty: number | null, now = new Date(), on?: string): CartTweaks {
  const { [id]: _, ...qtyOverride } = tweaks.qtyOverride;
  return { ...tweaks, pantry: withQty(tweaks.pantry, id, qty, now, on), qtyOverride };
}

/** A product picked by hand at `store` (null: back to our pick). */
export function tweakChoice(tweaks: CartTweaks, store: StoreId, id: string, sku: string | null): CartTweaks {
  const productChoice = { ...tweaks.productChoice };
  if (sku) productChoice[choiceKey(store, id)] = sku;
  else delete productChoice[choiceKey(store, id)];
  return { ...tweaks, productChoice };
}

/** An amount to buy asked for with the stepper (null or 0: back to the plan's). */
export function tweakNeeded(tweaks: CartTweaks, id: string, needed: number | null): CartTweaks {
  const qtyOverride = { ...tweaks.qtyOverride };
  if (needed) qtyOverride[id] = needed;
  else delete qtyOverride[id];
  return { ...tweaks, qtyOverride };
}
