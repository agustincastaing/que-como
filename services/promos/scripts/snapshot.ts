// Copia el feed publicado a src/data/promos-snapshot.json: el piso que viaja en cada OTA
// por si la primera apertura de la app es sin conexión. Correrlo antes de un release.
//
//   tsx scripts/snapshot.ts [URL o archivo]      (por defecto, el feed público)

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PromoFeed } from "../../../src/lib/promos/types";
import { checkFeed } from "../src/feed-check";
import { FEED_URL } from "../src/lib/feed-url";
import { artDate } from "../src/lib/time";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, "../../../src/data/promos-snapshot.json");
const src = process.argv[2] ?? FEED_URL;
const feed = (/^https?:/.test(src) ? await (await fetch(src)).json() : JSON.parse(readFileSync(src, "utf8"))) as PromoFeed;
const problems = checkFeed(feed, { today: artDate() });
if (problems.length) {
  console.error(`el feed no cumple el contrato: ${problems.slice(0, 5).join("; ")}`);
  process.exit(1);
}
writeFileSync(OUT, JSON.stringify(feed) + "\n");
console.log(`${OUT}: ${feed.promos.length} promos de ${feed.generatedAt} (${(JSON.stringify(feed).length / 1024).toFixed(0)} KB)`);
