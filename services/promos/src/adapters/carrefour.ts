// Carrefour: Master Data pública que alimenta carrefour.com.ar/descuentos-bancarios.
// BP = promos, FB = bancos, FC = tarjetas. `active=true` trae historia: se filtra por vigencia.
// ChangoMás usa el mismo esquema (ver changomas.ts).

import type { Channel, Promo } from "../../../../src/lib/promos/types";
import { baseDraft, capsFields, skipUnsupported, type Adapter, type Draft, type ParseResult, type Skipped } from "../lib/draft";
import { isGenericIssuerName, resolveIssuer, walletIn } from "../lib/issuers";
import {
  detectChannels,
  findDateRange,
  installmentsOnlyForSelected,
  norm,
  readCaps,
  readHow,
  readKinds,
  readMinPurchase,
  readNetworks,
  readPrograms,
  readTiers,
  weekdaysFrom,
} from "../lib/text";
import { inclusiveEndFromTimestamp, startFromTimestamp } from "../lib/time";

const BASE = "https://www.carrefour.com.ar";
const PAGE_URL = `${BASE}/descuentos-bancarios`;
/** Los campos de una promo de Master Data (ChangoMás suma `isMasClub`). */
export const VTEX_PROMO_FIELDS = [
  "id", "title", "sub_title", "discount_percentage", "discounts_amount_installments", "active_from", "active_to",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "hyper", "market", "express", "maxi",
  "ecommerce", "idBank", "idCard", "legal", "active",
];

export interface VtexBankPromo {
  id: string;
  title?: string | null;
  sub_title?: string | null;
  discount_percentage?: number | null;
  discounts_amount_installments?: number | null;
  active_from?: string | null;
  active_to?: string | null;
  monday?: boolean; tuesday?: boolean; wednesday?: boolean; thursday?: boolean; friday?: boolean; saturday?: boolean; sunday?: boolean;
  hyper?: boolean; market?: boolean; express?: boolean; maxi?: boolean; ecommerce?: boolean;
  idBank?: string | null;
  idCard?: string | null;
  legal?: string | null;
  isMasClub?: boolean;
}

export interface Entity {
  id: string;
  name: string;
  image?: string | null;
}

export interface CarrefourRaw {
  promos: VtexBankPromo[];
  banks: Entity[];
  cards: Entity[];
}

export interface VtexParseOptions {
  sourceId: string;
  store: "carrefour" | "changomas";
  pageUrl: string;
  /** Formato/canal según los flags de la fuente. */
  flagsToChannels(p: VtexBankPromo): { channels: Channel[]; formats: NonNullable<Promo["formats"]> };
  /** Si el texto dice otra cosa que los flags, ¿manda el texto? (ChangoMás: sí, según el legal). */
  textOverridesFlags: boolean;
  /** URL pública de la imagen de un banco ("bank") o tarjeta ("card"). */
  imageUrl(entity: "bank" | "card", id: string, file: string): string;
}

