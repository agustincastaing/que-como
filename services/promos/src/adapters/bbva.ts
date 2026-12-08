// BBVA: catálogo de beneficios (go.bbva.com.ar) filtrado por supermercados. No publica
// promos propias en el feed: sirve para confirmar el % y el tope de las de MODO.

import type { StoreId } from "../../../../src/lib/types";
import { baseDraft, type Adapter, type Draft, type ParseResult } from "../lib/draft";
import { norm, readPct } from "../lib/text";

const LIST = (page: number) => `https://go.bbva.com.ar/willgo/fgo/API/v3/communications?pager=${page}&tag=supermercados`;
const PAGE_URL = "https://go.bbva.com.ar/beneficios";

export interface BbvaItem {
  id: string;
  cabecera: string;
  subcabecera?: string;
  fechaDesde: string;
  fechaHasta: string;
  diasPromo?: string | null;
  montoTope?: string | null;
  grupoTarjeta?: string;
}

const NAME_STORE: [RegExp, StoreId][] = [
  [/\bCOTO\b/, "coto"],
  [/CARREFOUR/, "carrefour"],
  [/\bDIA\b/, "dia"],
  [/CHANGO ?MAS/, "changomas"],
  [/\bJUMBO\b/, "jumbo"],
  [/\bDISCO\b/, "disco"],
  [/\bVEA\b/, "vea"],
];

export const bbva: Adapter<{ items: BbvaItem[] }> = {
  id: "bbva",
  kind: "banco",
  url: PAGE_URL,
  confirmOnly: true,
  async fetch({ http }) {
    const items: BbvaItem[] = [];
    for (let page = 1; page <= 5; page++) {
      const r = await http.json<{ data?: BbvaItem[] }>(LIST(page));
      if (!r.data?.length) break;
      items.push(...r.data);
      if (r.data.length < 20) break;
    }
    return { items };
  },
  parse(raw, { today, fetchedAt }): ParseResult {
    if (!Array.isArray(raw.items)) throw new Error("BBVA: falta data");
    const drafts: Draft[] = [];
    for (const it of raw.items) {
      if (it.fechaHasta < today) continue;
      const name = norm(it.cabecera);
      const store = NAME_STORE.find(([re]) => re.test(name))?.[1];
      const pct = readPct(it.cabecera);
      if (!store || pct == null) continue;
      const cap = it.montoTope ? Number(it.montoTope) : undefined;
      drafts.push(
        baseDraft({
          sourceId: "bbva",
          sourceKind: "banco",
          nativeId: it.id,
          stores: [store],
          channels: null,
          weekdays: [],
          benefit: { type: "porcentaje", pct },
          issuers: ["bbva"],
          via: /\bMODO\b/.test(name) ? "modo" : undefined,
          validFrom: it.fechaDesde,
          validTo: it.fechaHasta,
          datesFrom: "campo",
          shortText: `${it.cabecera}. ${it.subcabecera ?? ""}`,
          legalUrl: `https://go.bbva.com.ar/fgo/#/beneficio/${it.id}`,
          structured: { montoTope: cap ?? null, cabecera: it.cabecera },
          caps: cap ? [{ amount: cap, period: "mes", per: "persona" }] : [],
          capsKnown: cap != null,
          fetchedAt,
        }),
      );
    }
    return { drafts, skipped: [], rawCount: raw.items.length };
  },
};
