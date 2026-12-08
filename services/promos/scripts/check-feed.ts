// Valida un feed publicado contra el contrato (src/lib/promos/types.ts) y que sus logos existan.
//
//   tsx scripts/check-feed.ts [URL o archivo]          (por defecto, el feed público)
//
// Sale con 1 si hay problemas.

import { readFileSync } from "node:fs";
import type { PromoFeed } from "../../../src/lib/promos/types";
import { checkFeed } from "../src/feed-check";
import { FEED_URL } from "../src/lib/feed-url";
import { artDate } from "../src/lib/time";

const src = process.argv[2] ?? FEED_URL;
const remote = /^https?:/.test(src);
const feed = (remote ? await (await fetch(src)).json() : JSON.parse(readFileSync(src, "utf8"))) as PromoFeed;

const problems = checkFeed(feed, { today: artDate() });
const ageH = (Date.now() - Date.parse(feed.generatedAt)) / 3.6e6;
if (Date.now() > Date.parse(feed.staleAfter)) problems.push(`feed vencido: staleAfter ${feed.staleAfter}`);
if (remote) {
  const base = new URL("..", src).toString();
  for (const i of feed.issuers.filter((i) => i.logo)) {
    const r = await fetch(base + i.logo, { method: "HEAD" });
    if (!r.ok || !/image\/png/.test(r.headers.get("content-type") ?? "")) problems.push(`logo ${i.logo}: ${r.status}`);
  }
}
console.log(`${feed.promos.length} promos, ${feed.issuers.filter((i) => i.logo).length}/${feed.issuers.length} emisores con logo, generado hace ${ageH.toFixed(1)} h`);
if (problems.length) {
  console.error(`${problems.length} problemas:\n  ${problems.slice(0, 40).join("\n  ")}`);
  process.exit(1);
}
console.log("OK: cumple el contrato de src/lib/promos/types.ts");
