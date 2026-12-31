// «Ir al súper con la lista»: the week's list to buy in person, ticked off as things go into the trolley. Pure.
//
// A tick here is «lo agarré», not «ya lo tengo» (pantry.ts): it leaves the total of Compras and the pantry alone.
// Everything comes from the plan and the catalog, never from a store's answer, so it works without signal, and
// the amounts are the ones to look for on any shelf, not one store's packs.

import type { CartTweaks } from "./app-state";
import { ingredientsById } from "./catalog";
import { AISLES, ALLERGEN_CONTAINS, estimateFor } from "./derive";
import { formatQty } from "./format";
import { boughtAmount, packFor } from "./planner";
import type { Allergen, Ingredient, IngredientCategory, Plan } from "./types";

/** What was ticked for one week. */
export interface Picked {
  /** The week's first day, not the plan's id: «Rearmar» gives the week another id once the shopping is done. */
  week: string;
  /** What was bought of each ingredient (whole packs, in its unit): a swap that asks for more brings the row back. */
  items: Record<string, number>;
}

export interface ShoppingLine {
  ingredientId: string;
  name: string;
  /** "1,2 kg", "2 de 500 g", "2 atados (~500 g)", "1 docena". */
  amount: string;
  category: IngredientCategory;
  usedBy: string[];
  /** What buying it brings home, in the ingredient's unit. */
  buys: number;
  picked: boolean;
}

export interface ShoppingAisle {
  id: IngredientCategory;
  label: string;
  lines: ShoppingLine[];
}

type PlanWeek = Pick<Plan, "meals" | "startDate">;

/** The ticks of this week; none when they are another week's. */
function itemsOf(tweaks: Pick<CartTweaks, "picked">, plan: Pick<Plan, "startDate">): Readonly<Record<string, number>> {
  return tweaks.picked?.week === plan.startDate ? tweaks.picked.items : {};
}

/** "Leche entera 1 L" → "Leche entera": the size has its own place in the row. What helps to find it stays ("(aguja o roast beef en cubos)"). */
function plainName(ing: Ingredient) {
  return ing.name.replace(/\s*\(maple x12\)$/, "").replace(/\s+(?:x\s?\d+|\d+\s?(?:kg|g|ml|l))$/i, "");
}

const plural = (word: string) => (/[aeiouáéíóúk]$/i.test(word) ? `${word}s` : `${word}es`);

/** Catalog pack labels said as at the counter, one or several of them. */
export function amountLabel(needed: number, ing: Ingredient): string {
  const { packs, weightToBuy } = packFor(needed, ing);
  if (weightToBuy) return formatQty(weightToBuy, "g");
  // Eggs come by the dozen (an Argentine maple is 30).
  if (ing.id === "huevos") return packs === 1 ? "1 docena" : `${packs} docenas`;
  const { label } = ing.pack;
  if (packs === 1) return label.replace(/ x(\d+)$/, " de $1");
  // "1 atado (~500 g)", "1 palta".
  const one = /^1 (\p{L}{3,})(.*)$/u.exec(label);
  if (one) return `${packs} ${plural(one[1])}${one[2]}`;
  // "12 tapas", "4 panes".
  if (/^\d+ \p{L}{3,}$/u.test(label)) return `${packs} paquetes de ${label}`;
  // "lata 300 g", "caja x12".
  const named = /^(\p{L}+) x?(.+)$/u.exec(label);
  return named ? `${packs} ${plural(named[1])} de ${named[2]}` : `${packs} de ${label}`;
}

/** The week's list as bought in person: what the pantry covers is out and the amounts set by hand in Compras count. */
export function shoppingLines(plan: PlanWeek, tweaks: Pick<CartTweaks, "pantry" | "qtyOverride" | "picked">): ShoppingLine[] {
  const items = itemsOf(tweaks, plan);
  return estimateFor(plan, tweaks.pantry).flatMap((l) => {
    const ing = ingredientsById.get(l.ingredientId);
    if (!ing) return [];
    const needed = tweaks.qtyOverride[ing.id] ?? l.needed;
    // In whole packs (or 100 g) on both sides: ticked while what was bought is what the row asks for, or more.
    const buys = boughtAmount(packFor(needed, ing), ing);
    return [
      {
        ingredientId: ing.id,
        name: plainName(ing),
        amount: amountLabel(needed, ing),
        category: ing.category,
        usedBy: l.usedBy,
        buys,
        picked: (items[ing.id] ?? 0) >= buys,
      },
    ];
  });
}

/** By aisle, in the order of Compras; by name inside each. A ticked row stays where it is: nothing moves under the thumb. */
export function shoppingAisles(lines: readonly ShoppingLine[]): ShoppingAisle[] {
  return AISLES.map(({ id, label }) => ({
    id,
    label,
    lines: lines.filter((l) => l.category === id).sort((a, b) => a.name.localeCompare(b.name, "es")),
  })).filter((a) => a.lines.length);
}

/**
 * A row ticked or unticked. Ticks left from another week go. Once the week counts as bought (`shoppedFor`), what
 * it notes as not bought follows the ticks: the last things bought leave their leftovers too.
 */
export function tweakPicked(tweaks: CartTweaks, plan: Pick<Plan, "id" | "startDate">, line: Pick<ShoppingLine, "ingredientId" | "buys">, on: boolean): CartTweaks {
  const items = { ...itemsOf(tweaks, plan) };
  if (on) items[line.ingredientId] = line.buys;
  else delete items[line.ingredientId];
  const next = { ...tweaks, picked: { week: plan.startDate, items } };
  if (tweaks.shoppedFor !== plan.id) return next;
  const { notBought = [], ...rest } = next;
  const missing = notBought.filter((id) => id !== line.ingredientId);
  if (!on) missing.push(line.ingredientId);
  return { ...rest, ...(missing.length ? { notBought: missing } : {}) };
}

/** Aisles sold as they grow or are cut; the rest is processed and can carry gluten whatever the dish says. */
const FRESH: ReadonlySet<IngredientCategory> = new Set(["verduleria", "carniceria", "pescaderia"]);
/** Sold at the butcher's counter but made, not cut: embutidos often carry gluten unless certified. */
const MADE_MEAT: ReadonlySet<string> = new Set(["chorizo-colorado"]);

/** Whether a product of this ingredient can carry gluten whatever its name says: its label has to say Sin TACC. */
export function needsTaccLabel(ingredientId: string, category: IngredientCategory): boolean {
  return ingredientId !== "huevos" && (!FRESH.has(category) || MADE_MEAT.has(ingredientId));
}

/** For a celiac household, on the row: in person any brand may end up in the trolley. Null for what grows. */
export function taccNote(ingredientId: string, category: IngredientCategory): string | null {
  if (needsTaccLabel(ingredientId, category)) return "Fijate que diga Sin TACC";
  // The same counter sells it breaded or marinated.
  return category === "carniceria" || category === "pescaderia" ? "Sin rebozar ni adobar" : null;
}

/** "maní ni huevo": what the packaged products must not have, besides gluten (each row says that one). Empty when nothing. */
export function avoidPhrase(avoid: readonly Allergen[]): string {
  return avoid
    .filter((a) => a !== "gluten")
    .map((a) => ALLERGEN_CONTAINS[a].replace(/^Tiene /, ""))
    .join(" ni ");
}
