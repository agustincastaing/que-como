// Chequeo en tiempo de ejecución de un PromoFeed contra el contrato
// (src/lib/promos/types.ts). Lo usan los tests, el pipeline antes de publicar y
// scripts/check-feed.ts contra la URL pública.

import type { PromoFeed } from "../../../src/lib/promos/types";
import type { StoreId } from "../../../src/lib/types";
import { isIsoDate } from "./lib/time";

const STORES: StoreId[] = ["coto", "carrefour", "dia", "jumbo", "disco", "vea", "changomas"];
const CHANNELS = ["sucursal", "online"];
const NETWORKS = ["visa", "mastercard", "amex", "cabal", "naranja"];
const KINDS = ["credito", "debito", "prepaga", "dinero-en-cuenta"];
const WALLETS = ["modo", "mercadopago", "cuentadni", "naranjax", "uala", "personalpay", "bnamas"];
const PROGRAMS = ["jubilado", "mas-club", "mi-carrefour", "comunidad-coto"];
const EXCLUSIONS = ["carniceria", "bebidas-alcoholicas", "electro", "perfumeria", "limpieza", "otras"];
const PERIODS = ["compra", "dia", "semana", "mes", "vigencia"];
const PERS = ["persona", "cuenta", "tarjeta", "banco", "cuit"];
const ISSUER_KINDS = ["banco", "billetera", "tarjeta-de-tienda"];
const SOURCE_KINDS = ["cadena", "banco", "billetera", "prensa"];

const isStr = (x: unknown): x is string => typeof x === "string";
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isIsoTs = (x: unknown) => isStr(x) && !Number.isNaN(Date.parse(x)) && /T/.test(x);

