#!/usr/bin/env node
// Salud de súpers (todos los días) y estimados semanales (con --estimates), en la Pi.
// Usa el código de la app tal cual (resolveCart y los adaptadores de src/lib/stores) vía
// scripts/lib/app.mjs, como scripts/calibrate-prices.mjs. Node 22.18+ pelado, sin tsx.
//
//   node services/promos/src/salud/run.mjs [--estimates] [--out DIR] [--state DIR]
//        [--stores coto,dia] [--no-alert] [--test-webhook]
//
// Escribe:
//   <out>/health/status.json        el resultado (nginx da 404: solo por ssh)
//   <out>/estimates/v1.json         el feed de estimados (público), solo si se pudo publicar
//   <state>/health/runs.log         una línea por corrida
//   <state>/health/alert.json       el último día que se avisó (una alerta por día)
//   <state>/estimates/archive/      los feeds publicados antes (los últimos 12)
// Ver services/promos/README.md, «Salud de súpers».

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { importApp } from "../../../../scripts/lib/app.mjs";
import { alertBody, artDay, computeEstimates, judgeStore, packPrice, shouldAlert } from "./check.ts";

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
};
const flag = (name) => process.argv.includes(`--${name}`);

const OUT = resolve(arg("out", process.env.SALUD_OUT ?? ".local/public"));
const STATE = resolve(arg("state", process.env.SALUD_STATE ?? ".local/state"));
const WEBHOOK_FILE = process.env.SALUD_WEBHOOK_FILE ?? "/run/secrets/t3-webhook";
/** Lo básico que cualquier súper tiene: si esto falla, el súper está roto. */
const STAPLES = ["leche", "arroz", "huevos", "fideos-spaghetti", "harina-000", "pure-tomate"];
/** Una cadena por empresa (Jumbo, Disco y Vea son Cencosud, con los mismos precios). */
const ESTIMATE_STORES = ["coto", "carrefour", "dia", "jumbo", "changomas"];
/** La Anónima contesta a la app pero no a Node (una página vacía): acá siempre daría rota. Sacarla de la lista cuando ande. */
const HEALTH_SKIP = ["laanonima"];
/** Los estimados salen los lunes: más viejos que esto, la corrida semanal murió sin avisar. */
const ESTIMATES_LATE_DAYS = 8;
const RETRY_AFTER_MS = 20_000;
const ARCHIVE_KEEP = 12;

const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function writeAtomic(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}
const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

function readWebhook() {
  try {
    const url = readFileSync(WEBHOOK_FILE, "utf8").trim();
    return /^https:\/\//.test(url) ? url : null;
  } catch {
    return null;
  }
}

/** POST al webhook de T3. Nunca imprime la URL. */
async function postWebhook(body) {
  const url = readWebhook();
  if (!url) return { ok: false, detail: "sin webhook (secrets/t3-webhook)" };
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
    const text = (await res.text().catch(() => "")).slice(0, 200).replace(/\s+/g, " ");
    return { ok: res.ok, detail: `HTTP ${res.status}${text ? ` «${text}»` : ""}` };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.name : "error" };
  }
}

if (flag("test-webhook")) {
  const r = await postWebhook({ day: "test", test: true });
  log(`webhook de prueba: ${r.ok ? "ok" : "falló"} (${r.detail})`);
  process.exit(r.ok ? 0 : 1);
}

const { resolveCart } = await importApp("src/lib/cart.ts");
const { STORES, searchStore } = await importApp("src/lib/stores/index.ts");
const { ingredientsById } = await importApp("src/lib/catalog.ts");
const { applyEstimates, sanitizeEstimates } = await importApp("src/lib/estimates.ts");

// Los estimados en uso: el feed publicado (lo que ven los teléfonos), si no ingredients.json.
const FEED_FILE = join(OUT, "estimates", "v1.json");
const published = sanitizeEstimates(readJson(FEED_FILE), ingredientsById);
applyEstimates(published);
const current = (ing) => published?.prices[ing.id] ?? ing.estPriceArs;

