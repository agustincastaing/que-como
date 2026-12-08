// Resumen legible de un feed publicado: tabla de cobertura y lista de promos.
//
//   tsx scripts/report.ts [URL o archivo del feed] [--list] [--store coto]
//
// Por defecto lee el feed público.

import { readFileSync } from "node:fs";
import type { Promo, PromoFeed } from "../../../src/lib/promos/types";
import { FEED_URL } from "../src/lib/feed-url";

const src = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? FEED_URL;
const list = process.argv.includes("--list");
const storeFilter = process.argv.includes("--store") ? process.argv[process.argv.indexOf("--store") + 1] : undefined;

const DAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

async function load(): Promise<PromoFeed> {
  if (/^https?:/.test(src)) return (await (await fetch(src)).json()) as PromoFeed;
  return JSON.parse(readFileSync(src, "utf8")) as PromoFeed;
}

const capsKnown = (p: Promo) => p.caps.length > 0 || p.conditions.some((c) => c.startsWith("Sin tope"));

const feed = await load();
const stores = [...new Set(feed.promos.map((p) => p.stores[0]))].sort();
console.log(`Feed ${feed.generatedAt} · ${feed.promos.length} promos · vence ${feed.staleAfter}\n`);
console.log("| Cadena | Promos | Online | % (no cuotas) | Tope conocido | Alta | Media | Baja |");
console.log("|---|---:|---:|---:|---:|---:|---:|---:|");
for (const s of stores) {
  const ps = feed.promos.filter((p) => p.stores[0] === s);
  const pct = ps.filter((p) => p.benefit.type === "porcentaje");
  const known = pct.filter(capsKnown).length;
  const c = (k: Promo["confidence"]) => ps.filter((p) => p.confidence === k).length;
  console.log(`| ${s} | ${ps.length} | ${ps.filter((p) => p.channels.includes("online")).length} | ${pct.length} | ${pct.length ? Math.round((known / pct.length) * 100) : 0} % | ${c("alta")} | ${c("media")} | ${c("baja")} |`);
}
const pctAll = feed.promos.filter((p) => p.benefit.type === "porcentaje");
console.log(`| **Total** | ${feed.promos.length} | ${feed.promos.filter((p) => p.channels.includes("online")).length} | ${pctAll.length} | ${Math.round((pctAll.filter(capsKnown).length / Math.max(pctAll.length, 1)) * 100)} % | ${feed.promos.filter((p) => p.confidence === "alta").length} | ${feed.promos.filter((p) => p.confidence === "media").length} | ${feed.promos.filter((p) => p.confidence === "baja").length} |`);
console.log(`\nFuentes: ${feed.sources.map((s) => `${s.id} ${s.ok ? "ok" : "FALLA"} (${s.count})`).join(" · ")}`);
console.log(`Emisores con logo: ${feed.issuers.filter((i) => i.logo).length}/${feed.issuers.length}`);

if (list) {
  for (const p of feed.promos.filter((p) => !storeFilter || p.stores.includes(storeFilter as never))) {
    const days = p.weekdays.length ? p.weekdays.map((d) => DAYS[d]).join(",") : "todos";
    console.log(`\n[${p.confidence}] ${p.stores.join(",")} · ${p.title} · ${days} · ${p.channels.join("+")} · ${p.validFrom}→${p.validTo} · ${p.sources.map((s) => s.id).join("+")}`);
    console.log(`   ${p.conditions.join(" | ")}`);
    console.log(`   requires ${JSON.stringify(p.requires)}${p.minPurchase ? ` min ${p.minPurchase}` : ""}  caps ${JSON.stringify(p.caps)}  ${p.id}`);
  }
}
