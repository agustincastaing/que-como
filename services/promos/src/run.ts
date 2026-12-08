// Una corrida del pipeline de promos: fetch → parse → extract → validate → merge →
// diff → publish. Pensado para `docker compose run --rm pipeline` desde un timer
// de systemd; también corre local (ver README).
//
//   tsx src/run.ts [--out DIR] [--state DIR] [--logos DIR] [--only coto,modo]
//                  [--fixtures DIR] [--record DIR] [--no-extract]
//
// Sale con código 1 si la corrida entera falló (el feed anterior queda como estaba).

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { PromoFeed } from "../../../src/lib/promos/types";
import { checkFeed } from "./feed-check";
import type { Draft, ParseResult } from "./lib/draft";
import { createHttp } from "./lib/http";
import { feedIssuers } from "./lib/issuers";
import { artDate } from "./lib/time";
import { ADAPTERS, buildPromos, finalize, makeFeed, prepare } from "./pipeline";
import { extractAll, readApiKey, type ExtractStats } from "./stages/extract";
import { archiveFeed, decideSource, diffFeeds, readJson, syncLogos, writeAtomic, type LastGood, type SourceHealth } from "./stages/publish";

const here = dirname(fileURLToPath(import.meta.url));

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

const OUT = resolve(arg("out") ?? process.env.PROMOS_OUT ?? "/data/public");
const STATE = resolve(arg("state") ?? process.env.PROMOS_STATE ?? "/data/state");
const LOGOS = resolve(arg("logos") ?? process.env.PROMOS_LOGOS ?? join(here, "../../../assets/promos/logos"));
const LOGO_MANIFEST = join(here, "../logos.json");
const KEY_FILE = process.env.PROMOS_KEY_FILE ?? "/run/secrets/anthropic-key";
const ONLY = arg("only")?.split(",");
const FIXTURES = arg("fixtures");
const RECORD = arg("record");

const log = (msg: string) => console.log(msg);
const alert = (msg: string) => console.error(`ALERT ${msg}`);

interface SourceStatus {
  id: string;
  kind: string;
  ok: boolean;
  usedLastGood: boolean;
  fetchedAt: string;
  lastOkAt?: string;
  count: number;
  rawCount?: number;
  published: number;
  durationMs: number;
  consecutiveFailures: number;
  error?: string;
  note?: string;
  skipped: Record<string, number>;
  skippedDetail: string[];
}

