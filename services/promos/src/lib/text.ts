// Lectura de textos de promos (títulos, subtítulos y legales en castellano).
// Todo es determinístico: lo que no se reconoce queda sin dato, nunca se adivina.

import type { Cap, Channel, ExclusionTag, InstrumentKind, Network, ProgramId, Weekday } from "../../../../src/lib/promos/types";
import { isoDate } from "./time";

/** Sin tildes ("Ñandú" → "Nandu"). La app tiene el suyo en src/lib/text.ts: la imagen de la Pi solo copia los tipos. */
export const stripAccents = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");

export type WeekdayFlag = "sunday" | "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday";
const WEEKDAY_FLAGS: [WeekdayFlag, Weekday][] = [
  ["sunday", 0], ["monday", 1], ["tuesday", 2], ["wednesday", 3], ["thursday", 4], ["friday", 5], ["saturday", 6],
];

/** Los días marcados con `true` en flags { monday: true, … } (Carrefour, ChangoMás, Día). */
export function weekdaysFrom(flags: Partial<Record<WeekdayFlag, unknown>> | null | undefined): Weekday[] {
  return WEEKDAY_FLAGS.filter(([k]) => flags?.[k] === true).map(([, d]) => d);
}

/** Mayúsculas, sin tildes, sin HTML y con espacios simples. Para buscar, no para mostrar. */
export function norm(s: string | null | undefined): string {
  return stripAccents(stripHtml(s ?? ""))
    .toUpperCase()
    .replace(/[“”«»]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", deg: "°",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", ntilde: "ñ", uuml: "ü",
  Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", Ntilde: "Ñ", Uuml: "Ü",
  iexcl: "¡", iquest: "¿", ordm: "º", ordf: "ª", laquo: "«", raquo: "»", ldquo: "“", rdquo: "”", rsquo: "’", lsquo: "‘",
};

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n] ?? m);
}

export function stripHtml(s: string): string {
  return decodeEntities(s.replace(/<br\s*\/?>/gi, " ").replace(/<\/(p|div|li|h\d)>/gi, " ").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

// ------------------------------------------------------------------ números

/** "$20.000" → 20000; "$ 9.500" → 9500; "15.000,50" → 15000.5; "20000" → 20000. */
export function parseMoney(s: string): number | null {
  const t = s.replace(/[$\s]/g, "");
  if (!/\d/.test(t)) return null;
  let n: number;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) n = Number(t.replace(/\./g, "").replace(",", "."));
  else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) n = Number(t.replace(/,/g, ""));
  else if (/^\d+(,\d{1,2})?$/.test(t)) n = Number(t.replace(",", "."));
  else if (/^\d+(\.\d{1,2})?$/.test(t)) n = Number(t);
  else return null;
  return Number.isFinite(n) ? n : null;
}

