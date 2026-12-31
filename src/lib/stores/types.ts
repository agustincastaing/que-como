import type { StoreId } from "../types";

/** A product as returned by a supermarket, normalized across platforms. */
export interface StoreProduct {
  store: StoreId;
  productId: string;
  /** Id used to add to cart. */
  skuId: string;
  /** VTEX seller ("1" for these chains); null for Coto. */
  sellerId: string | null;
  ean: string | null;
  name: string;
  brand: string | null;
  /** ARS for one cart unit (what qty=1 costs, before cart-level promos). Always finite and > 0: the adapters drop products without one. */
  price: number;
  listPrice: number;
  /** ARS per reference unit. */
  unitPrice: number;
  unit: "kg" | "l" | "un";
  /** Size of one cart unit in `unit` (0.5 kg for a VTEX weighable with unitMultiplier 0.5). */
  cartUnitSize: number;
  /** Whether the store sells it by weight (price per kg). */
  weighable: boolean;
  /** Pack content parsed from the name, in g / ml / u. null when unknown. */
  content: { amount: number; unit: "g" | "ml" | "u" } | null;
  promo: string | null;
  available: boolean;
  image: string | null;
  /** Product page: always https on the store's own host (see storeUrl). */
  url: string;
  /** Aisle path when the store exposes it ("Frescos > Lácteos > Leches"). */
  aisle: string | null;
}

export interface SearchOptions {
  limit?: number;
  postalCode?: string;
  /** Coto sucursal id, 3 digits. */
  branch?: string;
  /** Not for the list: «Cambiar» or a search typed by hand. A store with a limit keeps most of it for the list (laanonima.ts). */
  side?: boolean;
}

export interface StoreInfo {
  id: StoreId;
  name: string;
  /** "link" = we can fill the cart with a deep link; "list" = filled from inside the store's site (siteFor). */
  handoff: "link" | "list";
  host: string;
  color: string;
}