async function main() {
  const started = Date.now();
  const now = new Date();
  const generatedAt = now.toISOString();
  const today = artDate(now);
  mkdirSync(join(OUT, "promos"), { recursive: true });
  mkdirSync(STATE, { recursive: true });
  const healthFile = join(STATE, "health.json");
  const health = readJson<Record<string, SourceHealth>>(healthFile) ?? {};
  const http = createHttp();
  const alerts: string[] = [];
  log(`run ${generatedAt} (ART ${today}) out=${OUT} state=${STATE}`);

  const adapters = ADAPTERS.filter((a) => !ONLY || ONLY.includes(a.id));
  const statuses: SourceStatus[] = [];
  const fresh = new Map<string, Draft[]>();
  const parsedBySource = new Map<string, ParseResult>();

  await Promise.all(
    adapters.map(async (a) => {
      const t0 = Date.now();
      const st: SourceStatus = { id: a.id, kind: a.kind, ok: false, usedLastGood: false, fetchedAt: new Date().toISOString(), count: 0, published: 0, durationMs: 0, consecutiveFailures: 0, skipped: {}, skippedDetail: [] };
      statuses.push(st);
      try {
        let raw: unknown;
        if (FIXTURES) raw = JSON.parse(readFileSync(join(FIXTURES, `${a.id}.json`), "utf8"));
        else raw = await a.fetch({ http, now, today });
        if (RECORD) {
          mkdirSync(RECORD, { recursive: true });
          writeFileSync(join(RECORD, `${a.id}.json`), JSON.stringify(raw));
        }
        const parsed = a.parse(raw, { today, fetchedAt: st.fetchedAt });
        parsedBySource.set(a.id, parsed);
        st.rawCount = parsed.rawCount;
        for (const s of parsed.skipped) {
          st.skipped[s.reason] = (st.skipped[s.reason] ?? 0) + 1;
          if (st.skippedDetail.length < 40) st.skippedDetail.push(`${s.reason}: ${s.detail}`);
        }
        fresh.set(a.id, prepare(parsed.drafts));
      } catch (e) {
        st.error = e instanceof Error ? e.message : String(e);
      } finally {
        st.durationMs = Date.now() - t0;
      }
    }),
  );

  // Extracción (solo con clave y solo de textos nuevos).
  const apiKey = flag("no-extract") ? undefined : readApiKey(KEY_FILE);
  const allFresh = [...fresh.values()].flat();
  const { results, stats: extractStats } = await extractAll(allFresh, { cacheDir: join(STATE, "extract-cache"), apiKey, log });
  if (!apiKey) log(`extract: sin clave (${KEY_FILE} no existe): solo campos estructurados y reglas; ${extractStats.cached} legales salieron de la caché`);
  else log(`extract: ${extractStats.called} pedidos, ${extractStats.cached} de caché, ${extractStats.failed} fallidos, US$${extractStats.costUsd}`);
  for (const drafts of fresh.values()) finalize(drafts, results, today);

  // Salud por fuente: lo nuevo, o lo último bueno.
  const useDrafts: Draft[] = [];
  for (const st of statuses) {
    const lgFile = join(STATE, "last-good", `${st.id}.json`);
    const lastGood = readJson<LastGood>(lgFile);
    const drafts = fresh.get(st.id);
    st.count = drafts?.length ?? 0;
    const decision = decideSource(health[st.id], lastGood, st.error ? { ok: false, error: st.error } : { ok: true, count: st.count }, generatedAt);
    health[st.id] = decision.health;
    st.consecutiveFailures = decision.health.consecutiveFailures;
    st.lastOkAt = decision.health.lastOkAt;
    if (decision.accept) {
      st.ok = true;
      if (decision.reason) st.note = decision.reason;
      useDrafts.push(...drafts!);
      writeAtomic(lgFile, JSON.stringify({ at: generatedAt, count: st.count, drafts: drafts! } satisfies LastGood));
    } else {
      st.ok = false;
      st.error = decision.reason;
      if (lastGood) {
        st.usedLastGood = true;
        useDrafts.push(...lastGood.drafts);
        log(`${st.id}: ${decision.reason} → uso lo último bueno (${lastGood.count} promos de ${lastGood.at})`);
      } else log(`${st.id}: ${decision.reason} → sin datos anteriores, la fuente queda vacía`);
      if (st.consecutiveFailures >= 2) {
        const msg = `source=${st.id} falló ${st.consecutiveFailures} corridas seguidas: ${decision.reason}`;
        alerts.push(msg);
        alert(msg);
      }
    }
  }
  writeAtomic(healthFile, JSON.stringify(health, null, 2));

  const { promos, reasons } = buildPromos(useDrafts, today, generatedAt);
  for (const st of statuses) st.published = promos.filter((p) => p.sources[0].id === st.id).length;

  const manifest = readJson<Record<string, { color: string; source: string }>>(LOGO_MANIFEST) ?? {};
  const logos: Record<string, { file: string; color: string } | undefined> = {};
  for (const [id, m] of Object.entries(manifest)) if (existsSync(join(LOGOS, `${id}.png`))) logos[id] = { file: `${id}.png`, color: m.color };
  const issuers = feedIssuers(logos);
  const feed = makeFeed({
    generatedAt,
    promos,
    issuers,
    sources: statuses
      .sort((a, b) => ADAPTERS.findIndex((x) => x.id === a.id) - ADAPTERS.findIndex((x) => x.id === b.id))
      .map((s) => ({ id: s.id, ok: s.ok, lastOkAt: s.lastOkAt ?? "", count: s.usedLastGood ? (readJson<LastGood>(join(STATE, "last-good", `${s.id}.json`))?.count ?? 0) : s.count })),
  });
  const problems = checkFeed(feed, { today });
  if (problems.length) throw new Error(`el feed no cumple el contrato (${problems.length} problemas): ${problems.slice(0, 5).join("; ")}`);
  if (!promos.length) throw new Error("0 promos en total: no publico un feed vacío");

  const feedFile = join(OUT, "promos", "v1.json");
  const prev = readJson<PromoFeed>(feedFile);
  const diff = diffFeeds(prev, feed);
  const json = JSON.stringify(feed);
  const logosCopied = syncLogos(LOGOS, join(OUT, "logos"));
  writeAtomic(feedFile, json);
  const archived = archiveFeed(join(OUT, "promos"), json, generatedAt);

  const byStore: Record<string, Record<string, number>> = {};
  for (const p of promos) {
    const s = (byStore[p.stores[0]] ??= { total: 0, alta: 0, media: 0, baja: 0, conTope: 0, online: 0 });
    s.total++;
    s[p.confidence]++;
    if (p.benefit.type !== "cuotas" && (p.caps.length || !p.conditions[0]?.startsWith("Tope sin dato"))) s.conTope++;
    if (p.channels.includes("online")) s.online++;
  }
  const status = {
    ok: true,
    generatedAt,
    today,
    durationMs: Date.now() - started,
    feed: { url: "promos/v1.json", promos: promos.length, bytes: json.length, archived: archived.split("/").slice(-1)[0] },
    diff: { added: diff.added.length, removed: diff.removed.length, changed: diff.changed.length, unchanged: diff.unchanged, addedIds: diff.added.slice(0, 50), removedIds: diff.removed.slice(0, 50), changedIds: diff.changed.slice(0, 50) },
    byStore,
    extraction: extractStats satisfies ExtractStats,
    sources: statuses,
    alerts,
    lowConfidence: Object.fromEntries(promos.filter((p) => p.confidence === "baja").map((p) => [p.id, reasons[p.id] ?? []])),
    reasons,
    logos: { copied: logosCopied, issuersWithLogo: issuers.filter((i) => i.logo).length, issuersWithoutLogo: issuers.filter((i) => !i.logo).map((i) => i.id) },
  };
  writeAtomic(join(OUT, "promos", "status.json"), JSON.stringify(status, null, 2));
  appendFileSync(join(STATE, "runs.log"), JSON.stringify({ at: generatedAt, ok: true, promos: promos.length, diff: status.diff.added + "+/" + status.diff.removed + "-/" + status.diff.changed + "~", alerts: alerts.length, sources: statuses.map((s) => `${s.id}:${s.ok ? "ok" : "FAIL"}:${s.count}`).join(" ") }) + "\n");

  log(`publicado ${feedFile}: ${promos.length} promos (+${diff.added.length} −${diff.removed.length} ~${diff.changed.length}), ${Date.now() - started} ms`);
  for (const st of statuses) log(`  ${st.id.padEnd(10)} ${st.ok ? "ok  " : "FAIL"} ${String(st.count).padStart(3)} borradores → ${String(st.published).padStart(3)} promos${st.usedLastGood ? " (último bueno)" : ""}${st.error ? `  ${st.error}` : ""}`);
  for (const [store, s] of Object.entries(byStore)) log(`  ${store.padEnd(10)} ${s.total} promos (alta ${s.alta}, media ${s.media}, baja ${s.baja}, online ${s.online})`);
}

main().catch((e) => {
  const msg = e instanceof Error ? e.stack ?? e.message : String(e);
  alert(`run failed: ${msg}`);
  try {
    // El feed anterior queda intacto; status.json dice que esta corrida falló.
    const statusFile = join(OUT, "promos", "status.json");
    const prev = readJson<Record<string, unknown>>(statusFile) ?? {};
    writeAtomic(statusFile, JSON.stringify({ ...prev, ok: false, failedAt: new Date().toISOString(), error: msg.split("\n")[0], alerts: [`run failed: ${msg.split("\n")[0]}`] }, null, 2));
    appendFileSync(join(STATE, "runs.log"), JSON.stringify({ at: new Date().toISOString(), ok: false, error: msg.split("\n")[0] }) + "\n");
  } catch {
    /* sin disco: alcanza con el log */
  }
  process.exit(1);
});
