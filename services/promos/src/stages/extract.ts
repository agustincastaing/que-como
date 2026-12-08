// Extracción de legales con Claude (salida estructurada), solo cuando cambia el
// hash del texto: el resultado se guarda en disco y las corridas siguientes no
// pagan nada. Sin clave (el archivo todavía no existe), el pipeline sigue con lo
// estructurado y las regex, y lo dice en status.json.
//
// Todo lo que devuelve el modelo pasa por la validación literal antes de usarse:
// cada monto tiene que aparecer escrito en el legal, y cada tope trae la frase
// de donde salió.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Cap, Channel, ExclusionTag, Weekday } from "../../../../src/lib/promos/types";
import type { Draft } from "../lib/draft";
import { appearsLiterally, norm } from "../lib/text";
import { addMonths, isIsoDate } from "../lib/time";

const MODEL = "claude-haiku-5-5";
/** Subirlo invalida la caché (cambió el prompt o el schema). */
const PROMPT_VERSION = 1;
const MAX_CALLS_PER_RUN = 400;
const CONCURRENCY = 4;

export interface Extraction {
  caps: { amount: number; period: Cap["period"] | "no-dice"; per: Cap["per"] | "no-dice"; quote: string }[];
  sin_tope: boolean;
  min_purchase: { amount: number; quote: string } | null;
  valid_from: string | null;
  valid_to: string | null;
  weekdays: Weekday[];
  channels: Channel[];
  settlement: "en-el-acto" | "reintegro" | "no-dice";
  refund_within_days: number | null;
  excludes: ExclusionTag[];
  with_store_offers: "si" | "no" | "no-dice";
}

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["caps", "sin_tope", "min_purchase", "valid_from", "valid_to", "weekdays", "channels", "settlement", "refund_within_days", "excludes", "with_store_offers"],
  properties: {
    caps: {
      type: "array",
      description: "Topes de reintegro o descuento para una persona común (cartera general). Vacío si el texto no nombra ninguno.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["amount", "period", "per", "quote"],
        properties: {
          amount: { type: "number", description: "En pesos, tal como está escrito." },
          period: { type: "string", enum: ["compra", "dia", "semana", "mes", "vigencia", "no-dice"] },
          per: { type: "string", enum: ["persona", "cuenta", "tarjeta", "banco", "cuit", "no-dice"] },
          quote: { type: "string", description: "La frase exacta del texto donde está el tope, copiada sin cambios." },
        },
      },
    },
    sin_tope: { type: "boolean", description: "true solo si el texto dice explícitamente que no hay tope." },
    min_purchase: {
      anyOf: [
        { type: "null" },
        { type: "object", additionalProperties: false, required: ["amount", "quote"], properties: { amount: { type: "number" }, quote: { type: "string" } } },
      ],
    },
    valid_from: { anyOf: [{ type: "null" }, { type: "string", format: "date" }] },
    valid_to: { anyOf: [{ type: "null" }, { type: "string", format: "date" }] },
    weekdays: { type: "array", description: "Días de la semana en que vale (0 = domingo). Vacío si vale todos los días o no lo dice.", items: { type: "integer", enum: [0, 1, 2, 3, 4, 5, 6] } },
    channels: { type: "array", description: "Dónde vale según el texto: sucursal (presencial), online (web o app de la cadena). Vacío si no lo dice.", items: { type: "string", enum: ["sucursal", "online"] } },
    settlement: { type: "string", enum: ["en-el-acto", "reintegro", "no-dice"] },
    refund_within_days: { anyOf: [{ type: "null" }, { type: "integer" }] },
    excludes: { type: "array", items: { type: "string", enum: ["carniceria", "bebidas-alcoholicas", "electro", "perfumeria", "limpieza", "otras"] } },
    with_store_offers: { type: "string", enum: ["si", "no", "no-dice"], description: "Si se acumula con ofertas de la cadena (2x1, segunda unidad, folletos)." },
  },
} as const;

const SYSTEM = `Leés legales de promociones bancarias de supermercados argentinos y devolvés solo los datos pedidos, en el schema.
Reglas:
- No inventes. Si el texto no lo dice, usá null, [] o "no-dice".
- Cada monto (tope, mínimo) tiene que estar escrito con números en el texto; copiá en "quote" la frase exacta.
- Si hay topes distintos por segmento (cartera general, sueldo, premium), devolvé el de la cartera general o el menor.
- No confundas el presupuesto total de la campaña ("hasta agotar $1.000.000.000 en reintegros") con un tope por persona.
- Fechas en formato YYYY-MM-DD.`;

