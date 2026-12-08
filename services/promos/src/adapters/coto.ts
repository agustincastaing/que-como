// Coto: la lista de "descuentos bancarios" de coto.com.ar/descuentos.
// Dos listas: promociones digitales (Coto Digital, online) y de sucursales físicas.
// La vigencia no viene (null): sale del legal si es del período en curso, si no se
// asume el mes en curso. El tope está en `observacion`, en texto.

import type { Channel, Weekday } from "../../../../src/lib/promos/types";
import { baseDraft, capsFields, skipUnsupported, type Adapter, type Draft, type ParseResult, type Skipped } from "../lib/draft";
import { resolveIssuer, walletIn } from "../lib/issuers";
import {
  findDateRange,
  installmentsOnlyForSelected,
  norm,
  readCaps,
  readHow,
  readInstallments,
  readKinds,
  readMinPurchase,
  readNetworks,
  readPct,
  readPrograms,
  readTiers,
  sortDays,
  stripHtml,
} from "../lib/text";
import { monthEnd, monthStart } from "../lib/time";

const PROMOS_URL = "https://www.coto.com.ar/rest/model/atg/actors/cProfileActor/getPromocionesMulticanal?enviroment=ag";
const LEGAL_URL = "https://www.coto.com.ar/sitios/cdigi/terminos-descuentos?format=json";
const PAGE_URL = "https://www.coto.com.ar/descuentos";

interface CotoPromo {
  id: string;
  banco: number;
  formaPago: number;
  icono: string | null;
  dias: { id: number; descripcion: string }[];
  diasVigencia: string;
  textoDescuento: string;
  descripcion: string;
  observacion: string;
  isDigital: boolean;
  vigenciaDesde: string | null;
  vigenciaHasta: string | null;
}

export interface CotoRaw {
  promos: { result: { promocionesDigitales: CotoPromo[]; promocionesSucursalesFisicas: CotoPromo[] } };
  legal: unknown | null;
}

interface LegalSection {
  id: string;
  text: string;
}

/** El JSON de Endeca trae un HTML con un `<div id="legal-…">` por promo. */
function cotoLegalSections(legal: unknown): LegalSection[] {
  const html = findString(legal, (s) => s.includes('id="legal-'));
  if (!html) return [];
  const parts = html.split(/<div[^>]*\bid="(legal-[^"]+)"[^>]*>/);
  const out: LegalSection[] = [];
  for (let i = 1; i < parts.length; i += 2) out.push({ id: parts[i], text: stripHtml(parts[i + 1]) });
  return out;
}

function findString(x: unknown, pred: (s: string) => boolean): string | null {
  if (typeof x === "string") return pred(x) ? x : null;
  if (Array.isArray(x)) {
    for (const v of x) {
      const r = findString(v, pred);
      if (r) return r;
    }
  } else if (x && typeof x === "object") {
    for (const v of Object.values(x)) {
      const r = findString(v, pred);
      if (r) return r;
    }
  }
  return null;
}

/** "logo_nacion_d.png" → "NACION D"; "logo_ciudad1.png" → "CIUDAD". */
function iconName(icono: string | null): string {
  return (icono ?? "").replace(/\.\w+$/, "").replace(/^logo_/, "").replace(/\d+$/, "").replace(/_/g, " ").toUpperCase();
}

const DAY_SLUG: Record<Weekday, string> = { 0: "domingo", 1: "lunes", 2: "martes", 3: "miercoles", 4: "jueves", 5: "viernes", 6: "sabado" };

/** Busca el legal de una promo por los nombres de las secciones ("legal-banco-ciudad-lunes-online"). */
function matchLegal(sections: LegalSection[], p: { issuer?: string; via?: string; weekdays: Weekday[]; channel: Channel; pct?: number; text: string }): LegalSection | null {
  const issuerTokens: Record<string, string[]> = {
    bna: ["nacin", "nacion", "bna"], ciudad: ["ciudad"], icbc: ["icbc"], supervielle: ["supervielle"], comafi: ["comafi"],
    patagonia: ["patagonia"], columbia: ["columbia"], credicoop: ["credicoop"], naranjax: ["naranja"], galicia: ["galicia"],
    macro: ["macro"], mercadopago: ["mercado-pago"], "tarjeta-coto": ["tci"],
  };
  const tokens = p.issuer ? issuerTokens[p.issuer] ?? [p.issuer] : [];
  let best: { s: LegalSection; score: number } | null = null;
  for (const s of sections) {
    const id = s.id.toLowerCase();
    if (/cuotas|electro|colchon|hogar|bazar|pescader|verduler|perfumer|oferta|sodastream|cyber|cumple|saln|marroquin|renov|productos-/.test(id)) continue;
    let score = 0;
    if (tokens.some((t) => id.includes(t))) score += 4;
    else if (p.issuer) continue;
    if (p.via === "modo" && id.includes("modo")) score += 2;
    if (p.via !== "modo" && id.includes("modo")) score -= 2;
    if (p.weekdays.some((d) => id.includes(DAY_SLUG[d]))) score += 2;
    if (p.channel === "online" && id.includes("online")) score += 2;
    if (p.channel === "sucursal" && id.includes("presencial")) score += 2;
    if (p.channel === "online" && /exclusivo-compras-presenciales/.test(id)) score -= 3;
    if (p.channel === "sucursal" && /exclusivo-compras-online/.test(id)) score -= 3;
    if (p.pct != null && id.includes(`${p.pct}-`)) score += 1;
    if (!best || score > best.score) best = { s, score };
  }
  return best && best.score >= 4 ? best.s : null;
}

