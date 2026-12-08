// Graba fixtures chicos para los tests a partir de una corrida real:
//
//   tsx src/run.ts --out .local/public --state .local/state --record .local/raw --no-extract
//   tsx scripts/record-fixtures.ts [--raw .local/raw]
//
// Recorta cada respuesta a lo que los tests necesitan (promos vigentes y del mes
// anterior, legales acortados) para no commitear megas.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { diaCardsFromHtml } from "../src/adapters/dia";
import { nextFlight } from "../src/adapters/modo";

const here = dirname(fileURLToPath(import.meta.url));
const RAW = process.argv.includes("--raw") ? process.argv[process.argv.indexOf("--raw") + 1] : join(here, "../.local/raw");
const OUT = join(here, "../test/fixtures");
const read = (id: string) => JSON.parse(readFileSync(join(RAW, `${id}.json`), "utf8"));
const write = (id: string, data: unknown) => {
  const s = JSON.stringify(data);
  writeFileSync(join(OUT, `${id}.json`), s);
  console.log(`${id}: ${(s.length / 1024).toFixed(0)} KB`);
};
const cut = (s: string | null | undefined, n: number) => (s && s.length > n ? s.slice(0, n) : s);
const SINCE = "2026-10-01";

// Coto: todas las promos (son pocas) y algunas secciones del legal.
{
  const raw = read("coto");
  const find = (x: unknown): string | null => {
    if (typeof x === "string") return x.includes('id="legal-') ? x : null;
    if (x && typeof x === "object") for (const v of Object.values(x)) { const r = find(v); if (r) return r; }
    return null;
  };
  const decoded = find(raw.legal) ?? "";
  const parts = decoded.split(/(?=<div[^>]*\bid="legal-)/);
  const keep = parts.filter((p) => /id="legal-(banco-ciudad-lunes|banco-icbc-20|descuento-modo-martes|banco-columbia-jueves|banco-supervielle-martes)/.test(p)).map((p) => cut(p, 6000));
  write("coto", { promos: raw.promos, legal: { contents: [{ html: keep.join("\n") }] } });
}

// Carrefour y ChangoMás: promos desde octubre, con el legal recortado.
for (const id of ["carrefour", "changomas"]) {
  const raw = read(id);
  write(id, {
    promos: raw.promos.filter((p: { active_to?: string }) => (p.active_to ?? "") >= SINCE).map((p: { legal?: string }) => ({ ...p, legal: cut(p.legal, 2500) })),
    banks: raw.banks,
    cards: raw.cards,
  });
}

// Día: solo las tarjetas, envueltas en el mismo <script> que la página.
{
  const cards = diaCardsFromHtml(read("dia")).map((c) => ({ ...c, terms: cut(c.terms, 3000) }));
  write("dia", `<html><script>${JSON.stringify({ "store.custom#medios-de-pago": { props: { cards } } })}</script></html>`);
}

// Cencosud: promos que vencen desde octubre.
{
  const raw = read("cencosud");
  const list = JSON.parse(raw.value).filter((p: { dateEnd: string }) => Number(p.dateEnd) * 1000 >= Date.parse(`${SINCE}T03:00:00Z`));
  write("cencosud", { id: raw.id, value: JSON.stringify(list.map((p: { legals?: string }) => ({ ...p, legals: cut(p.legals, 2000) }))) });
}

// MODO: de cada página, solo el objeto de la promo y su legal, en el mismo formato de flight.
{
  const raw = read("modo");
  const pages = raw.pages.map((pg: { slug: string; store: string; html: string }) => {
    const fl = nextFlight(pg.html);
    const tail = `"slug":"${pg.slug}"}`;
    const end = fl.indexOf(tail) + tail.length;
    let depth = 0;
    let k = end - 1;
    for (; k >= 0; k--) {
      if (fl[k] === "}") depth++;
      else if (fl[k] === "{" && --depth === 0) break;
    }
    const obj = fl.slice(k, end);
    const ref = obj.match(/"tyc":\{[^}]*?"description":"\$(\w+)"/)?.[1];
    const tycStart = ref ? fl.search(new RegExp(`(?:^|\\n)${ref}:T[0-9a-f]+,`)) : -1;
    const tycLine = tycStart >= 0 ? fl.slice(tycStart).replace(/^\n/, "").match(new RegExp(`^${ref}:T([0-9a-f]+),`)) : null;
    let tyc = "";
    if (tycLine) {
      const start = fl.indexOf(tycLine[0], tycStart) + tycLine[0].length;
      const bytes = parseInt(tycLine[1], 16);
      tyc = `\n${tycLine[0]}${Buffer.from(fl.slice(start, start + bytes + 64), "utf8").subarray(0, bytes).toString("utf8")}`;
    }
    const flight = `x:${obj}\n${tyc}`;
    return { slug: pg.slug, store: pg.store, html: `<script>self.__next_f.push([1,${JSON.stringify(flight)}])</script>` };
  });
  write("modo", { pages });
}

// Cuenta DNI: solo las cadenas del catálogo.
{
  const raw = read("cuentadni");
  const stores = ["coto", "carrefour", "dia", "changomas", "jumbo", "disco", "vea"];
  write("cuentadni", { list: raw.list.filter((x: { url?: string }) => stores.includes((x.url ?? "").toLowerCase())), details: raw.details });
}

write("bbva", read("bbva"));
