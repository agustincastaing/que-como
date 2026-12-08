#!/usr/bin/env node
// Re-estimates ingredients.json estPriceArs from live store prices: resolves one
// pack of every ingredient at several stores with the app's own resolveCart,
// normalizes each pick to the catalog pack size and takes the median.
//   node scripts/calibrate-prices.mjs [--write]
import { readFileSync, writeFileSync } from "node:fs";
import { importApp } from "./lib/app.mjs";

const { resolveCart } = await importApp("src/lib/cart.ts");
const write = process.argv.includes("--write");
const stores = ["coto", "carrefour", "dia", "jumbo"];
const file = new URL("../src/data/ingredients.json", import.meta.url);
const ings = JSON.parse(readFileSync(file, "utf8"));

const perStore = {};
for (const store of stores) {
  const cart = await resolveCart({ store, lines: ings.map((i) => ({ ingredientId: i.id, needed: i.pack.size })) });
  perStore[store] = Object.fromEntries(cart.lines.map((l) => [l.ingredientId, l]));
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

let changed = 0;
for (const ing of ings) {
  const samples = stores
    .map((s) => perStore[s][ing.id])
    .filter((l) => l?.status === "ok" && l.covers > 0)
    // Price of exactly one catalog pack, removing over-buying from pack rounding.
    .map((l) => (l.cost * ing.pack.size) / Math.max(l.covers, ing.pack.size * 0.5));
  if (samples.length < 2) continue;
  const m = Math.round(median(samples) / 10) * 10;
  const delta = (m - ing.estPriceArs) / ing.estPriceArs;
  if (Math.abs(delta) < 0.1) continue;
  console.log(`${ing.id.padEnd(20)} ${String(ing.estPriceArs).padStart(7)} -> ${String(m).padStart(7)} (${(delta * 100).toFixed(0)}%, n=${samples.length})`);
  ing.estPriceArs = m;
  changed++;
}
console.log(`\n${changed} ingredient prices ${write ? "updated" : "would change (pass --write)"}`);
if (write) writeFileSync(file, JSON.stringify(ings, null, 2) + "\n");
