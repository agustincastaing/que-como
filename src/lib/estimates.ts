// What one catalog pack of an ingredient costs by our estimate: the value of the weekly
// estimates feed when we have one (the Pi recomputes it from live store prices, see
// services/promos/README.md «Estimados semanales»), else the one bundled in
// src/data/ingredients.json. Pure: no storage, no network (estimates-feed.ts loads it),
// so the planner, the matcher and the Pi job all read prices the same way.

import { isDateString, isRecord } from "./guards";
import type { Ingredient } from "./types";

export const ESTIMATES_SCHEMA = 1;
/**
 * A value further than this from the bundled one is refused (the bundled one is used). The Pi job
 * moves each value at most ±35 % a week and never publishes outside this band either.
 */
export const ESTIMATE_BAND = { min: 0.2, max: 5 } as const;

export interface EstimatesFeed {
  schema: typeof ESTIMATES_SCHEMA;
  generatedAt: string;
  /** ARS for one catalog pack (`Ingredient.pack`), by ingredient id. */
  prices: Record<string, number>;
}

/** The feed's prices in use, by ingredient id. Empty = the bundled ones. */
let fresh: ReadonlyMap<string, number> = new Map();
let version = 0;

/** Our estimate for one pack of the ingredient. */
export function estPrice(ing: Pick<Ingredient, "id" | "estPriceArs">): number {
  return fresh.get(ing.id) ?? ing.estPriceArs;
}

/** Use these prices from now on (null: back to the bundled ones). */
export function applyEstimates(feed: Pick<EstimatesFeed, "prices"> | null) {
  fresh = new Map(feed ? Object.entries(feed.prices) : []);
  version++;
}

/** Changes every time the prices in use change: part of the key of anything cached on them. */
export function estimatesVersion(): number {
  return version;
}

/** Whether `value` is a sane estimate for something bundled at `bundled`. */
export function inBand(value: number, bundled: number): boolean {
  return Number.isFinite(value) && value > 0 && value >= bundled * ESTIMATE_BAND.min && value <= bundled * ESTIMATE_BAND.max;
}

/**
 * A feed from outside the app, checked: another schema or no date is refused whole (null); each price
 * of an ingredient we don't know, not a positive number or out of ESTIMATE_BAND is dropped on its own.
 */
export function sanitizeEstimates(raw: unknown, bundled: ReadonlyMap<string, Pick<Ingredient, "estPriceArs">>): EstimatesFeed | null {
  if (!isRecord(raw) || raw.schema !== ESTIMATES_SCHEMA || !isDateString(raw.generatedAt) || !isRecord(raw.prices)) return null;
  const prices: Record<string, number> = {};
  for (const [id, value] of Object.entries(raw.prices)) {
    const ing = bundled.get(id);
    if (ing && typeof value === "number" && inBand(value, ing.estPriceArs)) prices[id] = value;
  }
  return { schema: ESTIMATES_SCHEMA, generatedAt: raw.generatedAt, prices };
}
