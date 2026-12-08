// Junta la misma promo vista en varias fuentes (cadena + billetera o banco),
// calcula la confianza y arma la `Promo` del contrato.

import type { Cap, Channel, Promo, PromoSource, Requirement } from "../../../../src/lib/promos/types";
import type { Draft } from "../lib/draft";
import { issuerById } from "../lib/issuers";
import { stripAccents } from "../lib/text";
import { textHash } from "./extract";

interface Group {
  primary: Draft;
  others: Draft[];
}

const sameBenefit = (a: Draft, b: Draft) =>
  a.benefit.type === b.benefit.type &&
  ((a.benefit.type === "porcentaje" && b.benefit.type === "porcentaje" && a.benefit.pct === b.benefit.pct) ||
    (a.benefit.type === "cuotas" && b.benefit.type === "cuotas" && a.benefit.count === b.benefit.count));

const daysOverlap = (a: Draft, b: Draft) => !a.weekdays.length || !b.weekdays.length || a.weekdays.some((d) => b.weekdays.includes(d));
const datesOverlap = (a: Draft, b: Draft) => (a.validFrom ?? "") <= (b.validTo ?? "") && (b.validFrom ?? "") <= (a.validTo ?? "");

/** ¿Es la promo de la billetera o el banco `w` la misma que la de la cadena `c`? */
function sameOffer(c: Draft, w: Draft): boolean {
  if (c.stores[0] !== w.stores[0] || !sameBenefit(c, w) || !daysOverlap(c, w) || !datesOverlap(c, w)) return false;
  if (w.via === "modo") {
    if (c.via !== "modo") return false;
    // "MODO para todos los bancos" (cadena sin banco puntual) con la promo general de MODO.
    if (!c.issuers.length) return true;
    return w.sourceKind === "banco" ? c.issuers.some((i) => w.issuers.includes(i)) || !c.issuers.length : !w.issuers.length || c.issuers.every((i) => w.issuers.includes(i));
  }
  return c.issuers.some((i) => w.issuers.includes(i)) || (!!w.via && c.via === w.via);
}

export function groupDrafts(drafts: Draft[]): Group[] {
  const chain = drafts.filter((d) => d.sourceKind === "cadena");
  const wallets = drafts.filter((d) => d.sourceKind === "billetera");
  const banks = drafts.filter((d) => d.sourceKind === "banco");
  const groups: Group[] = chain.map((d) => ({ primary: d, others: [] }));

  for (const w of wallets) {
    const g = groups.find((g) => g.primary.sourceKind === "cadena" && sameOffer(g.primary, w) && !g.others.some((o) => o.sourceId === w.sourceId));
    if (g) g.others.push(w);
    else groups.push({ primary: w, others: [] });
  }
  // Los bancos (BBVA) solo confirman: se suman a una promo existente o se descartan.
  for (const b of banks) {
    const g = groups.find((g) => [g.primary, ...g.others].some((d) => d.sourceKind !== "banco" && sameOffer(d, b)));
    if (g) g.others.push(b);
  }
  return groups;
}

const capKey = (c: Cap) => `${c.amount}|${c.period}|${c.per}`;

/** Combina los datos del grupo en el borrador principal. */
function combine(g: Group): Draft {
  const p: Draft = { ...g.primary, flags: [...g.primary.flags], notes: [...g.primary.notes] };
  for (const o of g.others) {
    // Topes: el de la billetera es estructurado (MODO trae cap_amount_period); gana si el principal no lo tenía o lo había supuesto.
    if (o.sourceKind === "billetera" && o.capsKnown && (!p.capsKnown || (p.capsAssumed && !o.capsAssumed))) {
      p.caps = o.caps;
      p.capsKnown = true;
      p.capsAssumed = o.capsAssumed;
    } else if (o.capsKnown && p.capsKnown && o.caps?.length && p.caps?.length) {
      const a = Math.min(...p.caps.map((c) => c.amount));
      const b = Math.min(...o.caps.map((c) => c.amount));
      if (a !== b && o.sourceKind !== "banco") p.notes.push(`tope: ${p.sourceId} dice ${a}, ${o.sourceId} dice ${b}`);
      if (a !== b && o.sourceKind === "banco") p.notes.push(`tope: ${o.sourceId} informa ${b}`);
    } else if (o.capsKnown && p.capsKnown && !!o.caps?.length !== !!p.caps?.length && o.sourceKind !== "banco") {
      p.notes.push(`tope: ${p.sourceId} y ${o.sourceId} no coinciden en si hay tope`);
    }
    if (o.sourceKind === "billetera") {
      p.minPurchase ??= o.minPurchase;
      p.refundWithinDays ??= o.refundWithinDays;
      if (!p.issuers.length && o.issuers.length) p.issuers = o.issuers;
      if (p.withStoreOffers === "no-dice" && o.withStoreOffers !== "no-dice") p.withStoreOffers = o.withStoreOffers;
      if (!p.kinds?.length && o.kinds?.length) p.kinds = o.kinds;
      if (p.datesFrom === "supuesto" && o.validFrom && o.validTo) {
        p.validFrom = o.validFrom;
        p.validTo = o.validTo;
        p.datesFrom = "campo";
      }
      // Canal: si no coinciden, nos quedamos con lo que dicen los dos (lo más restrictivo).
      if (o.channels && p.channels) {
        const both = p.channels.filter((c) => o.channels!.includes(c));
        if (both.length && both.length !== p.channels.length) {
          p.notes.push(`canal: ${p.sourceId} dice ${p.channels.join("+")}, ${o.sourceId} ${o.channels.join("+")}`);
          p.channels = both;
        } else if (!both.length) p.flags.push(`canal: ${p.sourceId} dice ${p.channels.join("+")} y ${o.sourceId} ${o.channels.join("+")}`);
      } else if (!p.channels && o.channels) p.channels = o.channels;
    }
    p.flags.push(...o.flags.filter((f) => !f.startsWith("canal: la fuente no dice")));
  }
  return p;
}

