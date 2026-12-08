/** @jest-environment node */
// De punta a punta con las fuentes grabadas: el feed cumple el contrato, las
// reglas duras se aplican y "publicar solo" falla del lado seguro.

import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkFeed } from "../src/feed-check";
import { baseDraft, type Draft } from "../src/lib/draft";
import { feedIssuers } from "../src/lib/issuers";
import { ADAPTERS, buildPromos, finalize, makeFeed, prepare } from "../src/pipeline";
import { applyExtraction, type Extraction } from "../src/stages/extract";
import { archiveFeed, decideSource, diffFeeds, writeAtomic } from "../src/stages/publish";
import { validateDraft } from "../src/stages/validate";

const TODAY = "2026-11-01";
const AT = "2026-11-01T12:00:00.000Z";

function allDrafts(): Draft[] {
  const out: Draft[] = [];
  for (const a of ADAPTERS) {
    const raw = JSON.parse(readFileSync(join(__dirname, "fixtures", `${a.id}.json`), "utf8"));
    out.push(...prepare(a.parse(raw, { today: TODAY, fetchedAt: AT }).drafts));
  }
  return finalize(out, new Map(), TODAY);
}

describe("feed de punta a punta", () => {
  const { promos } = buildPromos(allDrafts(), TODAY, AT);
  const feed = makeFeed({ generatedAt: AT, promos, issuers: feedIssuers({ bna: { file: "bna.png", color: "#00738D" } }), sources: ADAPTERS.map((a) => ({ id: a.id, ok: true, lastOkAt: AT, count: 1 })) });

  it("cumple el contrato de src/lib/promos/types.ts", () => {
    expect(checkFeed(feed, { today: TODAY })).toEqual([]);
    expect(feed.staleAfter).toBe("2026-11-04T12:00:00.000Z");
  });
  it("cubre las siete cadenas", () => {
    expect(new Set(promos.flatMap((p) => p.stores))).toEqual(new Set(["coto", "carrefour", "dia", "jumbo", "disco", "vea", "changomas"]));
  });
  it("Coto MODO martes: dos fuentes que coinciden → alta", () => {
    const p = promos.find((p) => p.stores[0] === "coto" && p.requires[0].via === "modo" && !p.requires[0].issuers && p.benefit.type === "porcentaje" && p.benefit.pct === 25)!;
    expect(p.sources.map((s) => s.id).sort()).toEqual(["coto", "modo"]);
    expect(p.confidence).toBe("alta");
    expect(p.channels).toEqual(["sucursal"]);
  });
  it("Vea MODO: el tope de BBVA confirma el de MODO", () => {
    const p = promos.find((p) => p.stores[0] === "vea" && p.requires[0].via === "modo")!;
    expect(p.sources.map((s) => s.id)).toEqual(["modo", "bbva"]);
    expect(p.caps).toEqual([{ amount: 25000, period: "mes", per: "banco" }]);
    expect(p.confidence).toBe("alta");
  });
  it("ningún número publicado sin estar literal en la fuente: lo que no pasa sale con confianza baja", () => {
    const d = baseDraft({
      sourceId: "test", sourceKind: "cadena", nativeId: "x", stores: ["coto"], channels: ["online"], weekdays: [2],
      benefit: { type: "porcentaje", pct: 30 }, issuers: ["galicia"], validFrom: TODAY, validTo: "2026-11-30",
      shortText: "30% de descuento. Tope de reintegro $10.000 por mes", legalUrl: "https://x", structured: {},
      caps: [{ amount: 12000, period: "mes", per: "persona" }], capsKnown: true, fetchedAt: AT,
    });
    d.flags.push(...validateDraft(d, TODAY));
    expect(d.flags).toContain("tope: 12000 no está literal en la fuente");
    const { promos } = buildPromos([d], TODAY, AT);
    expect(promos[0].confidence).toBe("baja");
  });
  it("lo vencido no se publica", () => {
    const d = baseDraft({
      sourceId: "test", sourceKind: "cadena", nativeId: "old", stores: ["dia"], channels: ["online"], weekdays: [],
      benefit: { type: "porcentaje", pct: 10 }, issuers: [], validFrom: "2026-10-01", validTo: "2026-10-31",
      shortText: "10%", legalUrl: "https://x", structured: {}, fetchedAt: AT,
    });
    expect(buildPromos([d], TODAY, AT).promos).toEqual([]);
  });
  it("canal desconocido: se publica como sucursal y con confianza baja (la app no lo muestra online)", () => {
    const d = baseDraft({
      sourceId: "test", sourceKind: "cadena", nativeId: "nochannel", stores: ["jumbo"], channels: null, weekdays: [3],
      benefit: { type: "porcentaje", pct: 15 }, issuers: [], validFrom: TODAY, validTo: "2026-11-30",
      shortText: "15% Sin tope", legalUrl: "https://x", structured: {}, capsKnown: true, caps: [], fetchedAt: AT,
    });
    d.flags.push(...validateDraft(d, TODAY));
    const p = buildPromos([d], TODAY, AT).promos[0];
    expect(p.channels).toEqual(["sucursal"]);
    expect(p.confidence).toBe("baja");
  });
});