export interface ExtractStats {
  enabled: boolean;
  model: string;
  cached: number;
  called: number;
  failed: number;
  skippedOverLimit: number;
  inputTokens: number;
  outputTokens: number;
  /** Costo estimado de esta corrida, en dólares (Haiku 5.5: US$0,10 / US$0,50 por millón). */
  costUsd: number;
}

export function textHash(d: Pick<Draft, "shortText" | "legalText">): string {
  return createHash("sha256").update(`${d.shortText}\n---\n${d.legalText ?? ""}`).digest("hex").slice(0, 32);
}

function cacheKey(d: Draft): string {
  return createHash("sha256").update(`${MODEL}|${PROMPT_VERSION}|${textHash(d)}`).digest("hex").slice(0, 40);
}

export function readApiKey(file: string | undefined): string | undefined {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY.trim();
  if (file && existsSync(file)) {
    const k = readFileSync(file, "utf8").trim();
    return k || undefined;
  }
  return undefined;
}

/**
 * Corre la extracción para los borradores con legal vigente. Devuelve el mapa
 * draft → extracción (de caché o del modelo).
 */
export async function extractAll(drafts: Draft[], opts: { cacheDir: string; apiKey?: string; log: (s: string) => void }): Promise<{ results: Map<Draft, Extraction>; stats: ExtractStats }> {
  const stats: ExtractStats = { enabled: !!opts.apiKey, model: MODEL, cached: 0, called: 0, failed: 0, skippedOverLimit: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
  const results = new Map<Draft, Extraction>();
  mkdirSync(opts.cacheDir, { recursive: true });
  const todo: Draft[] = [];
  for (const d of drafts) {
    if (!d.legalText || d.legalStale || d.sourceKind === "banco") continue;
    const file = join(opts.cacheDir, `${cacheKey(d)}.json`);
    if (existsSync(file)) {
      try {
        results.set(d, JSON.parse(readFileSync(file, "utf8")) as Extraction);
        stats.cached++;
        continue;
      } catch {
        /* caché rota: se vuelve a pedir */
      }
    }
    todo.push(d);
  }
  if (!opts.apiKey || !todo.length) return { results, stats };

  // Import dinámico: sin clave el pipeline no necesita el SDK.
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const client = new Anthropic({ apiKey: opts.apiKey, maxRetries: 2, timeout: 60_000 });
  // Textos idénticos en varias promos (MODO en tres cadenas con el mismo legal): un solo pedido.
  const byKey = new Map<string, Draft[]>();
  for (const d of todo) {
    const k = cacheKey(d);
    byKey.set(k, [...(byKey.get(k) ?? []), d]);
  }
  const keys = [...byKey.keys()];
  if (keys.length > MAX_CALLS_PER_RUN) {
    stats.skippedOverLimit = keys.length - MAX_CALLS_PER_RUN;
    keys.length = MAX_CALLS_PER_RUN;
  }
  let next = 0;
  async function worker() {
    while (next < keys.length) {
      const key = keys[next++];
      const group = byKey.get(key)!;
      const d = group[0];
      try {
        const res = await client.messages.create({
          model: MODEL,
          max_tokens: 4000,
          output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA as unknown as Record<string, unknown> } },
          system: SYSTEM,
          messages: [
            {
              role: "user",
              content: `Cadena: ${d.stores.join(", ")}. Fuente: ${d.sourceId}.\n\nResumen de la fuente:\n${d.shortText}\n\nLegal:\n${d.legalText}`,
            },
          ],
        });
        stats.called++;
        stats.inputTokens += res.usage.input_tokens;
        stats.outputTokens += res.usage.output_tokens;
        if (res.stop_reason !== "end_turn") throw new Error(`stop_reason ${res.stop_reason}`);
        const text = res.content.find((b) => b.type === "text");
        if (!text || text.type !== "text") throw new Error("sin bloque de texto");
        const parsed = JSON.parse(text.text) as Extraction;
        writeFileSync(join(opts.cacheDir, `${key}.json`), JSON.stringify(parsed, null, 1));
        for (const g of group) results.set(g, parsed);
      } catch (e) {
        stats.failed++;
        opts.log(`extract: ${d.sourceId}/${d.nativeId} falló: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  stats.costUsd = Math.round(((stats.inputTokens * 0.1 + stats.outputTokens * 0.5) / 1e6) * 10_000) / 10_000;
  return { results, stats };
}

/**
 * Aplica una extracción a un borrador, con la validación literal. Lo que no pasa
 * se descarta y queda anotado en `flags` (baja la confianza), nunca se publica.
 */
export function applyExtraction(d: Draft, x: Extraction, today: string): void {
  const evidence = `${d.shortText} ${d.legalText ?? ""}`;
  const nEvidence = norm(evidence);
  const quoted = (q: string) => q.trim().length >= 6 && nEvidence.includes(norm(q).slice(0, 60));

  const caps: Cap[] = [];
  let assumed = false;
  for (const c of x.caps ?? []) {
    if (!(c.amount > 0) || !appearsLiterally(c.amount, evidence)) {
      d.flags.push(`modelo: tope ${c.amount} no está literal en el legal`);
      continue;
    }
    if (!quoted(c.quote)) {
      d.flags.push(`modelo: la cita del tope ${c.amount} no está en el legal`);
      continue;
    }
    if (c.period === "no-dice" || c.per === "no-dice") assumed = true;
    caps.push({ amount: c.amount, period: c.period === "no-dice" ? "vigencia" : c.period, per: c.per === "no-dice" ? "persona" : c.per });
  }
  if (caps.length) {
    const before = (d.caps ?? []).map((c) => c.amount).sort().join(",");
    const after = caps.map((c) => c.amount).sort().join(",");
    if (d.capsKnown && before && before !== after) {
      // Regex y modelo leen distinto: nos quedamos con el menor tope (el que menos promete) y lo marcamos.
      d.notes.push(`tope: el texto corto dice ${before}, el legal ${after}`);
      const min = Math.min(...[...(d.caps ?? []), ...caps].map((c) => c.amount));
      const keep = [...caps, ...(d.caps ?? [])].find((c) => c.amount === min)!;
      d.caps = [keep];
      d.capsAssumed = true;
    } else if (!d.capsKnown || d.capsAssumed) {
      d.caps = caps;
      d.capsKnown = true;
      d.capsAssumed = assumed;
    }
  } else if (x.sin_tope && !d.capsKnown) {
    d.caps = [];
    d.capsKnown = true;
  }

  if (x.min_purchase && d.minPurchase == null) {
    if (appearsLiterally(x.min_purchase.amount, evidence) && quoted(x.min_purchase.quote)) d.minPurchase = x.min_purchase.amount;
    else d.flags.push(`modelo: mínimo ${x.min_purchase.amount} no está literal en el legal`);
  }

  if (d.datesFrom === "supuesto" && x.valid_from && x.valid_to) {
    const sane = isIsoDate(x.valid_from) && isIsoDate(x.valid_to) && x.valid_from <= x.valid_to && x.valid_to >= today && x.valid_to <= addMonths(today, 6);
    if (sane) {
      d.validFrom = x.valid_from;
      d.validTo = x.valid_to;
      d.datesFrom = "legal";
    }
  }

  if (x.weekdays?.length && d.weekdays.length && !x.weekdays.some((w) => d.weekdays.includes(w))) {
    d.flags.push(`días: la fuente dice ${d.weekdays.join(",")} y el legal ${x.weekdays.join(",")}`);
  }
  if (x.channels?.length) {
    if (!d.channels) {
      d.channels = [...x.channels].sort((a, b) => (a === "sucursal" ? -1 : b === "sucursal" ? 1 : 0)) as Channel[];
      d.channelEvidence = "legal (modelo)";
    } else if (x.channels.length === 1 && d.channels.length === 2) {
      // El legal restringe a un canal que la fuente presenta como "ambos": gana el más restrictivo.
      d.notes.push(`canal: la fuente dice ${d.channels.join("+")}, el legal ${x.channels[0]}`);
      d.channels = [...x.channels];
      d.channelEvidence = `legal (modelo) restringe a ${x.channels[0]}`;
    }
  }
  if (x.settlement && x.settlement !== "no-dice") d.settlement = x.settlement;
  if (x.refund_within_days && x.refund_within_days > 0 && x.refund_within_days <= 120 && appearsLiterally(x.refund_within_days, evidence)) d.refundWithinDays ??= x.refund_within_days;
  if (x.excludes?.length) d.excludes = [...new Set([...(d.excludes ?? []).filter((e) => e !== "otras"), ...x.excludes])];
  if (x.with_store_offers === "si") d.withStoreOffers = true;
  else if (x.with_store_offers === "no") d.withStoreOffers = false;
}