function confidenceOf(d: Draft, sources: Draft[], today: string): Promo["confidence"] {
  if (d.flags.length) return "baja";
  const capsKnown = d.capsKnown || d.benefit.type === "cuotas";
  if (d.legalStale && !capsKnown) return "baja";
  const kinds = new Set(sources.map((s) => s.sourceKind));
  const agree = kinds.size >= 2;
  const verifiedRecently = sources.every((s) => (Date.parse(`${today}T12:00:00Z`) - Date.parse(s.fetchedAt)) / 3.6e6 < 48);
  if (agree && capsKnown && !d.capsAssumed && d.datesFrom !== "supuesto" && !d.notes.some((n) => n.startsWith("tope:")) && verifiedRecently) return "alta";
  return "media";
}

// ------------------------------------------------------------------ textos propios

const money = (n: number) => `$${Math.round(n).toLocaleString("es-AR")}`;
const PERIOD: Record<Cap["period"], string> = { compra: "por compra", dia: "por día", semana: "por semana", mes: "por mes", vigencia: "en toda la promo" };
const PER: Record<Cap["per"], string> = { persona: "", cuenta: " y por cuenta", tarjeta: " y por tarjeta", banco: " y por banco", cuit: " y por CUIT" };
const EXCL: Record<string, string> = { carniceria: "carnicería", "bebidas-alcoholicas": "bebidas alcohólicas", electro: "electro", perfumeria: "perfumería", limpieza: "limpieza" };

function payerLabel(d: Draft): string {
  const short = (id: string) => issuerById(id)?.short ?? id;
  if (d.via === "modo") return d.issuers.length === 1 ? `${short(d.issuers[0])} en MODO` : "MODO";
  if (d.issuers.length === 1) return short(d.issuers[0]);
  if (d.issuers.length > 1) return d.issuers.map(short).join(" o ");
  if (d.programs?.includes("jubilado")) return "jubilados";
  if (d.programs?.includes("mas-club")) return "Mas Club";
  if (d.programs?.includes("mi-carrefour")) return "Mi Carrefour";
  if (d.programs?.includes("comunidad-coto")) return "Comunidad Coto";
  return "todos los medios de pago";
}

function titleOf(d: Draft): string {
  const who = payerLabel(d);
  const con = who === "jubilados" ? "para" : "con";
  if (d.benefit.type === "porcentaje") return `${d.benefit.pct} % ${con} ${who}`;
  if (d.benefit.type === "cuotas") return `${d.benefit.count} cuotas sin interés ${con} ${who}`;
  return `${money(d.benefit.amount)} de descuento ${con} ${who}`;
}

