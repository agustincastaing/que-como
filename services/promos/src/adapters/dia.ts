// Día: el JSON de las tarjetas viene adentro del HTML de la página de medios de pago
// (bloque `landing-medios-pago`, componente diaio.custom-bank-promotions). El % y el tope
// solo están en el texto (`terms`), y la vigencia también.

import type { Channel } from "../../../../src/lib/promos/types";
import { baseDraft, capsFields, skipUnsupported, type Adapter, type Draft, type ParseResult, type Skipped } from "../lib/draft";
import { isGenericIssuerName, resolveIssuer, walletIn } from "../lib/issuers";
import {
  detectChannels,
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
  weekdaysFrom,
} from "../lib/text";

const PAGE_URL = "https://diaonline.supermercadosdia.com.ar/medios-de-pago-y-promociones";

export interface DiaCard {
  __editorItemTitle?: string;
  active?: boolean;
  daysToShow?: Partial<Record<"monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday" | "sunday" | "all", boolean>>;
  availableOn?: { online?: boolean; store?: boolean };
  associatedBanks?: { __editorItemTitle?: string }[];
  terms?: string;
}

/** Saca las tarjetas del HTML: el `<script>` con el JSON de bloques de la página. */
export function diaCardsFromHtml(html: string): DiaCard[] {
  const out: DiaCard[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<script>(\{"store\.custom#[\s\S]*?)<\/script>/g)) {
    let blob: unknown;
    try {
      blob = JSON.parse(m[1]);
    } catch {
      continue;
    }
    walk(blob, (x) => {
      if (typeof x.__editorItemTitle === "string" && ("terms" in x || "daysToShow" in x)) {
        const card = x as DiaCard;
        const key = `${card.__editorItemTitle}|${(card.terms ?? "").slice(0, 300)}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push(card);
        }
        return true;
      }
      return false;
    });
  }
  return out;
}

function walk(x: unknown, visit: (o: Record<string, unknown>) => boolean): void {
  if (Array.isArray(x)) x.forEach((v) => walk(v, visit));
  else if (x && typeof x === "object") {
    if (visit(x as Record<string, unknown>)) return;
    Object.values(x).forEach((v) => walk(v, visit));
  }
}

export const dia: Adapter<string> = {
  id: "dia",
  kind: "cadena",
  url: PAGE_URL,
  fetch: ({ http }) => http.text(PAGE_URL),
  parse(html, { today, fetchedAt }): ParseResult {
    const cards = diaCardsFromHtml(html);
    if (!cards.length) throw new Error("Día: no encontré las tarjetas en el HTML (¿cambió el bloque landing-medios-pago?)");
    const drafts: Draft[] = [];
    const skipped: Skipped[] = [];
    cards.forEach((c, i) => {
      const title = (c.__editorItemTitle ?? "").trim();
      const terms = c.terms ?? "";
      const label = `${i} ${title}`;
      if (c.active === false) return;
      const range = findDateRange(terms);
      if (!range) {
        skipped.push({ reason: "sin-vigencia-en-el-legal", detail: label });
        return;
      }
      if (range.to < today) return; // legal viejo que sigue marcado como activo
      if (skipUnsupported(`${title} ${terms.slice(0, 400)}`, label, skipped)) return;
      const head = norm(terms).slice(0, 700);
      const cuotasTitle = norm(title).match(/(\d{1,2}) ?CSI\b/);
      const cuotas = cuotasTitle ? Number(cuotasTitle[1]) : /CUOTAS SIN INTERES/.test(head) && !readPct(title) ? readInstallments(head) : undefined;
      const body = norm(terms);
      const pct =
        cuotas == null
          ? readPct(title) ??
            readPct(body.match(/\d{1,2}\s?% (?:\([A-Z ]+\) )?DE (?:AHORRO|DESCUENTO|REINTEGRO|BONIFICACION)/)?.[0] ?? "") ??
            readPct(body.match(/(?:REINTEGRO|DESCUENTO|AHORRO|BONIFICACION) (?:DEL? )?\d{1,2}\s?%/)?.[0] ?? "")
          : undefined;
      if (cuotas != null && installmentsOnlyForSelected(head)) {
        skipped.push({ reason: "cuotas-solo-productos-seleccionados", detail: label });
        return;
      }
      if (pct == null && cuotas == null) {
        skipped.push({ reason: "beneficio-ilegible", detail: label });
        return;
      }
      const bankNames = (c.associatedBanks ?? []).map((b) => b.__editorItemTitle ?? "").filter(Boolean);
      const named = bankNames.find((n) => !isGenericIssuerName(n));
      let issuer = resolveIssuer(named) ?? resolveIssuer(title);
      const via = walletIn(`${title} ${head.slice(0, 300)}`);
      const programs = readPrograms(`${title} ${head}`);
      if (issuer === "modo") issuer = undefined;
      if (!issuer && !via && !programs.length) {
        skipped.push({ reason: "emisor-desconocido", detail: label });
        return;
      }

      const flags: Channel[] = [];
      if (c.availableOn?.store) flags.push("sucursal");
      if (c.availableOn?.online) flags.push("online");
      let channels: Channel[] | null = flags.length ? flags : null;
      let channelEvidence = `availableOn ${flags.join("+") || "vacío"}`;
      const signal = detectChannels(terms);
      if (signal?.strength === "explicito" && signal.channels.join() !== flags.join()) {
        channels = signal.channels;
        channelEvidence = `legal "${signal.match}" (availableOn decía ${flags.join("+") || "nada"})`;
      }

      const caps = readCaps(terms);
      drafts.push(
        baseDraft({
          sourceId: "dia",
          sourceKind: "cadena",
          nativeId: `${title}|${range.from}`.toLowerCase().replace(/[^a-z0-9|-]+/g, "-"),
          stores: ["dia"],
          channels,
          channelEvidence,
          weekdays: weekdaysFrom(c.daysToShow),
          benefit: cuotas != null ? { type: "cuotas", count: cuotas } : { type: "porcentaje", pct: pct! },
          issuers: issuer ? [issuer] : [],
          via,
          how: readHow(head),
          kinds: readKinds(head.slice(0, 500)),
          networks: readNetworks(head.slice(0, 500)),
          tiers: readTiers(`${title} ${head.slice(0, 300)}`),
          programs,
          validFrom: range.from,
          validTo: range.to,
          datesFrom: "legal",
          shortText: title,
          legalText: terms,
          legalUrl: PAGE_URL,
          structured: { title },
          ...capsFields(caps),
          minPurchase: readMinPurchase(terms),
          fetchedAt,
        }),
      );
    });
    return { drafts, skipped, rawCount: cards.length };
  },
};
