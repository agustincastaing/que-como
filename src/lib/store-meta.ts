// Store metadata for screens: names, ids and the order they are listed in.

import { STORES } from "./stores";
import type { StoreInfo } from "./stores/types";
import type { StoreId } from "./types";

export type StoreMeta = StoreInfo;

/** Every store, in the order the pickers show them. */
export const STORE_LIST: StoreMeta[] = STORES;

/** The store with this id; the first one for an id we don't know (a store that was removed). */
export function storeMeta(id: StoreId | undefined): StoreMeta {
  return STORES.find((s) => s.id === id) ?? STORES[0];
}

/** "Coto Digital" → "Coto" for tight labels ("Llevar al carrito de Coto"). */
export function shortStoreName(name: string) {
  return name.replace(/ Digital$/, "");
}
