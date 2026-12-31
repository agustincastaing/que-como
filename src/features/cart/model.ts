// Merges the planner's estimate with the store's answer into display lines
// grouped by aisle. Lines the store couldn't price keep our estimate.

import type { SentProduct } from "@/lib/handoff-followup";
import { ingredientsById, recipesById } from "@/lib/catalog";
import type { CartResponse, CartView, CartWait, ResolvedLine } from "@/lib/cart-client";
import { formatQty } from "@/lib/format";
import { needsTaccLabel } from "@/lib/shopping-list";
import { isPrepared, saysGluten, saysGlutenFree } from "@/lib/stores/match";
import type { StoreProduct } from "@/lib/stores/types";
import { AISLES, shortIngredientName } from "@/lib/derive";
import type { CartLineEstimate, IngredientCategory } from "@/lib/types";

export interface DisplayLine {
  ingredientId: string;
  name: string;
  category: IngredientCategory;
  estimate: CartLineEstimate;
  resolved?: ResolvedLine;
  /** What this line adds to the total. */
  price: number;
  /** "live" = store price; "estimate" = our catalogue price (not found, error, or still loading). */
  source: "live" | "estimate";
  usedBy: string[];
  /** "Ya lo tengo": shown dimmed in its aisle and left out of the total. */
  have?: boolean;
}

export interface AisleGroup {
  id: IngredientCategory;
  label: string;
  lines: DisplayLine[];
  total: number;
}

export function buildLines(estimate: CartLineEstimate[], data: CartResponse | null): DisplayLine[] {
  const byId = new Map(data?.lines.map((l) => [l.ingredientId, l]));
  return estimate.map((e) => {
    const ing = ingredientsById.get(e.ingredientId);
    const r = byId.get(e.ingredientId);
    const live = r?.status === "ok" && r.product && r.cost !== undefined;
    return {
      ingredientId: e.ingredientId,
      name: shortIngredientName(e.ingredientId),
      category: ing?.category ?? "almacen",
      estimate: e,
      resolved: r,
      price: live ? r!.cost! : (r?.estCost ?? e.estCost),
      source: live ? "live" : "estimate",
      usedBy: e.usedBy,
    };
  });
}

export function groupByAisle(lines: DisplayLine[]): AisleGroup[] {
  return AISLES.map(({ id, label }) => {
    const ls = lines.filter((l) => l.category === id);
    // Lines that need attention go first in their aisle.
    // Lines already ticked as "ya lo tengo" sink to the bottom.
    ls.sort((a, b) => Number(!!a.have) - Number(!!b.have) || Number(a.source === "live") - Number(b.source === "live") || a.name.localeCompare(b.name, "es"));
    return { id, label, lines: ls, total: ls.filter((l) => !l.have).reduce((s, l) => s + l.price, 0) };
  }).filter((g) => g.lines.length);
}

/** "para las milanesas" / "para 3 recetas". */
export function usedByPhrase(usedBy: string[]) {
  if (usedBy.length > 1) return `para ${usedBy.length} recetas`;
  const r = recipesById.get(usedBy[0] ?? "");
  if (!r) return "";
  const first = r.name.split(/ con /i)[0];
  return `para ${first.toLowerCase()}`;
}

/**
 * Lines the person ticked as "ya lo tengo": shown dimmed, left out of the total.
 * `known` gives each its last store answer, so the row keeps its product, name and price instead of falling back to the generic ingredient.
 */
export function buildHaveLines(estimate: CartLineEstimate[], known?: (ingredientId: string) => ResolvedLine | undefined): DisplayLine[] {
  return estimate.map((e) => {
    const r = known?.(e.ingredientId);
    return {
      ingredientId: e.ingredientId,
      name: shortIngredientName(e.ingredientId),
      category: ingredientsById.get(e.ingredientId)?.category ?? "almacen",
      estimate: e,
      resolved: r,
      price: r?.status === "ok" && r.cost !== undefined ? r.cost : (r?.estCost ?? e.estCost),
      source: "estimate" as const,
      usedBy: e.usedBy,
      have: true,
    };
  });
}

