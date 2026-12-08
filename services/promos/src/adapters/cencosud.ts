// Cencosud (Jumbo, Disco, Vea): un documento de Master Data con un string JSON de
// todas las promos de las tres cadenas. Cada una dice en qué sitios aplica (`websites`).

import type { Channel, InstrumentKind, Weekday } from "../../../../src/lib/promos/types";
import type { StoreId } from "../../../../src/lib/types";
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
} from "../lib/text";
import { inclusiveEndFromTimestamp, startFromTimestamp } from "../lib/time";

const DOC_URL = "https://www.jumbo.com.ar/api/dataentities/JN/documents/bankDiscount?_fields=value,id&an=jumboargentina";

export interface CencosudPromo {
  banks: { name: string; image?: string | null }[];
  dateStart: string;
  dateEnd: string;
  days: string[];
  discount: string;
  discountText?: string;
  info?: string;
  installmentsText?: string;
  legals?: string;
  paymentMethod?: Record<string, { type: string }>;
  websites: string[];
  stores?: unknown[];
  excludedStores?: unknown[];
  isExclusive?: boolean;
}

const SITE_TO_STORE: Record<string, StoreId> = {
  jumboargentina: "jumbo",
  jumboargentinaio: "jumbo",
  discoargentina: "disco",
  veaargentina: "vea",
};

const PAGES: Record<string, string> = {
  jumbo: "https://www.jumbo.com.ar/descuentos-del-dia",
  disco: "https://www.disco.com.ar/descuentos-del-dia",
  vea: "https://www.vea.com.ar/descuentos-del-dia",
};

export const cencosud: Adapter<{ value: string }> = {
  id: "cencosud",
  kind: "cadena",
  url: PAGES.jumbo,
  fetch: ({ http }) => http.json<{ value: string }>(DOC_URL),
  parse(raw, { today, fetchedAt }): ParseResult {
    if (typeof raw?.value !== "string") throw new Error("Cencosud: falta `value` en bankDiscount");
    const list = JSON.parse(raw.value) as CencosudPromo[];
    if (!Array.isArray(list)) throw new Error("Cencosud: `value` no es una lista");
    const drafts: Draft[] = [];
    const skipped: Skipped[] = [];
    const logoHints: Record<string, string> = {};

    list.forEach((p, i) => {
      const validTo = inclusiveEndFromTimestamp(Number(p.dateEnd) * 1000);
      if (validTo < today) return;
      const validFrom = startFromTimestamp(Number(p.dateStart) * 1000);
      const bankName = (p.banks ?? []).map((b) => b.name.trim()).join(" / ");
      const info = (p.info ?? "").replace(/\r\n/g, " ");
      const legals = p.legals ?? "";
      const shortText = `${p.discount} ${p.discountText ?? ""} ${bankName}. ${info} ${p.installmentsText ?? ""}`;
      const label = `${i} ${p.discount}${p.discountText ?? ""} ${bankName}`;
      const stores = [...new Set(p.websites.map((w) => SITE_TO_STORE[w]).filter(Boolean))];
      if (!stores.length) return;

      if (skipUnsupported(`${bankName} ${info} ${legals.slice(0, 300)}`, label, skipped)) return;
      if (Array.isArray(p.stores) && p.stores.length) {
        skipped.push({ reason: "solo-algunas-sucursales", detail: label });
        return;
      }
      const amount = Number(p.discount);
      const dt = norm(p.discountText);
      const isCuotas = /CUOTAS/.test(dt);
      if (/\$|MIL/.test(dt) || !Number.isFinite(amount) || amount <= 0) {
        skipped.push({ reason: "beneficio-ilegible", detail: label });
        return;
      }
      if (isCuotas && installmentsOnlyForSelected(`${info} ${legals.slice(0, 600)}`)) {
        skipped.push({ reason: "cuotas-solo-productos-seleccionados", detail: label });
        return;
      }
      if (!isCuotas && (amount > 80 || Math.round(amount) !== amount)) {
        // "24.99" de Naranja X es un 25 % con otra forma de cargarlo; mejor no publicarlo que adivinar.
        skipped.push({ reason: "beneficio-ilegible", detail: label });
        return;
      }

      const named = (p.banks ?? []).map((b) => b.name.trim()).find((n) => !isGenericIssuerName(n));
      let issuer = named ? resolveIssuer(named) : undefined;
      // Solo el banco y el comienzo del texto: más abajo suele haber otra promo ("5 % extra con MODO BNA+").
      const via = walletIn(bankName) ?? walletIn(info.slice(0, 160));
      const programs = readPrograms(`${bankName} ${info}`);
      if (issuer === "modo") issuer = undefined;
      if (named && !issuer && via !== "modo") {
        skipped.push({ reason: "emisor-desconocido", detail: `${label} (${named})` });
        return;
      }
      for (const b of p.banks ?? []) {
        const id = resolveIssuer(b.name);
        if (id && b.image) logoHints[id] ??= b.image;
      }

      const signal = detectChannels(`${info} ${legals}`);
      const channels: Channel[] | null = signal ? signal.channels : null;

      const kinds = new Set<InstrumentKind>(readKinds(`${info} ${p.installmentsText ?? ""}`));
      for (const k of Object.keys(p.paymentMethod ?? {})) {
        if (/cr[eé]dito/i.test(k)) kinds.add("credito");
        if (/d[eé]bito/i.test(k)) kinds.add("debito");
      }
      const legalRange = findDateRange(legals);
      const legalStale = !!legalRange && legalRange.to < today;
      const caps = readCaps(info).known ? readCaps(info) : readCaps(legalStale ? "" : legals);
      const days = [...new Set(p.days.map((d) => (Number(d) % 7) as Weekday))].sort();
      for (const store of stores) {
        drafts.push(
          baseDraft({
            sourceId: "cencosud",
            sourceKind: "cadena",
            nativeId: `${i}-${p.dateStart}-${bankName}-${p.discount}`.toLowerCase().replace(/[^a-z0-9-]+/g, "-") + `-${store}`,
            stores: [store],
            channels,
            channelEvidence: signal ? `texto "${signal.match}"` : "sin dato",
            weekdays: days.length === 7 ? [] : days,
            benefit: isCuotas ? { type: "cuotas", count: Math.round(amount) } : { type: "porcentaje", pct: amount },
            issuers: issuer ? [issuer] : [],
            via,
            how: readHow(info),
            kinds: [...kinds],
            networks: readNetworks(`${bankName} ${info}`),
            tiers: readTiers(info),
            programs,
            validFrom,
            validTo,
            datesFrom: "campo",
            shortText,
            legalText: legalStale ? undefined : legals,
            legalStale,
            legalUrl: PAGES[store],
            structured: { discount: amount, discountText: p.discountText, info },
            ...capsFields(caps),
            minPurchase: readMinPurchase(info) ?? (legalStale ? undefined : readMinPurchase(legals)),
            fetchedAt,
          }),
        );
      }
    });
    return { drafts, skipped, rawCount: list.length, logoHints };
  },
};