describe("extracción con el modelo: validación literal", () => {
  const base = () =>
    baseDraft({
      sourceId: "test", sourceKind: "cadena", nativeId: "x", stores: ["carrefour"], channels: ["sucursal", "online"], weekdays: [3],
      benefit: { type: "porcentaje", pct: 20 }, issuers: ["patagonia"], validFrom: TODAY, validTo: "2026-11-30", datesFrom: "campo",
      shortText: "20% de descuento", legalText: "VÁLIDO LOS MIÉRCOLES. 20% DE AHORRO CON TOPE DE $15.000 POR MES Y POR CUENTA. EXCLUSIVO COMPRAS ONLINE.",
      legalUrl: "https://x", structured: {}, capsKnown: false, caps: [], fetchedAt: AT,
    });
  const x = (over: Partial<Extraction>): Extraction => ({
    caps: [], sin_tope: false, min_purchase: null, valid_from: null, valid_to: null, weekdays: [], channels: [],
    settlement: "no-dice", refund_within_days: null, excludes: [], with_store_offers: "no-dice", ...over,
  });

  it("acepta un tope citado y literal", () => {
    const d = base();
    applyExtraction(d, x({ caps: [{ amount: 15000, period: "mes", per: "cuenta", quote: "TOPE DE $15.000 POR MES Y POR CUENTA" }] }), TODAY);
    expect(d).toMatchObject({ capsKnown: true, caps: [{ amount: 15000, period: "mes", per: "cuenta" }] });
    expect(d.flags).toEqual([]);
  });
  it("rechaza un tope inventado", () => {
    const d = base();
    applyExtraction(d, x({ caps: [{ amount: 25000, period: "mes", per: "cuenta", quote: "TOPE DE $25.000 POR MES" }] }), TODAY);
    expect(d.capsKnown).toBe(false);
    expect(d.flags[0]).toMatch(/no está literal/);
  });
  it("rechaza una cita que no está en el legal", () => {
    const d = base();
    applyExtraction(d, x({ caps: [{ amount: 15000, period: "mes", per: "cuenta", quote: "con un máximo mensual de quince mil" }] }), TODAY);
    expect(d.capsKnown).toBe(false);
  });
  it("si el legal restringe el canal, gana lo más restrictivo", () => {
    const d = base();
    applyExtraction(d, x({ channels: ["online"] }), TODAY);
    expect(d.channels).toEqual(["online"]);
  });
  it("días que no coinciden bajan la confianza", () => {
    const d = base();
    applyExtraction(d, x({ weekdays: [5] }), TODAY);
    expect(d.flags.some((f) => f.startsWith("días:"))).toBe(true);
  });
});

describe("publicación que falla del lado seguro", () => {
  const now = AT;
  it("acepta una corrida normal", () => {
    expect(decideSource(undefined, { count: 30 }, { ok: true, count: 32 }, now)).toMatchObject({ accept: true, health: { consecutiveFailures: 0, lastOkAt: now } });
  });
  it("error o 0 promos: se mantiene lo último bueno y se cuentan las fallas", () => {
    const a = decideSource({ consecutiveFailures: 0, lastOkAt: "x" }, { count: 30 }, { ok: false, error: "500" }, now);
    expect(a).toMatchObject({ accept: false, health: { consecutiveFailures: 1, lastOkAt: "x" } });
    const b = decideSource(a.health, { count: 30 }, { ok: true, count: 0 }, now);
    expect(b).toMatchObject({ accept: false, reason: "0 promos", health: { consecutiveFailures: 2 } });
  });
  it("salto de más del 50 %: se retiene; si se repite en la corrida siguiente, se acepta", () => {
    const a = decideSource(undefined, { count: 40 }, { ok: true, count: 12 }, now);
    expect(a.accept).toBe(false);
    expect(a.health.pendingCount).toBe(12);
    expect(decideSource(a.health, { count: 40 }, { ok: true, count: 13 }, now).accept).toBe(true);
    expect(decideSource(a.health, { count: 40 }, { ok: true, count: 70 }, now).accept).toBe(false);
  });
  it("escribe atómico, archiva y rota", () => {
    const dir = mkdtempSync(join(tmpdir(), "promos-"));
    writeAtomic(join(dir, "promos", "v1.json"), "{}");
    expect(readFileSync(join(dir, "promos", "v1.json"), "utf8")).toBe("{}");
    for (let h = 0; h < 35; h++) archiveFeed(join(dir, "promos"), "{}", new Date(Date.parse(AT) + h * 3600_000).toISOString(), 30);
    const files = readdirSync(join(dir, "promos", "archive"));
    expect(files.length).toBe(30);
    expect(files.sort()[0]).toBe("2026-11-01T14.json"); // las 5 más viejas (09–13 h ART) se borraron
  });
  it("diff contra el feed anterior", () => {
    const { promos } = buildPromos(allDrafts(), TODAY, AT);
    const a = makeFeed({ generatedAt: AT, promos, issuers: [], sources: [] });
    const next = promos.slice(1).map((p) => (p.id === promos[2].id ? { ...p, title: "otro" } : p));
    const b = makeFeed({ generatedAt: AT, promos: next, issuers: [], sources: [] });
    const d = diffFeeds(a, b);
    expect(d.removed).toEqual([promos[0].id]);
    expect(d.changed).toEqual([promos[2].id]);
  });
});