const LOWER_WORDS = new Set(["de", "del", "con", "sin", "y", "e", "o", "a", "al", "en", "la", "el", "los", "las", "por", "para", "x"]);
const UNIT_TOKEN = /^(\d+(?:[.,]\d+)?)(kg|grms?|grs?|g|ml|cc|l|lt|lts|u|un|uni)\.?$/i;

/** "Lt" → "L", "Grm" → "g": the unit as we write it. */
function unitAbbr(u: string) {
  if (/^(l|lt|lts)$/i.test(u)) return "L";
  if (/^gr/i.test(u)) return "g";
  return u.toLowerCase();
}

/** Store names come shouting ("LECHE ENTERA LA SERENISIMA 1L"): title-case the shouted words. */
export function cleanName(raw: string) {
  // Stray punctuation the store left at the end ("Tomate Perit ." → "Tomate Perit").
  const name = raw.replace(/\s+/g, " ").trim().replace(/[\s.,;:·-]+$/, "");
  const letters = name.replace(/[^\p{L}]/gu, "");
  const upper = letters.replace(/[^\p{Lu}]/gu, "").length;
  const shouting = letters.length > 3 && upper / letters.length > 0.6;
  return name
    // The pack size already has its own line: "Cebolla roja Xkg" -> "Cebolla roja".
    .replace(/\s+x\s?\d+$/i, "")
    .replace(/[\s,]+(?:x\s*)?(?:\d+(?:[.,]\d+)?\s*)?(?:kg|gr|g|ml|cc|ltrs?|lts?|lt|l|uni|un|u)\.?$/i, "")
    // "Cebolla Superior Por Kg" loses its unit above: the "por" goes with it.
    .replace(/\s+por$/i, "")
    .split(" ")
    .map((tok, i) => {
      if (i > 0 && LOWER_WORDS.has(tok.toLowerCase()) && tok.toLowerCase() !== "x") return tok.toLowerCase();
      const unit = tok.match(UNIT_TOKEN);
      if (unit) return `${unit[1]} ${unitAbbr(unit[2])}`;
      const word = tok.replace(/[^\p{L}]/gu, "");
      if (!word || word !== word.toUpperCase() || word === word.toLowerCase()) return tok;
      // Short all-caps tokens stay (UHT, TV) unless the whole name is shouting.
      if (word.length < 4 && !shouting) return tok;
      const low = tok.toLowerCase();
      if (i > 0 && LOWER_WORDS.has(low)) return low;
      return low.charAt(0).toUpperCase() + low.slice(1);
    })
    .join(" ")
    // Stores write grams as "Grm"/"Grs" ("Lentejas Arcor 300 Grm"); written as we write it. Only after
    // a number with more than one digit or a unit-looking token, so "Pack 2 Gr Gratis" isn't touched.
    .replace(/(\d{2,}) (?:grms?|grs?)\b\.?/gi, "$1 g")
    .replace(/(\d) (g|kg|ml|L|u)\b/g, "$1 $2")
    .replace(/\s+([.,;:])(?=\s|$)/g, "$1");
}

/** A store's promo label as we'd write it: "25%Dto" / "Dto 25%" → "25 % de descuento", "2do al 70%" → "2do al 70 %". */
export function promoLabel(raw: string) {
  const t = raw.replace(/\s+/g, " ").trim();
  const off = t.match(/^(?:(\d+(?:[.,]\d+)?)\s*%\s*(?:dto|desc|descuento)\.?|(?:dto|desc|descuento)\.?\s*(\d+(?:[.,]\d+)?)\s*%)$/i);
  if (off) return `${off[1] ?? off[2]} % de descuento`;
  return t.replace(/(\d)\s*%(?=\s|$)/g, "$1 %");
}

/** The name a row shows: the store product's, cleaned, or our ingredient's when the store gave none. Also what the shared list says. */
export function displayName(line: DisplayLine) {
  const p = line.resolved?.status === "ok" ? line.resolved.product : undefined;
  return p ? cleanName(p.name) : line.name;
}

/** The products of the list that go into the store's cart: one entry per sku, two ingredients may share it. */
export function sentProducts(lines: readonly DisplayLine[]): SentProduct[] {
  const bySku = new Map<string, SentProduct>();
  for (const l of lines) {
    if (l.resolved?.status !== "ok" || !l.resolved.product) continue;
    const sku = l.resolved.product.skuId;
    bySku.set(sku, { sku, name: displayName(l), qty: (bySku.get(sku)?.qty ?? 0) + (l.resolved.qty ?? 1) });
  }
  return [...bySku.values()];
}