export const coto: Adapter<CotoRaw> = {
  id: "coto",
  kind: "cadena",
  url: PAGE_URL,
  async fetch({ http }) {
    const promos = await http.json<CotoRaw["promos"]>(PROMOS_URL);
    // El legal es un extra: si falla, las promos salen igual (con menos confianza en fechas).
    const legal = await http.json(LEGAL_URL).catch(() => null);
    return { promos, legal };
  },
  parse(raw, { today, fetchedAt }): ParseResult {
    const r = raw.promos?.result;
    if (!r || !Array.isArray(r.promocionesDigitales) || !Array.isArray(r.promocionesSucursalesFisicas)) {
      throw new Error("Coto: cambió el formato (faltan promocionesDigitales / promocionesSucursalesFisicas)");
    }
    const sections = raw.legal ? cotoLegalSections(raw.legal) : [];
    const skipped: Skipped[] = [];

    // La misma promo suele estar en las dos listas: se junta en una con los dos canales.
    const groups = new Map<string, { p: CotoPromo; channels: Set<Channel>; ids: string[] }>();
    const all: [CotoPromo, Channel][] = [
      ...r.promocionesDigitales.map((p) => [p, "online"] as [CotoPromo, Channel]),
      ...r.promocionesSucursalesFisicas.map((p) => [p, "sucursal"] as [CotoPromo, Channel]),
    ];
    for (const [p, channel] of all) {
      const key = [p.banco, p.icono, norm(p.textoDescuento), p.dias.map((d) => d.id).join(","), norm(p.observacion), norm(p.descripcion).replace(/^EXCLUSIVO EN SUCURSALES\.?\s*/, "")].join("|");
      const g = groups.get(key);
      if (g) {
        g.channels.add(channel);
        g.ids.push(p.id);
      } else groups.set(key, { p, channels: new Set([channel]), ids: [p.id] });
    }

    const drafts: Draft[] = [];
    for (const { p, channels, ids } of groups.values()) {
      const shortText = `${p.textoDescuento}. ${p.descripcion} ${p.observacion}`;
      const label = `${p.id} ${p.textoDescuento} ${iconName(p.icono)}`;
      if (skipUnsupported(`${shortText} ${iconName(p.icono)}`, label, skipped)) continue;
      const pct = readPct(p.textoDescuento);
      const cuotas = /CUOTAS/.test(norm(p.textoDescuento)) ? readInstallments(`${p.textoDescuento} ${p.descripcion}`) : undefined;
      if (cuotas != null && installmentsOnlyForSelected(`${p.descripcion} ${p.observacion}`)) {
        skipped.push({ reason: "cuotas-solo-productos-seleccionados", detail: label });
        continue;
      }
      if (pct == null && cuotas == null) {
        skipped.push({ reason: "beneficio-ilegible", detail: label });
        continue;
      }
      const icon = iconName(p.icono);
      const fromIcon = resolveIssuer(icon);
      const programs = readPrograms(`${shortText} ${icon}`);
      const via = walletIn(p.descripcion) ?? (fromIcon === "modo" ? "modo" : fromIcon === "mercadopago" ? "mercadopago" : undefined);
      let issuers: string[] = [];
      if (fromIcon && fromIcon !== "modo") issuers = [fromIcon];
      else if (!fromIcon && !programs.length && p.banco !== 0) {
        skipped.push({ reason: "emisor-desconocido", detail: `${label} (${p.icono})` });
        continue;
      }
      if (fromIcon === "naranjax") issuers = ["naranjax"];

      const weekdays = sortDays(p.dias.map((d) => (d.id - 1) as Weekday).filter((d) => d >= 0 && d <= 6));
      const channelList = (["sucursal", "online"] as Channel[]).filter((c) => channels.has(c));

      const caps = readCaps(p.observacion);
      // Vigencia: la observación a veces la trae ("Vigencia del 01/11 al 30/11/2026").
      let range = findDateRange(`${p.descripcion} ${p.observacion}`);
      let datesFrom: Draft["datesFrom"] = range ? "campo" : undefined;
      let legalText: string | undefined;
      let legalStale = false;
      const legal = matchLegal(sections, { issuer: issuers[0], via, weekdays, channel: channelList.includes("online") ? "online" : "sucursal", pct, text: shortText });
      if (legal) {
        const lr = findDateRange(legal.text);
        if (lr && lr.to >= today && lr.from <= monthEnd(today)) {
          legalText = legal.text;
          if (!range) {
            range = lr;
            datesFrom = "legal";
          }
        } else legalStale = true;
      }
      const validFrom = range?.from ?? monthStart(today);
      const validTo = range?.to ?? monthEnd(today);
      if (!range) datesFrom = "supuesto";

      drafts.push(
        baseDraft({
          sourceId: "coto",
          sourceKind: "cadena",
          nativeId: ids.join("+"),
          stores: ["coto"],
          channels: channelList,
          channelEvidence: `lista ${channelList.join(" y ")}`,
          weekdays,
          benefit: cuotas != null ? { type: "cuotas", count: cuotas } : { type: "porcentaje", pct: pct! },
          issuers,
          via,
          how: readHow(p.descripcion),
          kinds: readKinds(p.descripcion),
          networks: readNetworks(p.descripcion),
          tiers: readTiers(`${p.descripcion} ${p.observacion}`),
          programs,
          validFrom,
          validTo,
          datesFrom,
          shortText,
          legalText,
          legalStale,
          legalUrl: PAGE_URL,
          structured: { textoDescuento: p.textoDescuento, observacion: p.observacion, descripcion: p.descripcion },
          ...capsFields(caps),
          minPurchase: readMinPurchase(p.observacion),
          fetchedAt,
        }),
      );
    }
    return { drafts, skipped, rawCount: all.length };
  },
};
