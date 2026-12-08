// Reading the promo feed safely, and the rules that decide what the app may say
// with it. Pure: no storage, no network.
//
// The feed comes from outside the app (the pipeline on the Pi), so every promo
// is checked on its own: one that doesn't fit the contract is dropped, the rest
// stay. Then the hard rules (docs/PROMOS.md §2):
//   1. an expired promo is never shown;
//   2. a feed older than 72 h gives no savings figures ("a confirmar al pagar");
//   3. low confidence only in the detail, never in totals or notifications;
//   4. only promos that apply to the online purchase (the owner's decision: we
//      never send anyone to a branch).

import { isStoreId } from "../stores";
import type { StoreId } from "../types";
import { isDateString, isIsoDay, isRecord, listOf, oneOf } from "../guards";
import { type Cap, type Channel, type ExclusionTag, type InstrumentKind, type Issuer, type Network, type ProgramId, type Promo, type PromoFeed, type PromoSource, type Requirement, STALE_AFTER_MS, type WalletId } from "./types";

export const CHANNELS: Channel[] = ["sucursal", "online"];
export const NETWORKS: Network[] = ["visa", "mastercard", "amex", "cabal", "naranja"];
export const KINDS: InstrumentKind[] = ["credito", "debito", "prepaga", "dinero-en-cuenta"];
export const WALLETS: WalletId[] = ["modo", "mercadopago", "cuentadni", "naranjax", "uala", "personalpay", "bnamas"];
export const PROGRAMS: ProgramId[] = ["jubilado", "mas-club", "mi-carrefour", "comunidad-coto"];
const EXCLUSIONS: ExclusionTag[] = ["carniceria", "bebidas-alcoholicas", "electro", "perfumeria", "limpieza", "otras"];
const CAP_PERIODS: Cap["period"][] = ["compra", "dia", "semana", "mes", "vigencia"];
const CAP_PER: Cap["per"][] = ["persona", "cuenta", "tarjeta", "banco", "cuit"];
const FORMATS = ["hiper", "market", "express", "maxi"] as const;
const SOURCE_KINDS: PromoSource["kind"][] = ["cadena", "banco", "billetera", "prensa"];
const CONFIDENCE: Promo["confidence"][] = ["alta", "media", "baja"];
const ISSUER_KINDS: Issuer["kind"][] = ["banco", "billetera", "tarjeta-de-tienda"];

/**
 * Sites a promo may link to ("Ver legales", its sources): the chains, MODO and the issuers the pipeline
 * knows (services/promos/src/lib/issuers.ts). A host matches itself or any subdomain. A promo pointing
 * anywhere else is dropped: the app vouches for that link next to a bank's name.
 */
export const LEGAL_DOMAINS: readonly string[] = [
  // Chains
  "coto.com.ar", "carrefour.com.ar", "supermercadosdia.com.ar", "jumbo.com.ar", "disco.com.ar", "vea.com.ar", "masonline.com.ar", "cencosud.com.ar", "cencopay.ar",
  // Wallets
  "modo.com.ar", "mercadopago.com.ar", "naranjax.com", "uala.com.ar", "personalpay.com.ar", "prexcard.com.ar", "yoy.com.ar",
  // Banks
  "bna.com.ar", "galicia.ar", "galicia.com.ar", "santander.com.ar", "bancoprovincia.com.ar", "bbva.com.ar", "macro.com.ar", "bancociudad.com.ar", "icbc.com.ar",
  "bancocredicoop.coop", "supervielle.com.ar", "bancopatagonia.com.ar", "hipotecario.com.ar", "comafi.com.ar", "bancocolumbia.com.ar", "bancor.com.ar",
  "bancosantafe.com.ar", "bancoentrerios.com.ar", "bancosanjuan.com", "bancosantacruz.com", "bancodecorrientes.com.ar", "bancodelsol.com", "brubank.com",
];

