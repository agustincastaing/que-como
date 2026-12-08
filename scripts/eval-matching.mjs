#!/usr/bin/env node
// Resolves every catalog ingredient (one pack's worth) at each store with the
// app's own resolveCart (straight to the stores, as the phone does) and prints
// what got picked, to eyeball matching quality.
//   node scripts/eval-matching.mjs [stores]        e.g. coto,carrefour,dia
import { importApp } from "./lib/app.mjs";

const { resolveCart } = await importApp("src/lib/cart.ts");
const { ingredients: ings } = await importApp("src/lib/catalog.ts");
const stores = (process.argv[2] ?? "coto,carrefour,dia").split(",");

const results = {};
for (const store of stores) {
  const cart = await resolveCart({ store, lines: ings.map((i) => ({ ingredientId: i.id, needed: i.pack.size })) });
  results[store] = Object.fromEntries(cart.lines.map((l) => [l.ingredientId, l]));
}

const found = Object.fromEntries(stores.map((s) => [s, 0]));
for (const ing of ings) {
  console.log(`\n${ing.id} (${ing.pack.label}, est $${ing.estPriceArs})`);
  for (const s of stores) {
    const l = results[s][ing.id];
    if (l?.status === "ok") found[s]++;
    console.log(`  ${s.padEnd(10)} ${l?.status === "ok" ? `${l.qty} x ${l.product.name} — $${l.cost}` : `— ${l?.status}`}`);
  }
}
console.log("\nfound:", Object.entries(found).map(([s, n]) => `${s} ${n}/${ings.length}`).join("  "));
