// What's on the onboarding's table: which dishes stay, which go (and why) and where each one sits.
// Pure: the drawing is in Table.tsx.

import type { MealType, PlannedMeal } from "@/lib/types";

/** A dish to show: its place in the week and what it is. */
export interface Dish {
  /** Its slot in the week ("0-cena"): the same slot with another recipe is a swap. */
  slot: string;
  recipeId: string;
  /** The day under the plate ("Lun"). */
  tag?: string;
}

/** A plate on the table. A swap leaves two for a moment: the one that goes and the one that lands. */
export interface PlateItem extends Dish {
  id: string;
  /** Place around the table, 0..count-1. */
  index: number;
  /** Set when it's leaving. */
  out?: boolean;
  /** Why it leaves ("Tiene TACC"), said on the plate before it goes. */
  flag?: string;
  /** ms before it lands, or before it leaves. */
  delay: number;
  /** Already on the table when it was drawn (handed over by the previous screen): it doesn't land. */
  settled?: boolean;
  /** Lands without a notch in the hand: a full week would be a buzz. */
  quiet?: boolean;
  /** Where the previous screen had it, for one that leaves without ever having a place here. */
  from?: { count: number; ring: Ring };
}

const STAGGER = 70;
/** Plates of one answer that are felt as they land. */
const FELT = 5;
/** Plates leaving at once: dragging the budget swaps faster than they go, and every one is a photo being drawn. */
const MAX_LEAVING = 6;
/** A dish that says why it goes stays this long, so the reason can be read. */
export const FLAG_MS = 900;
const FLAG_STAGGER = 160;
/** How long a plate takes to leave. */
export const LEAVE_MS = 460;

let nextId = 0;
const newItem = (d: Dish, index: number, delay: number, settled = false): PlateItem => ({ ...d, id: `plate-${++nextId}`, index, delay, settled });

/** The first plates of a screen that takes the table over from another one. */
export function settledPlates(dishes: readonly Dish[], ring?: Ring): PlateItem[] {
  return dishes.map((d, i) => ({ ...newItem(d, i, 0, true), ...(ring && { from: { count: dishes.length, ring } }) }));
}

/**
 * The table after the week changed to `dishes`: a dish still in its slot keeps its plate and glides to
 * its place; the others leave (saying `why`, when there's a reason) and the new ones land after them.
 */
export function nextPlates(prev: readonly PlateItem[], dishes: readonly Dish[], why: (recipeId: string) => string | null = () => null, firstDelay = 0): PlateItem[] {
  const on = prev.filter((p) => !p.out);
  const kept = new Set<string>();
  const landing: PlateItem[] = [];
  const leaving = new Map<string, PlateItem>();
  let landed = 0;
  let flagged = 0;
  dishes.forEach((d, index) => {
    const old = on.find((p) => p.slot === d.slot);
    if (old && old.recipeId === d.recipeId) {
      kept.add(old.id);
      landing.push({ ...old, ...d, index });
      return;
    }
    let delay = firstDelay + landed++ * STAGGER;
    if (old) {
      const flag = why(old.recipeId) ?? undefined;
      if (flag) delay = FLAG_MS + flagged++ * FLAG_STAGGER;
      leaving.set(old.id, { ...old, out: true, flag, delay });
      delay += 120;
    }
    landing.push({ ...newItem(d, index, delay), quiet: landed > FELT });
  });
  for (const p of on) if (!kept.has(p.id) && !leaving.has(p.id)) leaving.set(p.id, { ...p, out: true, flag: why(p.recipeId) ?? undefined, delay: 0 });
  // The ones already on their way out stay in the list until they're gone (the component drops them).
  const out = [...prev.filter((p) => p.out), ...leaving.values()];
  const plain = out.filter((p) => !p.flag);
  const extra = new Set(plain.slice(0, Math.max(0, plain.length - Math.max(MAX_LEAVING, leaving.size))).map((p) => p.id));
  return [...out.filter((p) => !extra.has(p.id)), ...landing];
}

/** The week's cooked meals as dishes; the day goes under the plate while there's room for it. */
export function dishesOf(meals: readonly PlannedMeal[], dayTag: (day: number) => string): Dish[] {
  const cooked = meals.filter((m) => !m.fromLeftovers);
  const tags = cooked.length <= 7;
  return cooked.map((m) => ({ slot: slotOf(m), recipeId: m.recipeId, tag: tags ? dayTag(m.day) : undefined }));
}

const slotOf = (m: { day: number; meal: MealType }) => `${m.day}-${m.meal}`;

export interface Ring {
  /** Distance of the plates from the centre, as a share of the table's radius. */
  ring: number;
  /** A plate's diameter, as a share of the table's radius. */
  size: number;
}

/** How `count` plates share a table of radius `r`: the more there are, the smaller and the closer to the edge. */
export function ringFor(count: number, r: number): Ring {
  if (r <= 0) return { ring: 0.69, size: 0.5 };
  const ring = count > 7 ? 0.76 : 0.69;
  const fit = ((2 * Math.PI * r * ring) / Math.max(count, 3)) * 0.94;
  return { ring, size: Math.min(Math.max(fit, Math.min(28, r * 0.4)), r * 0.55) / r };
}

/** The welcome's seven big plates. */
export const WELCOME_RING: Ring = { ring: 0.665, size: 0.448 };

/** Angle of a place around the table (radians, clockwise on screen, the first one on top). */
export const angleOf = (index: number, count: number) => -Math.PI / 2 + (index / Math.max(count, 1)) * 2 * Math.PI;