/** Resuelve un paquete de cada ingrediente; las líneas que fallan se piden una vez más. */
async function resolveWithRetry(store, ids, concurrency) {
  const ask = (list) => resolveCart({ store, lines: list.map((id) => ({ ingredientId: id, needed: ingredientsById.get(id).pack.size })) }, { concurrency }).then((c) => c.lines);
  const first = await ask(ids);
  const failed = first.filter((l) => l.status === "error").map((l) => l.ingredientId);
  if (!failed.length) return first;
  await sleep(RETRY_AFTER_MS);
  const again = new Map((await ask(failed)).map((l) => [l.ingredientId, l]));
  return first.map((l) => again.get(l.ingredientId) ?? l);
}

function sampleOf(line) {
  const ing = ingredientsById.get(line.ingredientId);
  const estimate = current(ing);
  const s = { ingredientId: line.ingredientId, status: line.status, estimate };
  if (line.status !== "ok") return s;
  const pp = line.covers > 0 ? packPrice(line.cost, line.covers, ing.pack.size) : Number.NaN;
  return { ...s, product: line.product?.name, cost: line.cost, covers: line.covers, packPrice: Math.round(pp), ratio: Math.round((pp / estimate) * 100) / 100 };
}

/** El mensaje de una búsqueda que falla (resolveCart no lo guarda). */
async function probeError(store, ingredientId) {
  try {
    await searchStore(store, ingredientsById.get(ingredientId).searchTerms[0], { limit: 4 });
    return "la búsqueda directa anduvo al reintentar";
  } catch (e) {
    return e instanceof Error ? e.message.slice(0, 160) : String(e);
  }
}

const started = new Date();
const day = artDay(started);
const only = arg("stores")?.split(",");
const stores = STORES.map((s) => s.id).filter((id) => (only ? only.includes(id) : !HEALTH_SKIP.includes(id)));

// 1. Salud: unas pocas líneas por súper.
const checks = [];
for (const store of stores) {
  let lines;
  try {
    lines = await resolveWithRetry(store, STAPLES, 2);
  } catch (e) {
    lines = STAPLES.map((id) => ({ ingredientId: id, status: "error" }));
  }
  const firstErr = lines.find((l) => l.status === "error");
  const check = judgeStore(store, lines.map(sampleOf), firstErr ? await probeError(store, firstErr.ingredientId) : undefined);
  checks.push(check);
  log(`${store.padEnd(10)} ${check.ok ? "ok" : `ROTO ${check.problem}`}  ${check.lines.map((l) => `${l.ingredientId}=${l.status === "ok" ? `${l.ratio}×` : l.status}`).join(" ")}${check.sample ? `\n           ${check.sample}` : ""}`);
}