/** https, no credentials or port, on one of LEGAL_DOMAINS. */
export function isTrustedLink(x: unknown): x is string {
  if (typeof x !== "string" || x.length > MAX_URL || !/^https:\/\/[^\s]+$/i.test(x)) return false;
  try {
    const u = new URL(x);
    if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
    const host = u.hostname.toLowerCase();
    return LEGAL_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

// Size limits: the feed is stored and parsed at every launch, and its text reaches notifications.
/** Promos and issuers kept from one feed (today's has about a hundred and forty). */
export const MAX_PROMOS = 2000;
export const MAX_ISSUERS = 200;
const MAX_URL = 500;
const MAX_TITLE = 120;
const MAX_CONDITION = 300;
const MAX_SHORT_TEXT = 60;

/** Printable text, control characters out, cut at `max` (with an ellipsis). */
function clean(x: string, max: number): string {
  const t = x.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** `popularity` is a rank (1 = most used). An issuer without one goes after every ranked one. */
export const UNRANKED = 9999;

/** "Los más usados" first: by rank, then by name. */
export function byPopularity(a: Pick<Issuer, "popularity" | "name">, b: Pick<Issuer, "popularity" | "name">): number {
  return a.popularity - b.popularity || a.name.localeCompare(b.name, "es");
}

const isStr = (x: unknown): x is string => typeof x === "string" && x.length > 0;
const isAmount = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;
/** An optional list: absent stays absent; present keeps only known values (and an all-unknown list means "can't match"). */
const optList = <T>(raw: unknown, ok: (x: unknown) => x is T): T[] | undefined => (raw === undefined ? undefined : listOf(raw, ok));
const isId = (x: unknown): x is string => typeof x === "string" && /^[a-z0-9][a-z0-9-]{0,40}$/.test(x);

function sanitizeRequirement(raw: unknown): Requirement | null {
  if (!isRecord(raw)) return null;
  const r: Requirement = {};
  const issuers = optList(raw.issuers, isId);
  if (issuers) r.issuers = issuers;
  const kinds = optList(raw.kinds, oneOf(KINDS));
  if (kinds) r.kinds = kinds;
  const networks = optList(raw.networks, oneOf(NETWORKS));
  if (networks) r.networks = networks;
  const tiers = optList(raw.tiers, isStr);
  if (tiers) r.tiers = tiers;
  if (raw.via !== undefined) {
    if (!oneOf(WALLETS)(raw.via)) return null;
    r.via = raw.via;
  }
  if (raw.how !== undefined && oneOf(["qr", "nfc", "tarjeta", "cualquiera"] as const)(raw.how)) r.how = raw.how;
  const programs = optList(raw.programs, oneOf(PROGRAMS));
  if (programs) r.programs = programs;
  // A present-but-emptied filter (only unknown values) can't be met: drop the whole requirement.
  if ((raw.kinds !== undefined && !r.kinds?.length) || (raw.networks !== undefined && !r.networks?.length) || (raw.programs !== undefined && !r.programs?.length)) return null;
  return r;
}

function sanitizeCap(raw: unknown): Cap | null {
  if (!isRecord(raw) || !isAmount(raw.amount) || raw.amount <= 0) return null;
  if (!oneOf(CAP_PERIODS)(raw.period) || !oneOf(CAP_PER)(raw.per)) return null;
  return { amount: raw.amount, period: raw.period, per: raw.per };
}

function sanitizeBenefit(raw: unknown): Promo["benefit"] | null {
  if (!isRecord(raw)) return null;
  if (raw.type === "porcentaje" && typeof raw.pct === "number" && raw.pct > 0 && raw.pct <= 100) return { type: "porcentaje", pct: raw.pct };
  if (raw.type === "monto-fijo" && isAmount(raw.amount) && raw.amount > 0) return { type: "monto-fijo", amount: raw.amount };
  if (raw.type === "cuotas" && typeof raw.count === "number" && Number.isInteger(raw.count) && raw.count > 1) return { type: "cuotas", count: raw.count };
  return null;
}

function sanitizeSource(raw: unknown): PromoSource | null {
  if (!isRecord(raw) || !oneOf(SOURCE_KINDS)(raw.kind) || !isStr(raw.id) || !isTrustedLink(raw.url)) return null;
  return { kind: raw.kind, id: raw.id, url: raw.url, fetchedAt: isDateString(raw.fetchedAt) ? raw.fetchedAt : "", textHash: typeof raw.textHash === "string" ? raw.textHash : "" };
}

/** One promo, checked field by field; null when it can't be trusted. Exported for tests. */
export function sanitizePromo(raw: unknown): Promo | null {
  if (!isRecord(raw) || !isStr(raw.id) || raw.id.length > 200 || !isStr(raw.title) || !clean(raw.title, MAX_TITLE)) return null;
  const stores = listOf(raw.stores, isStoreId) as StoreId[];
  const channels = listOf(raw.channels, oneOf(CHANNELS));
  const benefit = sanitizeBenefit(raw.benefit);
  if (!stores.length || !channels.length || !benefit) return null;
  if (!isIsoDay(raw.validFrom) || !isIsoDay(raw.validTo) || raw.validTo < raw.validFrom) return null;
  if (!Array.isArray(raw.weekdays) || raw.weekdays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return null;
  if (raw.settlement !== "en-el-acto" && raw.settlement !== "reintegro") return null;
  if (!oneOf(CONFIDENCE)(raw.confidence) || !isDateString(raw.verifiedAt) || !isTrustedLink(raw.legalUrl)) return null;
  // A cap we can't read could hide the real limit: the promo goes, never "sin tope" by mistake.
  if (!Array.isArray(raw.caps)) return null;
  const caps = raw.caps.map(sanitizeCap);
  if (caps.some((c) => !c)) return null;
  if (!Array.isArray(raw.requires)) return null;
  const requires = raw.requires.map(sanitizeRequirement).filter((r): r is Requirement => !!r);
  if (!requires.length) return null;
  if (raw.minPurchase !== undefined && !isAmount(raw.minPurchase)) return null;
  const stacking = isRecord(raw.stacking) ? raw.stacking : {};
  const promo: Promo = {
    id: raw.id,
    stores,
    channels,
    weekdays: [...new Set(raw.weekdays as Promo["weekdays"])],
    benefit,
    settlement: raw.settlement,
    caps: caps as Cap[],
    requires,
    excludes: listOf(raw.excludes, oneOf(EXCLUSIONS)),
    stacking: {
      withStoreOffers: typeof stacking.withStoreOffers === "boolean" ? stacking.withStoreOffers : "no-dice",
      ...(Array.isArray(stacking.stacksWith) ? { stacksWith: listOf(stacking.stacksWith, isStr) } : {}),
      ...(isStr(stacking.exclusiveGroup) ? { exclusiveGroup: stacking.exclusiveGroup } : {}),
    },
    validFrom: raw.validFrom,
    validTo: raw.validTo,
    title: clean(raw.title, MAX_TITLE),
    conditions: listOf(raw.conditions, isStr)
      .slice(0, 6)
      .map((c) => clean(c, MAX_CONDITION))
      .filter(Boolean),
    legalUrl: raw.legalUrl,
    sources: Array.isArray(raw.sources) ? raw.sources.map(sanitizeSource).filter((s): s is PromoSource => !!s) : [],
    verifiedAt: raw.verifiedAt,
    confidence: raw.confidence,
  };
  const formats = optList(raw.formats, oneOf(FORMATS));
  if (formats?.length) promo.formats = formats;
  const dates = optList(raw.dates, isIsoDay);
  if (raw.dates !== undefined) {
    // Listed days that all failed to parse: we can't tell when it applies.
    if (!dates?.length && Array.isArray(raw.dates) && raw.dates.length) return null;
    if (dates?.length) promo.dates = dates;
  }
  if (typeof raw.refundWithinDays === "number" && raw.refundWithinDays > 0) promo.refundWithinDays = Math.round(raw.refundWithinDays);
  if (isAmount(raw.minPurchase) && raw.minPurchase > 0) promo.minPurchase = raw.minPurchase;
  return promo;
}

function sanitizeIssuer(raw: unknown): Issuer | null {
  if (!isRecord(raw) || !isId(raw.id) || !isStr(raw.name) || !oneOf(ISSUER_KINDS)(raw.kind)) return null;
  const name = clean(raw.name, MAX_SHORT_TEXT);
  if (!name) return null;
  const issuer: Issuer = {
    id: raw.id,
    name,
    short: isStr(raw.short) ? clean(raw.short, 4) : name.slice(0, 2).toUpperCase(),
    kind: raw.kind,
    aliases: listOf(raw.aliases, isStr)
      .slice(0, 12)
      .map((a) => clean(a, MAX_SHORT_TEXT)),
    // A rank (1 = most used); without one it goes after every ranked issuer.
    popularity: typeof raw.popularity === "number" && Number.isFinite(raw.popularity) && raw.popularity > 0 ? raw.popularity : UNRANKED,
  };
  if (typeof raw.logo === "string" && /^[\w\-./]+\.(png|webp|jpe?g)$/i.test(raw.logo) && !raw.logo.includes("..")) issuer.logo = raw.logo.replace(/^\/+/, "");
  if (typeof raw.color === "string" && /^#[0-9a-f]{6}$/i.test(raw.color)) issuer.color = raw.color;
  const worksWith = optList(raw.worksWith, oneOf(WALLETS));
  if (worksWith?.length) issuer.worksWith = worksWith;
  const tiers = optList(raw.tiers, isStr);
  if (tiers?.length) issuer.tiers = tiers;
  return issuer;
}

/** A feed as the app can use it, or null when it isn't one (wrong schema, no dates). */
export function sanitizeFeed(raw: unknown): PromoFeed | null {
  if (!isRecord(raw) || raw.schema !== 1 || !isDateString(raw.generatedAt)) return null;
  const generated = Date.parse(raw.generatedAt);
  const staleAfter = isDateString(raw.staleAfter) ? raw.staleAfter : new Date(generated + STALE_AFTER_MS).toISOString();
  const promos: Promo[] = [];
  const seen = new Set<string>();
  for (const p of Array.isArray(raw.promos) ? raw.promos : []) {
    if (promos.length >= MAX_PROMOS) break;
    const promo = sanitizePromo(p);
    if (promo && !seen.has(promo.id)) {
      seen.add(promo.id);
      promos.push(promo);
    }
  }
  const issuers: Issuer[] = [];
  for (const i of Array.isArray(raw.issuers) ? raw.issuers : []) {
    if (issuers.length >= MAX_ISSUERS) break;
    const issuer = sanitizeIssuer(i);
    if (issuer && !issuers.some((x) => x.id === issuer.id)) issuers.push(issuer);
  }
  const sources = (Array.isArray(raw.sources) ? raw.sources.slice(0, 100) : []).flatMap((s) =>
    isRecord(s) && isStr(s.id) ? [{ id: s.id, ok: s.ok === true, lastOkAt: isDateString(s.lastOkAt) ? s.lastOkAt : "", count: isAmount(s.count) ? s.count : 0 }] : [],
  );
  return { schema: 1, generatedAt: raw.generatedAt, staleAfter, sources, issuers, promos };
}

// ---------------------------------------------------------------------------
// Freshness and the hard rules

export interface Freshness {
  /** More than 72 h old (or past its own `staleAfter`): no savings figures anywhere. */
  stale: boolean;
  ageMs: number;
}

export function freshness(feed: Pick<PromoFeed, "generatedAt" | "staleAfter">, now = new Date()): Freshness {
  const generated = Date.parse(feed.generatedAt);
  const own = Date.parse(feed.staleAfter);
  const ageMs = Number.isFinite(generated) ? now.getTime() - generated : Infinity;
  const limit = Math.min(Number.isFinite(generated) ? generated + STALE_AFTER_MS : -Infinity, Number.isFinite(own) ? own : Infinity);
  return { stale: !(now.getTime() < limit), ageMs };
}

/** Rules 1 and 4: still valid on or after `today` and usable online. Everything else never reaches a screen. */
export function showable(promo: Promo, today: string): boolean {
  return promo.validTo >= today && promo.channels.includes("online");
}

/** Whether the promo runs on `day` (vigencia, weekdays and listed dates). */
export function runsOn(promo: Promo, day: string, weekday: number): boolean {
  if (day < promo.validFrom || day > promo.validTo) return false;
  if (promo.weekdays.length && !promo.weekdays.includes(weekday as Promo["weekdays"][number])) return false;
  if (promo.dates?.length && !promo.dates.includes(day)) return false;
  return true;
}

/** Rule 3, plus reports from this phone ("¿No te lo aplicaron?"): the confidence the app acts on. */
export function effectiveConfidence(promo: Promo, reported: ReadonlySet<string>): Promo["confidence"] {
  return reported.has(promo.id) ? "baja" : promo.confidence;
}