/** Devuelve la lista de problemas (vacía si el feed cumple el contrato). */
export function checkFeed(feed: unknown, opts: { today?: string } = {}): string[] {
  const errs: string[] = [];
  const f = feed as PromoFeed;
  const at = (path: string, ok: boolean, msg: string) => {
    if (!ok) errs.push(`${path}: ${msg}`);
  };
  if (!f || typeof f !== "object") return ["el feed no es un objeto"];
  at("schema", f.schema === 1, `esperaba 1, vino ${String(f.schema)}`);
  at("generatedAt", isIsoTs(f.generatedAt), "no es fecha ISO");
  at("staleAfter", isIsoTs(f.staleAfter), "no es fecha ISO");
  if (isIsoTs(f.generatedAt) && isIsoTs(f.staleAfter)) {
    at("staleAfter", Date.parse(f.staleAfter) - Date.parse(f.generatedAt) === 72 * 3600_000, "tiene que ser generatedAt + 72 h");
  }
  at("sources", Array.isArray(f.sources), "no es lista");
  (f.sources ?? []).forEach((s, i) => {
    at(`sources[${i}]`, isStr(s.id) && typeof s.ok === "boolean" && isStr(s.lastOkAt) && isNum(s.count), "faltan id/ok/lastOkAt/count");
  });
  at("issuers", Array.isArray(f.issuers) && f.issuers.length > 0, "vacío");
  const issuerIds = new Set<string>();
  (f.issuers ?? []).forEach((s, i) => {
    const p = `issuers[${i}]`;
    at(p, isStr(s.id) && isStr(s.name) && isStr(s.short), "faltan id/name/short");
    at(`${p}.kind`, ISSUER_KINDS.includes(s.kind), `kind ${s.kind}`);
    at(`${p}.aliases`, Array.isArray(s.aliases) && s.aliases.every(isStr), "aliases");
    at(`${p}.popularity`, isNum(s.popularity), "popularity");
    if (s.logo != null) at(`${p}.logo`, isStr(s.logo) && /^logos\/[a-z0-9-]+\.png$/.test(s.logo), `logo ${s.logo}`);
    if (s.color != null) at(`${p}.color`, isStr(s.color) && /^#[0-9A-F]{6}$/i.test(s.color), `color ${s.color}`);
    if (s.worksWith) at(`${p}.worksWith`, s.worksWith.every((w) => WALLETS.includes(w)), "worksWith");
    issuerIds.add(s.id);
  });
  at("promos", Array.isArray(f.promos), "no es lista");
  const ids = new Set<string>();
  (f.promos ?? []).forEach((p, i) => {
    const P = `promos[${i}] ${p?.id ?? ""}`;
    at(P, isStr(p.id) && !ids.has(p.id), "id vacío o repetido");
    ids.add(p.id);
    at(`${P}.stores`, Array.isArray(p.stores) && p.stores.length > 0 && p.stores.every((s) => STORES.includes(s)), `stores ${JSON.stringify(p.stores)}`);
    at(`${P}.channels`, Array.isArray(p.channels) && p.channels.length > 0 && p.channels.every((c) => CHANNELS.includes(c)), "channels");
    at(`${P}.weekdays`, Array.isArray(p.weekdays) && p.weekdays.every((d) => Number.isInteger(d) && d >= 0 && d <= 6), "weekdays");
    const b = p.benefit;
    at(
      `${P}.benefit`,
      !!b && ((b.type === "porcentaje" && isNum(b.pct) && b.pct > 0 && b.pct <= 100) || (b.type === "cuotas" && Number.isInteger(b.count)) || (b.type === "monto-fijo" && isNum(b.amount))),
      JSON.stringify(b),
    );
    at(`${P}.settlement`, p.settlement === "en-el-acto" || p.settlement === "reintegro", "settlement");
    at(`${P}.caps`, Array.isArray(p.caps) && p.caps.every((c) => isNum(c.amount) && c.amount > 0 && PERIODS.includes(c.period) && PERS.includes(c.per)), "caps");
    if (p.minPurchase != null) at(`${P}.minPurchase`, isNum(p.minPurchase) && p.minPurchase > 0, "minPurchase");
    at(`${P}.requires`, Array.isArray(p.requires) && p.requires.length > 0, "requires vacío");
    for (const r of p.requires ?? []) {
      if (r.issuers) at(`${P}.requires.issuers`, r.issuers.every((x) => issuerIds.has(x)), `emisor desconocido ${r.issuers.join(",")}`);
      if (r.kinds) at(`${P}.requires.kinds`, r.kinds.every((k) => KINDS.includes(k)), "kinds");
      if (r.networks) at(`${P}.requires.networks`, r.networks.every((k) => NETWORKS.includes(k)), "networks");
      if (r.via) at(`${P}.requires.via`, WALLETS.includes(r.via), "via");
      if (r.programs) at(`${P}.requires.programs`, r.programs.every((k) => PROGRAMS.includes(k)), "programs");
      if (r.how) at(`${P}.requires.how`, ["qr", "nfc", "tarjeta", "cualquiera"].includes(r.how), "how");
    }
    at(`${P}.excludes`, Array.isArray(p.excludes) && p.excludes.every((e) => EXCLUSIONS.includes(e)), "excludes");
    at(`${P}.stacking`, !!p.stacking && (typeof p.stacking.withStoreOffers === "boolean" || p.stacking.withStoreOffers === "no-dice"), "stacking");
    at(`${P}.validFrom`, isIsoDate(p.validFrom), p.validFrom);
    at(`${P}.validTo`, isIsoDate(p.validTo) && p.validTo >= p.validFrom, p.validTo);
    if (opts.today) at(`${P}.validTo`, p.validTo >= opts.today, `vencida (${p.validTo})`);
    at(`${P}.title`, isStr(p.title) && p.title.length > 0, "title");
    at(`${P}.conditions`, Array.isArray(p.conditions) && p.conditions.length >= 1 && p.conditions.length <= 5 && p.conditions.every(isStr), "conditions (1-5)");
    at(`${P}.legalUrl`, isStr(p.legalUrl) && /^https:\/\//.test(p.legalUrl), "legalUrl");
    at(`${P}.sources`, Array.isArray(p.sources) && p.sources.length > 0 && p.sources.every((s) => SOURCE_KINDS.includes(s.kind) && isStr(s.id) && isStr(s.url) && isIsoTs(s.fetchedAt) && isStr(s.textHash)), "sources");
    at(`${P}.verifiedAt`, isIsoTs(p.verifiedAt), "verifiedAt");
    at(`${P}.confidence`, ["alta", "media", "baja"].includes(p.confidence), "confidence");
    at(`${P}.sponsored`, !("sponsored" in p), "sponsored está reservado");
  });
  return errs;
}