/** Parser compartido por Carrefour y ChangoMás (mismo esquema de VTEX). */
export function parseVtexBankPromos(raw: CarrefourRaw, opts: VtexParseOptions, today: string, fetchedAt: string): ParseResult {
  if (!Array.isArray(raw.promos)) throw new Error(`${opts.sourceId}: la respuesta no es una lista`);
  const banks = new Map(raw.banks.map((b) => [b.id, b]));
  const cards = new Map(raw.cards.map((c) => [c.id, c]));
  const drafts: Draft[] = [];
  const skipped: Skipped[] = [];
  const logoHints: Record<string, string> = {};

  for (const p of raw.promos) {
    if (!p.active_to || !p.active_from) continue;
    const validFrom = startFromTimestamp(Date.parse(p.active_from));
    const validTo = inclusiveEndFromTimestamp(Date.parse(p.active_to));
    if (validTo < today) continue; // historia
    const title = p.title ?? "";
    const sub = p.sub_title ?? "";
    const legal = p.legal ?? "";
    const shortText = `${title}. ${sub}`;
    const label = `${p.id.slice(0, 8)} ${title.slice(0, 60)}`;
    const bank = p.idBank ? banks.get(p.idBank) : undefined;
    const card = p.idCard ? cards.get(p.idCard) : undefined;

    if (skipUnsupported(`${shortText} ${bank?.name ?? ""}`, label, skipped)) continue;

    const pct = p.discount_percentage != null ? Number(p.discount_percentage) : undefined;
    const cuotas = p.discounts_amount_installments != null ? Number(p.discounts_amount_installments) : undefined;
    if (!pct && !cuotas) {
      skipped.push({ reason: "beneficio-ilegible", detail: label });
      continue;
    }
    if (!pct && cuotas && installmentsOnlyForSelected(`${shortText} ${legal.slice(0, 600)}`)) {
      skipped.push({ reason: "cuotas-solo-productos-seleccionados", detail: label });
      continue;
    }

    // Emisor: el banco de la fuente; si no hay, la tarjeta (Tarjeta Carrefour, Cuenta Digital); si no, el texto.
    let issuer: string | undefined;
    const bankName = bank?.name ?? "";
    const bankIsProgram = readPrograms(bankName).length > 0;
    if (bank && !isGenericIssuerName(bankName) && !bankIsProgram) {
      issuer = resolveIssuer(bankName);
      if (!issuer) {
        skipped.push({ reason: "emisor-desconocido", detail: `${label} (banco ${bankName})` });
        continue;
      }
      if (bank.image) logoHints[issuer] ??= opts.imageUrl("bank", bank.id, bank.image);
    } else if (card && !isGenericIssuerName(card.name)) {
      issuer = resolveIssuer(card.name);
      if (issuer && card.image) logoHints[issuer] ??= opts.imageUrl("card", card.id, card.image);
    }
    const programs = readPrograms(`${shortText} ${bankName} ${p.isMasClub ? "MAS CLUB" : ""}`);
    const anyMethod = /TODOS LOS MEDIOS DE PAGO|TODAS LAS BILLETERAS/.test(norm(shortText)) || (!!bank && isGenericIssuerName(bankName));
    if (!issuer && !programs.length && !anyMethod) {
      const fromText = resolveIssuer(title);
      if (fromText) issuer = fromText;
      else {
        skipped.push({ reason: "emisor-desconocido", detail: label });
        continue;
      }
    }
    // Mi Carrefour, Mas Club: son programas, no emisores.
    if (issuer === undefined && programs.length) issuer = undefined;

    const flags = opts.flagsToChannels(p);
    let channels = flags.channels;
    let channelEvidence = `flags ${channels.join("+")}`;
    const signal = detectChannels(`${shortText} ${legal}`);
    if (signal && signal.strength === "explicito" && (opts.textOverridesFlags || !channels.length)) {
      if (signal.channels.join() !== channels.join()) channelEvidence = `texto "${signal.match}" (flags decían ${channels.join("+") || "nada"})`;
      channels = signal.channels;
    }

    const caps = readCaps(`${sub} ${title}`);
    const capsLegal = caps.known ? caps : readCaps(legal);
    const legalRange = findDateRange(legal);
    const legalStale = !!legalRange && legalRange.to < validFrom;

    const via = walletIn(`${title} ${sub} ${bankName}`) ?? (issuer === "mercadopago" ? "mercadopago" : issuer === "cuentadni" ? "cuentadni" : undefined);
    drafts.push(
      baseDraft({
        sourceId: opts.sourceId,
        sourceKind: "cadena",
        nativeId: p.id,
        stores: [opts.store],
        formats: flags.formats.length ? flags.formats : undefined,
        channels: channels.length ? channels : null,
        channelEvidence,
        weekdays: weekdaysFrom(p),
        benefit: pct ? { type: "porcentaje", pct } : { type: "cuotas", count: cuotas! },
        issuers: issuer && issuer !== "modo" ? [issuer] : [],
        via,
        how: readHow(`${title} ${sub}`),
        kinds: readKinds(`${title} ${sub}`),
        networks: readNetworks(`${title} ${sub} ${card?.name ?? ""}`),
        tiers: readTiers(`${title} ${sub}`),
        programs,
        validFrom,
        validTo,
        datesFrom: "campo",
        shortText,
        legalText: legal && !legalStale ? legal : undefined,
        legalStale,
        legalUrl: opts.pageUrl,
        structured: { discount_percentage: pct, discounts_amount_installments: cuotas, sub_title: sub, title },
        ...capsFields(capsLegal),
        minPurchase: readMinPurchase(`${sub} ${title}`) ?? (legalStale ? undefined : readMinPurchase(legal)),
        fetchedAt,
      }),
    );
  }
  return { drafts, skipped, rawCount: raw.promos.length, logoHints };
}

export const carrefour: Adapter<CarrefourRaw> = {
  id: "carrefour",
  kind: "cadena",
  url: PAGE_URL,
  async fetch({ http }) {
    const range = { "REST-Range": "resources=0-999" };
    const [promos, banks, cards] = await Promise.all([
      http.json<VtexBankPromo[]>(`${BASE}/api/dataentities/BP/search?_fields=${VTEX_PROMO_FIELDS.join(",")}&_where=active=true`, { headers: range }),
      http.json<Entity[]>(`${BASE}/api/dataentities/FB/search?_fields=id,name,image`, { headers: range }),
      http.json<Entity[]>(`${BASE}/api/dataentities/FC/search?_fields=id,name,image`, { headers: range }),
    ]);
    return { promos, banks, cards };
  },
  parse(raw, { today, fetchedAt }) {
    return parseVtexBankPromos(
      raw,
      {
        sourceId: "carrefour",
        store: "carrefour",
        pageUrl: PAGE_URL,
        textOverridesFlags: false,
        imageUrl: (e, id, file) => carrefourAttachmentUrl(e === "bank" ? "FB" : "FC", id, file),
        flagsToChannels(p) {
          const formats: NonNullable<Promo["formats"]> = [];
          if (p.hyper) formats.push("hiper");
          if (p.market) formats.push("market");
          if (p.express) formats.push("express");
          if (p.maxi) formats.push("maxi");
          const channels: Channel[] = [];
          if (formats.length) channels.push("sucursal");
          if (p.ecommerce) channels.push("online");
          return { channels, formats };
        },
      },
      today,
      fetchedAt,
    );
  },
};

/** URL pública de la imagen de un banco o tarjeta de Master Data (VTEX). */
export function carrefourAttachmentUrl(entity: "FB" | "FC", id: string, file: string): string {
  return `${BASE}/api/dataentities/${entity}/documents/${id}/image/attachments/${encodeURIComponent(file)}`;
}