/** Todos los números que aparecen en el texto, ya normalizados ("$20.000" → 20000, "25%" → 25). */
function numbersIn(text: string): Set<number> {
  const out = new Set<number>();
  for (const m of text.matchAll(/\d{1,3}(?:[.,]\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?/g)) {
    const n = parseMoney(m[0]);
    if (n != null) out.add(n);
    // "20.000" también puede ser 20 con decimales en otro formato: no. Pero "20,00" es 20.
  }
  // "QUINCE MIL" no cuenta: la regla es que el número aparezca escrito tal cual.
  return out;
}

/** La regla dura del pipeline: el número tiene que estar literal en la fuente. */
export function appearsLiterally(n: number, evidence: string): boolean {
  return numbersIn(evidence).has(n);
}

// ------------------------------------------------------------------ días

const DAY_WORDS: [RegExp, Weekday][] = [
  [/\bDOMINGOS?\b/, 0],
  [/\bLUNES\b/, 1],
  [/\bMARTES\b/, 2],
  [/\bMIERCOLES\b/, 3],
  [/\bJUEVES\b/, 4],
  [/\bVIERNES\b/, 5],
  [/\bSABADOS?\b/, 6],
];

/** Días nombrados en una frase corta ("Sabado y Domingo", "De Lunes a Viernes"). */
export function weekdaysFromPhrase(phrase: string): Weekday[] {
  const t = norm(phrase);
  if (/TODOS LOS DIAS|DE LUNES A DOMINGO/.test(t)) return [0, 1, 2, 3, 4, 5, 6];
  const range = t.match(/\bDE (DOMINGO|LUNES|MARTES|MIERCOLES|JUEVES|VIERNES|SABADO)S? A (DOMINGO|LUNES|MARTES|MIERCOLES|JUEVES|VIERNES|SABADO)S?\b/);
  if (range) {
    const idx = (w: string) => DAY_WORDS.findIndex(([re]) => re.test(w));
    const a = DAY_WORDS[idx(range[1])][1];
    const b = DAY_WORDS[idx(range[2])][1];
    const out: Weekday[] = [];
    for (let d = a; ; d = ((d + 1) % 7) as Weekday) {
      out.push(d);
      if (d === b) break;
    }
    return sortDays(out);
  }
  return sortDays(DAY_WORDS.filter(([re]) => re.test(t)).map(([, d]) => d));
}

/**
 * Días que un legal menciona como días de la promo ("LOS DIAS MARTES", "TODOS LOS JUEVES").
 * Solo mira frases con "LOS" delante, para no confundir "lunes a viernes de 9 a 18 h" de un call center.
 */
export function weekdaysInLegal(text: string): Weekday[] {
  const t = norm(text);
  const found = new Set<Weekday>();
  for (const m of t.matchAll(/\b(?:LOS|EL|TODOS LOS|LOS DIAS|EL DIA|DIAS)\s+((?:(?:DOMINGOS?|LUNES|MARTES|MIERCOLES|JUEVES|VIERNES|SABADOS?)(?:\s*,\s*|\s+Y\s+|\s+O\s+)?)+)/g)) {
    for (const d of weekdaysFromPhrase(m[1])) found.add(d);
  }
  return sortDays([...found]);
}

export function sortDays(days: Weekday[]): Weekday[] {
  return [...new Set(days)].sort((a, b) => a - b);
}

// ------------------------------------------------------------------ fechas

const MONTHS: Record<string, number> = {
  ENERO: 1, FEBRERO: 2, MARZO: 3, ABRIL: 4, MAYO: 5, JUNIO: 6, JULIO: 7, AGOSTO: 8,
  SEPTIEMBRE: 9, SETIEMBRE: 9, OCTUBRE: 10, NOVIEMBRE: 11, DICIEMBRE: 12,
};
const MONTH_RE = "(ENERO|FEBRERO|MARZO|ABRIL|MAYO|JUNIO|JULIO|AGOSTO|SEPTIEMBRE|SETIEMBRE|OCTUBRE|NOVIEMBRE|DICIEMBRE)";

const fullYear = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

export interface DateRange {
  from: string;
  to: string;
  /** El texto tal como estaba, para mostrar en los logs. */
  match: string;
}

/**
 * Primera vigencia que nombra el texto. Entiende:
 *  "DESDE EL 01/10/2026 HASTA EL 31/03/2027", "DEL 01/11 AL 30/11/2026", "DEL 1/11/26 AL 30/11/26",
 *  "DESDE EL 01 DE OCTUBRE HASTA EL 31 DE OCTUBRE DE 2026", "ENTRE EL 1 DE OCTUBRE Y EL 31 DE DICIEMBRE DE 2026",
 *  "LOS LUNES DE OCTUBRE DEL 2026", "DEL MES DE SEPTIEMBRE Y OCTUBRE DE 2026".
 */
export function findDateRange(text: string): DateRange | null {
  const t = norm(text).replace(/\s*\/\s*/g, "/");
  const candidates: { at: number; range: DateRange }[] = [];

  // dd/mm[/yy[yy]] ... dd/mm/yy[yy]
  for (const m of t.matchAll(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\s*(?:\d{1,2}[:.]\d{2}\s*)?(?:HS\.?\s*|HORAS\s*)?(?:,\s*)?(?:Y\s+|AL|HASTA(?: EL)?|A)\s+(?:EL\s+|LAS\s+\d{1,2}[:.]\d{2}\s*(?:HS\.?|HORAS)?\s+DEL?\s+(?:DIA\s+)?)?(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/g)) {
    const y2 = fullYear(m[6]);
    const y1 = m[3] ? fullYear(m[3]) : Number(m[2]) > Number(m[5]) ? y2 - 1 : y2;
    const from = isoDate(y1, Number(m[2]), Number(m[1]));
    const to = isoDate(y2, Number(m[5]), Number(m[4]));
    if (from && to && from <= to) candidates.push({ at: m.index ?? 0, range: { from, to, match: m[0] } });
  }

  // "01 DE OCTUBRE [DE 2026] HASTA EL 31 DE OCTUBRE DE 2026"
  const longRe = new RegExp(
    `\\b(\\d{1,2})\\s+DE\\s+${MONTH_RE}(?:\\s+(?:DE|DEL)\\s+(\\d{4}))?[^0-9]{0,40}?(?:HASTA|AL|Y|A)\\s+(?:EL\\s+|LAS\\s+\\d{1,2}[:.]\\d{2}\\s*(?:HS\\.?|HORAS)?\\s+DEL?\\s+(?:DIA\\s+)?)?(\\d{1,2})\\s+DE\\s+${MONTH_RE}\\s+(?:DE|DEL)\\s+(\\d{4})`,
    "g",
  );
  for (const m of t.matchAll(longRe)) {
    const y2 = Number(m[6]);
    const m1 = MONTHS[m[2]];
    const m2 = MONTHS[m[5]];
    const y1 = m[3] ? Number(m[3]) : m1 > m2 ? y2 - 1 : y2;
    const from = isoDate(y1, m1, Number(m[1]));
    const to = isoDate(y2, m2, Number(m[4]));
    if (from && to && from <= to) candidates.push({ at: m.index ?? 0, range: { from, to, match: m[0] } });
  }

  // "LOS LUNES DE OCTUBRE DEL 2026", "DEL MES DE SEPTIEMBRE Y OCTUBRE DE 2026", "DE OCTUBRE 2026"
  const monthsRe = new RegExp(`\\b(?:MES(?:ES)? DE |DE |DEL MES DE )${MONTH_RE}((?:\\s*(?:,|Y)\\s*${MONTH_RE})*)\\s+(?:DE |DEL )?(\\d{4})\\b`, "g");
  for (const m of t.matchAll(monthsRe)) {
    const y = Number(m[4]);
    const a = MONTHS[m[1]];
    const rest = m[2] ? [...m[2].matchAll(new RegExp(MONTH_RE, "g"))].map((x) => MONTHS[x[1]]) : [];
    const b = rest.length ? rest[rest.length - 1] : a;
    const from = isoDate(y, a, 1);
    const last = new Date(Date.UTC(y, b, 0)).getUTCDate();
    const to = isoDate(y, b, last);
    if (from && to && from <= to) candidates.push({ at: (m.index ?? 0) + 100_000, range: { from, to, match: m[0] } });
  }

  // Un solo día: "EL DIA LUNES 02/11/2026".
  for (const m of t.matchAll(/\bEL DIA (?:(?:DOMINGO|LUNES|MARTES|MIERCOLES|JUEVES|VIERNES|SABADO) )?(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/g)) {
    const d = isoDate(fullYear(m[3]), Number(m[2]), Number(m[1]));
    if (d) candidates.push({ at: (m.index ?? 0) + 200_000, range: { from: d, to: d, match: m[0] } });
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => a.at - b.at);
  return candidates[0].range;
}

// ------------------------------------------------------------------ canal

export interface ChannelSignal {
  channels: Channel[];
  /** "explicito": el texto lo dice ("exclusivo en sucursales"); "mencion": solo nombra un canal. */
  strength: "explicito" | "mencion";
  match: string;
}

const ONLY_STORE = [
  /EXCLUSIV[OA]S? (?:EN |PARA )?(?:LAS )?(?:COMPRAS |VENTAS )?(?:EN )?(?:SUCURSAL(?:ES)?|PRESENCIAL(?:ES)?|LOCALES|TIENDAS FISICAS)/,
  /EXCLUSIVO PRESENCIAL/,
  /SOLO (?:EN |PARA )?(?:SUCURSAL(?:ES)?|COMPRAS PRESENCIALES|PRESENCIAL)/,
  /NO (?:ES )?VALIDO PARA (?:LA )?(?:COMPRAS |VENTAS? )?(?:ONLINE|WEB|E-?COMMERCE|COTO DIGITAL)/,
  /NO VALIDOS? PARA (?:LA )?(?:COMPRAS |VENTAS? )?(?:ONLINE|WEB)/,
  /NO APLICA (?:PARA |EN )?(?:COMPRAS |VENTAS )?(?:ONLINE|WEB|E-?COMMERCE)/,
  /DESCUENTOS? NO VALIDOS? PARA COMPRAS ONLINE/,
  /^VALIDO PRESENCIAL|\bVALIDO PRESENCIAL\b/,
  /\bVALIDO PARA (?:LAS )?COMPRAS PRESENCIALES(?! Y| O)/,
  /PARA COMPRAS PRESENCIALES EN UN PAGO/,
  /EN LAS SUCURSALES DE SUPERMERCADOS DIA/,
];
const ONLY_ONLINE = [
  /EXCLUSIV[OA]S? (?:EN |PARA )?(?:LAS )?(?:COMPRAS |VENTAS )?(?:ONLINE|WEB|E-?COMMERCE|POR (?:LA )?WEB)/,
  /EXCLUSIVO (?:EN )?(?:LA )?(?:APP|PAGINA WEB|TIENDA ONLINE)/,
  /SOLO (?:EN |PARA )?(?:COMPRAS )?(?:ONLINE|WEB|LA WEB)/,
  /VALIDO (?:UNICAMENTE |SOLO |EXCLUSIVAMENTE )?PARA (?:LAS )?COMPRAS (?:ONLINE|REALIZADAS EN WWW)/,
  /SOLO ENTREGA INMEDIATA/,
  /NO VALIDO (?:PARA COMPRAS |EN )?(?:PRESENCIAL(?:ES)?|SUCURSAL(?:ES)?|TIENDAS FISICAS)/,
];
const BOTH = [
  /PRESENCIAL(?:ES)?,\s*(?:EN\s+)?(?:WWW\.)?[A-Z]+\.COM(?:\.AR)?/,
  /PRESENCIALES (?:Y|O) (?:EN )?(?:WWW\.)?[A-Z]+\.COM(?:\.AR)?/,
  /PRESENCIAL(?:ES)? (?:Y|O|E) (?:ONLINE|WEB|VIRTUAL(?:ES)?|EN (?:LA )?WEB|E-?COMMERCE)/,
  /(?:ONLINE|WEB|VIRTUAL(?:ES)?) (?:Y|O) PRESENCIAL/,
  /LOCALES (?:HABILITADOS )?Y (?:EN (?:EL )?)?(?:SITIOS? )?WEB/,
  /SUCURSALES (?:Y|O) (?:ONLINE|WEB|EN LA WEB)/,
  /TIENDAS (?:DIA )?(?:FISICAS )?Y (?:ONLINE|EN (?:LA )?WEB|DIA ONLINE)/,
  /EN EL LOCAL [^.]{0,80} Y EN EL SITIO WEB/,
  /EN LOS LOCALES [^.]{0,80} Y (?:EN )?(?:EL )?SITIO WEB/,
];
const MENTIONS_ONLINE = /\b(?:COMPRAS? ONLINE|VENTA ONLINE|WWW\.[A-Z]+\.COM|SITIO WEB|E-?COMMERCE|PROGRAMANDO (?:TU|LA) ENTREGA|TIENDA ONLINE)/;
const MENTIONS_STORE = /\b(?:SUCURSAL(?:ES)?|PRESENCIAL(?:ES)?|LINEA DE CAJAS?|LOCALES ADHERIDOS)\b/;

export function detectChannels(text: string): ChannelSignal | null {
  const t = norm(text);
  for (const re of BOTH) {
    const m = t.match(re);
    if (m) return { channels: ["sucursal", "online"], strength: "explicito", match: m[0] };
  }
  const store = ONLY_STORE.map((re) => t.match(re)).find(Boolean);
  const online = ONLY_ONLINE.map((re) => t.match(re)).find(Boolean);
  if (store && !online) return { channels: ["sucursal"], strength: "explicito", match: store[0] };
  if (online && !store) return { channels: ["online"], strength: "explicito", match: online[0] };
  if (store && online) return null; // se contradice: que decida la fuente estructurada
  const mo = t.match(MENTIONS_ONLINE);
  const ms = t.match(MENTIONS_STORE);
  if (mo && ms) return { channels: ["sucursal", "online"], strength: "mencion", match: `${ms[0]} … ${mo[0]}` };
  if (mo) return { channels: ["online"], strength: "mencion", match: mo[0] };
  if (ms) return { channels: ["sucursal"], strength: "mencion", match: ms[0] };
  return null;
}

// ------------------------------------------------------------------ topes y mínimos

export interface CapsReading {
  /** true cuando el texto dice "sin tope" o encontró al menos un tope. */
  known: boolean;
  caps: Cap[];
  /** Montos de tope que el texto nombra, para el log y la validación. */
  amounts: number[];
  /** El tope existe pero el texto no dice el período: se asumió "vigencia" (lo más conservador). */
  assumed: boolean;
  /** Hay más de un tope según segmento: se tomó el menor. */
  tiered: boolean;
}

const NO_CAP = /\bSIN (?:TOPE|LIMITE)(?: DE (?:REINTEGRO|DEVOLUCION|DESCUENTO|AHORRO))?\b|\bNO (?:TIENE|POSEE) TOPE\b/;
const CAP_LEAD = /(TOPE(?: MAXIMO)?(?: MENSUAL| SEMANAL| DIARIO)?(?: DE (?:REINTEGRO|DEVOLUCION|DESCUENTO|AHORRO|BONIFICACION))?(?: MENSUAL| SEMANAL| DIARIO)?(?: \([^)]{0,40}\))?|REINTEGRO MAXIMO|REEMBOLSO MAXIMO|DEVOLUCION MAXIMA|DESCUENTO MAXIMO|BONIFICACION MAXIMA|HASTA UN MAXIMO DE|CON UN MAXIMO DE)/;

function capPeriod(ctx: string): Cap["period"] | null {
  if (/POR (?:TRANSACCION|COMPRA|TICKET|OPERACION)|POR CADA COMPRA/.test(ctx)) return "compra";
  if (/POR DIA\b|DIARIO|POR JORNADA|POR (?:LUNES|MARTES|MIERCOLES|JUEVES|VIERNES|SABADO|DOMINGO)/.test(ctx)) return "dia";
  if (/POR SEMANA|SEMANAL/.test(ctx)) return "semana";
  if (/POR MES|MENSUAL|MES CALENDARIO/.test(ctx)) return "mes";
  if (/POR (?:TODA LA )?VIGENCIA|DURANTE (?:TODA )?LA (?:VIGENCIA|PROMOCION)|POR PROMOCION/.test(ctx)) return "vigencia";
  return null;
}

function capPer(ctx: string): Cap["per"] | null {
  if (/POR (?:CUIT|CUIL)/.test(ctx)) return "cuit";
  if (/POR CUENTA/.test(ctx)) return "cuenta";
  if (/POR TARJETA/.test(ctx)) return "tarjeta";
  if (/POR BANCO|POR ENTIDAD/.test(ctx)) return "banco";
  if (/POR (?:PERSONA|USUARIO|CLIENTE|DNI|TITULAR|SOCIO|BENEFICIARIO)/.test(ctx)) return "persona";
  return null;
}

/**
 * Topes que nombra un texto. Si el período o a quién aplica no está escrito,
 * asume lo más conservador para el ahorro ("vigencia", "persona") y lo marca.
 */
export function readCaps(text: string): CapsReading {
  const t = norm(text);
  const found: { amount: number; period: Cap["period"] | null; per: Cap["per"] | null }[] = [];
  // La cola (período, a quién) llega hasta 90 caracteres o hasta el próximo tope.
  const re = new RegExp(`${CAP_LEAD.source}[^$0-9]{0,30}\\$?\\s?(\\d{1,3}(?:\\.\\d{3})+|\\d{4,7})((?:(?!TOPE|\\$)[^;]){0,90})`, "g");
  for (const m of t.matchAll(re)) {
    const amount = parseMoney(m[2]);
    if (amount == null || amount < 100) continue;
    const ctx = `${m[1]} ${m[3]}`;
    // Las frases del tipo "hasta alcanzar la suma de $1.660.608.000 en concepto de reintegros" son el presupuesto total, no un tope por persona.
    if (amount >= 10_000_000) continue;
    found.push({ amount, period: capPeriod(ctx), per: capPer(ctx) });
  }
  const sinTope = NO_CAP.test(t);
  if (!found.length) return { known: sinTope, caps: [], amounts: [], assumed: false, tiered: false };

  // Varios montos: suelen ser segmentos ("cartera general $15.000, segmento único $25.000"). Nos quedamos
  // con el menor por período, que es el que vale para cualquiera.
  const byPeriod = new Map<string, (typeof found)[number]>();
  for (const f of found) {
    const key = f.period ?? "?";
    const prev = byPeriod.get(key);
    if (!prev || f.amount < prev.amount) byPeriod.set(key, { ...f, per: f.per ?? prev?.per ?? null });
  }
  const distinctAmounts = [...new Set(found.map((f) => f.amount))];
  let assumed = false;
  const caps: Cap[] = [];
  for (const f of byPeriod.values()) {
    if (f.period == null && byPeriod.size > 1) continue; // ya hay uno con período
    // Sin "por persona/cuenta" se asume persona (lo más conservador) sin marcarlo: es la lectura natural.
    if (f.period == null) assumed = true;
    caps.push({ amount: f.amount, period: f.period ?? "vigencia", per: f.per ?? "persona" });
  }
  return {
    known: true,
    caps: caps.sort((a, b) => a.amount - b.amount),
    amounts: distinctAmounts,
    assumed,
    tiered: distinctAmounts.length > byPeriod.size,
  };
}

/** "MINIMO DE COMPRA $35.000", "EN COMPRAS A PARTIR DE $50.000", "COMPRA MINIMA DE $20.000", "COMPRAS MAYORES O IGUALES A $35.000". */
export function readMinPurchase(text: string): number | undefined {
  const t = norm(text);
  const m =
    t.match(/MINIMO DE COMPRA(?: DE)?:?\s*\$?\s?(\d{1,3}(?:\.\d{3})+|\d{4,7})/) ??
    t.match(/COMPRA MINIMA(?: DE)?:?\s*\$?\s?(\d{1,3}(?:\.\d{3})+|\d{4,7})/) ??
    t.match(/MONTO MINIMO(?: DE COMPRA)?(?: DE)?:?\s*\$?\s?(\d{1,3}(?:\.\d{3})+|\d{4,7})/) ??
    t.match(/MINMO DE COMPRA\s*\$?\s?(\d{1,3}(?:\.\d{3})+|\d{4,7})/) ??
    t.match(/COMPRAS? (?:A PARTIR DE|DESDE|(?:SUPERIORES?|MAYORES?)(?: O IGUAL(?:ES)?)? A|IGUAL(?:ES)? O (?:SUPERIORES?|MAYORES?) A) \$\s?(\d{1,3}(?:\.\d{3})+|\d{4,7})/);
  if (!m) return undefined;
  const n = parseMoney(m[1]);
  return n != null && n >= 100 ? n : undefined;
}

// ------------------------------------------------------------------ condiciones

export function readExclusions(text: string): ExclusionTag[] {
  const t = norm(text);
  const out = new Set<ExclusionTag>();
  const excl = t.match(/(?:EXCLU(?:YE|IDOS?|SIONES)|NO INCLUYE|QUEDAN EXCLUIDOS?|SE EXCLUYEN?|NO VALIDO PARA|NO APLICA (?:A|EN|PARA))[^]{0,400}/g)?.join(" ") ?? "";
  if (/CARNICERIA|CARNES?\b|CARNE DE|POLLOS?\b/.test(excl)) out.add("carniceria");
  if (/BEBIDAS ALCOHOLICAS|ALCOHOL/.test(excl)) out.add("bebidas-alcoholicas");
  if (/ELECTRO/.test(excl)) out.add("electro");
  if (/PERFUMERIA/.test(excl)) out.add("perfumeria");
  if (/LIMPIEZA/.test(excl)) out.add("limpieza");
  if (/APLICAN EXCLUSIONES|BODEGAS|EXCLUSIONES:|PRODUCTOS EXCLUIDOS|SALVO EXCLUSIONES|EXCEPTO EXCLUSIONES/.test(t) || (excl && !out.size)) out.add("otras");
  return [...out];
}

export function readStacking(text: string): boolean | "no-dice" {
  const t = norm(text);
  if (/\bNO (?:ES )?ACUMULABLES?\b|\bNO ACUMULA\b|\bNO SE ACUMULA/.test(t)) return false;
  if (/\bACUMULABLES?\b|\bSE ACUMULA\b|\bACUMULA CON\b/.test(t)) return true;
  return "no-dice";
}

export function readSettlement(text: string): "en-el-acto" | "reintegro" | null {
  const t = norm(text);
  if (/EN EL ACTO|LINEA DE CAJAS?|EN CAJA|DESCUENTO APLICADO EN EL ACTO|AL MOMENTO DE (?:LA )?COMPRA/.test(t)) return "en-el-acto";
  if (/REINTEGRO|DEVOLUCION|REEMBOLSO|SE ACREDITAR|SE VERA(?:N)? REFLEJAD|RESUMEN/.test(t)) return "reintegro";
  return null;
}

export function readRefundDays(text: string): number | undefined {
  const t = norm(text);
  const m = t.match(/DENTRO DE LOS (\d{1,3}) DIAS(?! HABILES)/) ?? t.match(/(?:EN|DENTRO DE) (?:LOS )?(\d{1,3}) DIAS (?:CORRIDOS|POSTERIORES|DE REALIZADA)/);
  return m ? Number(m[1]) : undefined;
}

// ------------------------------------------------------------------ requisitos

export function readKinds(text: string): InstrumentKind[] {
  const t = norm(text);
  const out = new Set<InstrumentKind>();
  if (/CREDITO/.test(t)) out.add("credito");
  if (/DEBITO/.test(t)) out.add("debito");
  if (/PREPAGA/.test(t)) out.add("prepaga");
  if (/DINERO (?:DISPONIBLE )?EN CUENTA|SALDO EN CUENTA/.test(t)) out.add("dinero-en-cuenta");
  return [...out];
}

export function readNetworks(text: string): Network[] {
  const t = norm(text);
  const out = new Set<Network>();
  if (/\bVISA\b/.test(t)) out.add("visa");
  if (/\bMASTER(?:CARD)?\b/.test(t)) out.add("mastercard");
  if (/\bAMEX\b|AMERICAN EXPRESS/.test(t)) out.add("amex");
  if (/\bCABAL\b/.test(t)) out.add("cabal");
  return [...out];
}

export function readHow(text: string): "qr" | "nfc" | undefined {
  const t = norm(text);
  if (/\bNFC\b|SIN CONTACTO|CONTACTLESS/.test(t) && !/NO (?:VALIDO|APLICA)[^.]{0,60}NFC|PAGOS EFECTUADOS CON TECNOLOGIA "?NFC/.test(t)) return "nfc";
  if (/\bQR\b/.test(t)) return "qr";
  return undefined;
}

export function readPrograms(text: string): ProgramId[] {
  const t = norm(text);
  const out = new Set<ProgramId>();
  // Solo si la promo es para jubilados, no si les da un extra ("y si sos jubilado, tope de $5.000").
  if (/EXCLUSIV[OA]S? (?:PARA )?JUBILAD|PARA (?:TODOS LOS )?JUBILAD|DESCUENTO PARA JUBILAD|JUBILADOS? Y PENSIONADOS|^[^.]{0,60}SI SOS JUBILAD|MAYORES DE 60|BNA JUBILADOS|MARTES JUBILADOS|BENEFICIO EXCLUSIVO PARA JUBILADOS|^JUBILADOS?\b/.test(t) && !/\bY SI SOS JUBILAD/.test(t)) out.add("jubilado");
  if (/MAS ?CLUB|SOCIOS DE MASCLUB/.test(t)) out.add("mas-club");
  if (/MI CARREFOUR/.test(t)) out.add("mi-carrefour");
  if (/COMUNIDAD COTO|MIEMBRO DE NUESTRA COMUNIDAD/.test(t)) out.add("comunidad-coto");
  return [...out];
}

/** Programas que la app no modela: estas promos se cuentan como salteadas, no se publican. */
export function unsupportedProgram(text: string): string | null {
  const t = norm(text);
  if (/EMPLEAD[OA]S?\/?[OA]? PUBLIC/.test(t)) return "empleados-publicos";
  if (/CIUDADANIA PORTENA/.test(t)) return "ciudadania-portena";
  if (/\bANSES\b/.test(t) && !/JUBILAD/.test(t)) return "anses";
  if (/\bCLUB (?:LA NACION|LA VOZ|LA GACETA|LA CAPITAL|RIO NEGRO)\b|\bANDES PASS\b/.test(t)) return "club-de-diario";
  if (/PRIMERA COMPRA/.test(t)) return "primera-compra";
  return null;
}

const TIERS: [RegExp, string][] = [
  [/PLAN SUELDO|CUENTA SUELDO|COBREN SUS HABERES|ACREDITEN (?:SUS )?HABERES|SEGMENTO SUELDO/, "Plan Sueldo"],
  [/PLAN EPICO/, "Plan Épico"],
  [/PLAN TURBO/, "Plan Turbo"],
  [/PLAN INICIAL/, "Plan Inicial"],
  [/IDENTITE/, "Identité"],
  [/EMINENT/, "Éminent"],
  [/SEGMENTO UNICO|SGTO UNICO/, "Único"],
  [/\bSINGULAR\b/, "Singular"],
  [/\bPLATINUM\b/, "Platinum"],
  [/\bBLACK\b/, "Black"],
];

export function readTiers(text: string): string[] {
  const t = norm(text);
  return TIERS.filter(([re]) => re.test(t)).map(([, name]) => name);
}

/** "30% DE DESCUENTO" → 30; "20 % de reintegro" → 20; "24.99" no. */
export function readPct(text: string): number | undefined {
  const m = norm(text).match(/(\d{1,2})(?:[.,]0+)?\s?%/);
  return m ? Number(m[1]) : undefined;
}

/** "18 CUOTAS SIN INTERES" → 18; "3-6-9-12 cuotas" → 12 (la mayor, "hasta"). */
export function readInstallments(text: string): number | undefined {
  const t = norm(text);
  const m = t.match(/((?:\d{1,2}\s*[-,y]\s*)*\d{1,2})\s*CUOTAS SIN INTERES/) ?? t.match(/HASTA (\d{1,2}) CUOTAS/);
  if (!m) return undefined;
  const nums = m[1].split(/\s*[-,y]\s*|\s+Y\s+/).map(Number).filter((n) => n > 0 && n <= 36);
  return nums.length ? Math.max(...nums) : undefined;
}

/** Cuotas que solo valen para productos seleccionados (electro, colchones): no son de la compra del súper. */
export function installmentsOnlyForSelected(text: string): boolean {
  const t = norm(text);
  return /PRODUCTOS (?:SELECCIONADOS|PARTICIPANTES)|APLICA EN ELECTRO|EN ELECTRO(?:DOMESTICO)?S(?! NO)|ELECTROS? SELECCIONADOS|ELECTRODOMESTICOS SELECCIONADOS|EN ELECTROS\b/.test(t) && !/EN TODA LA COMPRA/.test(t);
}