/** "25 % de descuento, antes $ 1.383" for the detail sheet. */
export function discountNote(p: { promo: string | null; price: number; listPrice: number }, qty: number, formatArs: (n: number) => string) {
  const off = p.listPrice > p.price ? Math.round((1 - p.price / p.listPrice) * 100) : 0;
  const was = p.listPrice > p.price ? `antes ${formatArs(p.listPrice * qty)}` : "";
  // Store promo codes ("PROMO-Mi CRF -mfl-1-26...") are noise: keep only short, readable ones.
  const raw = p.promo?.trim();
  const promo = raw && raw.length <= 20 && !/promo|crf|mfl|-/i.test(raw) ? promoLabel(raw) : "";
  if (promo && was) return `${promo}, ${was}`;
  if (promo) return promo;
  if (off > 0) return `${off} % de descuento, ${was}`;
  return "";
}

// Processed food can carry gluten even when the dish doesn't; fresh produce, meat, fish and eggs can't (their
// aisles also sell it breaded, marinated or frozen: isPrepared).
export function needsTaccCheck(line: DisplayLine, product?: StoreProduct) {
  // A product picked by hand whose name says gluten ("Pechuga rebozada") is flagged whatever its aisle.
  if (product && saysGluten(product.name)) return true;
  return !!product && line.ingredientId !== "huevos" && (needsTaccLabel(line.ingredientId, line.category) || isPrepared(product)) && !saysGlutenFree(product.name);
}

/** Stores sometimes send "." or "-" as the brand. */
export function cleanBrand(brand?: string | null) {
  return brand && /\p{L}/u.test(brand) ? brand : null;
}

/** Prices we are waiting to ask for (cart-client's `wait`): they come on their own. */
export function waitText(short: string, wait: CartWait) {
  return wait === "blocked" ? `${short} dejó de respondernos por un rato. Los precios que faltan son nuestro estimado: volvemos a probar solos.` : `${short} nos da los precios de a poco. Los que faltan llegan en unos minutos.`;
}

/** The same, for a search typed by hand: that one doesn't come on its own. */
export function searchWaitText(short: string, wait: CartWait) {
  return wait === "blocked" ? `${short} dejó de respondernos por un rato. Probá más tarde.` : `${short} nos da los precios de a poco. Probá de nuevo en unos minutos.`;
}

/** "2 x 500 g", "2 kg", "6 u". */
export function packDetail(line: DisplayLine) {
  const r = line.resolved;
  const p = r?.product;
  const unit = ingredientsById.get(line.ingredientId)?.pack.unit ?? "u";
  if (!p || !r?.qty) {
    const ing = ingredientsById.get(line.ingredientId);
    if (line.estimate.weightToBuy) return formatQty(line.estimate.weightToBuy, "g");
    return ing ? `${line.estimate.packs > 1 ? `${line.estimate.packs} x ` : ""}${ing.pack.label}` : "";
  }
  if (p.weighable || !p.content) return formatQty(r.covers ?? line.estimate.needed, unit);
  const each = formatQty(p.content.amount, p.content.unit);
  return r.qty > 1 ? `${r.qty} x ${each}` : each;
}

/** "2 × 500 g": the second line of a row. */
export function packLabel(line: DisplayLine) {
  return packDetail(line).replace(" x ", " × ");
}

/**
 * "Llevar al carrito" can go: every price is in, or the only lines being asked again are ones
 * the store failed on (they go to the store as missing either way, and the handoff sheet lists them).
 * Otherwise a flaky search would block it for a few seconds every time its error expires.
 */
export function handoffReady(cart: Pick<CartView, "data" | "status" | "stale" | "pending" | "refreshing" | "known">): boolean {
  if (!cart.data) return false;
  if (cart.status === "ok") return !cart.stale;
  return cart.status === "loading" && !cart.refreshing && cart.pending.size > 0 && [...cart.pending].every((id) => ["error", "pending"].includes(cart.known(id)?.status ?? ""));
}