// 2. Estimados (semanal): todo el catálogo en un súper por empresa.
let estimates = null;
if (flag("estimates")) {
  const ings = [...ingredientsById.values()];
  const samples = new Map(ings.map((i) => [i.id, []]));
  const perStore = {};
  for (const store of ESTIMATE_STORES) {
    let lines = [];
    try {
      lines = await resolveWithRetry(store, ings.map((i) => i.id), 3);
    } catch (e) {
      log(`estimados: ${store} falló entero (${e instanceof Error ? e.message : e})`);
    }
    perStore[store] = { ok: 0, notFound: 0, error: 0 };
    for (const l of lines) {
      perStore[store][l.status === "not-found" ? "notFound" : l.status]++;
      const ing = ingredientsById.get(l.ingredientId);
      if (l.status === "ok" && l.covers > 0 && l.cost > 0) samples.get(ing.id).push(packPrice(l.cost, l.covers, ing.pack.size));
    }
    log(`estimados: ${store.padEnd(10)} ${perStore[store].ok} con precio, ${perStore[store].notFound} sin producto, ${perStore[store].error} con error`);
  }
  const result = computeEstimates(ings.map((i) => ({ id: i.id, bundled: i.estPriceArs, previous: current(i), samples: samples.get(i.id) })));
  const generatedAt = new Date().toISOString();
  if (result.publish) {
    const feed = { schema: 1, generatedAt, basis: { stores: ESTIMATE_STORES, method: "mediana por paquete del catálogo, ±35 % por semana" }, prices: result.prices };
    // Que la app lo acepte entero: si algo quedara afuera, es un bug de acá.
    const check = sanitizeEstimates(feed, ingredientsById);
    const rejected = Object.keys(feed.prices).filter((id) => check?.prices[id] === undefined);
    if (rejected.length) throw new Error(`la app rechazaría: ${rejected.join(", ")}`);
    const archive = join(STATE, "estimates", "archive");
    if (existsSync(FEED_FILE)) {
      mkdirSync(archive, { recursive: true });
      writeFileSync(join(archive, `${artDay(new Date(readJson(FEED_FILE)?.generatedAt ?? Date.now()))}.json`), readFileSync(FEED_FILE));
      for (const old of readdirSync(archive).sort().slice(0, -ARCHIVE_KEEP)) rmSync(join(archive, old));
    }
    writeAtomic(FEED_FILE, JSON.stringify(feed) + "\n");
  }
  const moves = result.changes.map((c) => (c.to - c.from) / c.from);
  estimates = {
    generatedAt,
    published: result.publish,
    problem: result.problem,
    previous: published ? published.generatedAt : "ingredients.json",
    perStore,
    ingredients: ings.length,
    moved: result.changes.length,
    clamped: result.changes.filter((c) => c.clamped).length,
    medianMovePct: moves.length ? Math.round(moves.sort((a, b) => a - b)[Math.floor(moves.length / 2)] * 1000) / 10 : 0,
    failed: result.failed,
    changes: result.changes,
  };
  log(`estimados: ${result.publish ? "publicado" : "NO publicado"}; ${estimates.moved} de ${ings.length} cambiaron (mediana ${estimates.medianMovePct} %, ${estimates.clamped} recortados a ±35 %), ${result.failed.length} sin dato`);
  for (const c of [...result.changes].sort((a, b) => Math.abs(b.to / b.from - 1) - Math.abs(a.to / a.from - 1))) {
    log(`  ${c.id.padEnd(20)} ${String(c.from).padStart(7)} -> ${String(c.to).padStart(7)} (${(((c.to - c.from) / c.from) * 100).toFixed(0)} %, mediana ${c.raw}, n=${c.stores}${c.clamped ? ", recortado" : ""})`);
  }
  if (result.problem) log(`ALERT estimados: ${result.problem}`);
}

// 3. Alerta, estado y log.
const age = published ? (Date.now() - Date.parse(published.generatedAt)) / 86_400_000 : 0;
const late = !estimates && age > ESTIMATES_LATE_DAYS ? `el feed de estimados tiene ${Math.floor(age)} días: la corrida del lunes no terminó` : null;
if (late) log(`ALERT estimados: ${late}`);
const body = alertBody(day, checks, estimates?.problem ?? late);
const alertFile = join(STATE, "health", "alert.json");
const lastAlert = readJson(alertFile)?.day ?? null;
let alert = { sent: false, detail: body ? "" : "nada roto" };
if (body) for (const s of body.stores) log(`ALERT ${s.id}: ${s.problem} — ${s.sample}`);
if (body && flag("no-alert")) alert.detail = "--no-alert";
else if (body && !shouldAlert(body, lastAlert)) alert.detail = `ya se avisó hoy (${lastAlert})`;
else if (body) {
  const r = await postWebhook(body);
  alert = { sent: r.ok, detail: r.detail };
  if (r.ok) writeAtomic(alertFile, JSON.stringify({ day, at: new Date().toISOString() }) + "\n");
  log(`ALERT ${r.ok ? "enviada" : "NO se pudo enviar"} (${r.detail})`);
}

const status = {
  schema: 1,
  checkedAt: started.toISOString(),
  finishedAt: new Date().toISOString(),
  day,
  ok: !body,
  estimatesInUse: published ? published.generatedAt : "ingredients.json",
  stores: checks,
  estimates,
  alert,
};
writeAtomic(join(OUT, "health", "status.json"), JSON.stringify(status, null, 2) + "\n");
const broken = checks.filter((c) => !c.ok);
const line = [
  started.toISOString(),
  `ok=${checks.length - broken.length}/${checks.length}`,
  broken.length ? `rotos=${broken.map((c) => `${c.id}:${c.problem}`).join(",")}` : "rotos=-",
  estimates ? `estimados=${estimates.published ? `publicado,${estimates.moved}cambios` : "no-publicado"}` : "estimados=-",
  `alerta=${alert.sent ? "enviada" : alert.detail.replace(/\s+/g, "_") || "-"}`,
].join(" ");
mkdirSync(join(STATE, "health"), { recursive: true });
appendFileSync(join(STATE, "health", "runs.log"), line + "\n");
log(line);