function conditionsOf(d: Draft): string[] {
  const out: string[] = [];
  if (d.benefit.type !== "cuotas") {
    if (d.caps?.length) {
      const c = d.caps[0];
      out.push(`Tope ${money(c.amount)} ${PERIOD[c.period]}${PER[c.per]}${d.capsAssumed ? " (no dice si es por compra, semana o mes)" : ""}`);
    } else if (d.capsKnown) out.push("Sin tope de reintegro");
    else out.push("Tope sin dato: puede tenerlo");
  }
  if (d.minPurchase) out.push(`Compra mínima ${money(d.minPurchase)}`);
  const ch = d.channels ?? [];
  out.push(ch.length === 2 ? "En sucursal y online" : ch[0] === "online" ? "Solo online" : ch[0] === "sucursal" ? "Solo en sucursal" : "Canal sin confirmar");
  const pay: string[] = [];
  if (d.via === "modo") pay.push(d.how === "nfc" ? "Pagando con NFC desde MODO" : "Pagando con QR de MODO");
  else if (d.via === "mercadopago") pay.push(d.how === "qr" ? "Pagando con QR de Mercado Pago" : "Pagando con Mercado Pago");
  else if (d.via === "cuentadni") pay.push("Pagando con Cuenta DNI");
  const kinds = d.kinds ?? [];
  if (kinds.length === 1 && kinds[0] !== "dinero-en-cuenta") pay.push(kinds[0] === "credito" ? "con crédito" : kinds[0] === "debito" ? "con débito" : "con prepaga");
  if (d.tiers?.length) pay.push(`para clientes ${d.tiers.join(" o ")}`);
  if (pay.length) out.push(pay.join(", ").replace(/^con /, "Con ").replace(/^para /, "Para "));
  if (d.settlement === "en-el-acto") out.push("Descuento en el acto");
  else out.push(d.refundWithinDays ? `Te lo devuelven en hasta ${d.refundWithinDays} días` : "Es reintegro: te lo devuelven después");
  const ex = (d.excludes ?? []).filter((e) => e !== "otras").map((e) => EXCL[e]);
  if (ex.length) out.push(`No incluye ${ex.length > 1 ? `${ex.slice(0, -1).join(", ")} ni ${ex.at(-1)}` : ex[0]}`);
  else if (d.excludes?.includes("otras")) out.push("Aplican exclusiones");
  if (d.withStoreOffers === false) out.push("No se suma a otras promos");
  if (d.datesFrom === "supuesto") out.splice(1, 0, "Vigencia sin fecha en la fuente: la tomamos para este mes");
  return out.slice(0, 5);
}

function requirementsOf(d: Draft): Requirement[] {
  const r: Requirement = {};
  if (d.issuers.length) r.issuers = d.issuers;
  if (d.kinds?.length) r.kinds = d.kinds;
  if (d.networks?.length) r.networks = d.networks;
  if (d.tiers?.length) r.tiers = d.tiers;
  if (d.via) r.via = d.via;
  if (d.how) r.how = d.how;
  if (d.programs?.length) r.programs = d.programs;
  if (!Object.keys(r).length) r.how = "cualquiera";
  return [r];
}

const slug = (s: string) => stripAccents(s.toLowerCase()).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

export function promoFromGroup(g: Group, today: string, verifiedAt: string): Promo {
  const d = combine(g);
  const all = [g.primary, ...g.others];
  const sources: PromoSource[] = all.map((s) => ({ kind: s.sourceKind, id: s.sourceId, url: s.legalUrl, fetchedAt: s.fetchedAt, textHash: textHash(s) }));
  const channels: Channel[] = d.channels?.length ? d.channels : ["sucursal"];
  const caps = [...new Map((d.caps ?? []).map((c) => [capKey(c), c])).values()];
  return {
    id: `${d.stores[0]}-${d.sourceId}-${slug(d.nativeId)}`,
    stores: d.stores,
    ...(d.formats?.length ? { formats: d.formats } : {}),
    channels,
    weekdays: d.weekdays,
    benefit: d.benefit,
    settlement: d.settlement ?? "reintegro",
    ...(d.refundWithinDays ? { refundWithinDays: d.refundWithinDays } : {}),
    caps: d.benefit.type === "cuotas" ? [] : caps,
    ...(d.minPurchase ? { minPurchase: d.minPurchase } : {}),
    requires: requirementsOf(d),
    excludes: d.excludes ?? [],
    stacking: { withStoreOffers: d.withStoreOffers ?? "no-dice" },
    validFrom: d.validFrom!,
    validTo: d.validTo!,
    title: titleOf(d),
    conditions: conditionsOf({ ...d, channels }),
    legalUrl: d.legalUrl,
    sources,
    verifiedAt,
    confidence: confidenceOf({ ...d, flags: d.channels?.length ? d.flags : [...d.flags, "canal desconocido"] }, all, today),
  };
}

/** Motivos de confianza por promo, para status.json (la app no los necesita). */
export function reasonsOf(g: Group): string[] {
  const d = combine(g);
  return [...d.flags, ...d.notes, ...(d.capsKnown || d.benefit.type === "cuotas" ? [] : ["tope sin dato"]), ...(d.legalStale ? ["el legal de la fuente es de otro período"] : []), ...(d.capsAssumed ? ["tope con período supuesto"] : []), ...(d.datesFrom === "supuesto" ? ["vigencia supuesta (mes en curso)"] : [])];
}
