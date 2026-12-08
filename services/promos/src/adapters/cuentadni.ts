// Cuenta DNI (Banco Provincia): beneficios del rubro Supermercados (27) y su legal.
// robots.txt permite todo.

import type { Weekday } from "../../../../src/lib/promos/types";
import type { StoreId } from "../../../../src/lib/types";
import { baseDraft, capsFields, type Adapter, type Draft, type ParseResult, type Skipped } from "../lib/draft";
import { detectChannels, findDateRange, readCaps, readMinPurchase, readPrograms, weekdaysFromPhrase } from "../lib/text";
import { inclusiveEndFromTimestamp, startFromTimestamp } from "../lib/time";

const BASE = "https://www.bancoprovincia.com.ar/cuentadni/Home";
const PAGE_URL = "https://www.bancoprovincia.com.ar/cuentadni/beneficios";

export interface CuentaDniItem {
  id: number;
  titulo: string;
  subtitulo?: string;
  porcentaje: number;
  url?: string;
  titulo_fecha?: string;
  bajada?: string;
  legal?: string;
  fecha_desde?: string;
  fecha_hasta?: string;
}

const URL_STORE: Record<string, StoreId> = {
  coto: "coto",
  carrefour: "carrefour",
  dia: "dia",
  changomas: "changomas",
  jumbo: "jumbo",
  disco: "disco",
  vea: "vea",
};

const ms = (s?: string) => Number(s?.match(/\d+/)?.[0] ?? NaN);

export interface CuentaDniRaw {
  list: CuentaDniItem[];
  details: Record<number, CuentaDniItem>;
}

export const cuentadni: Adapter<CuentaDniRaw> = {
  id: "cuentadni",
  kind: "billetera",
  url: PAGE_URL,
  async fetch({ http, now }) {
    const list = await http.json<CuentaDniItem[]>(`${BASE}/GetBeneficioByRubro?idRubro=27`);
    const details: Record<number, CuentaDniItem> = {};
    for (const it of list) {
      if (!URL_STORE[(it.url ?? "").toLowerCase()] || ms(it.fecha_hasta) < now.getTime() - 86_400_000) continue;
      const d = await http.json<{ Entity?: { Beneficio?: CuentaDniItem } }>(`${BASE}/GetBeneficioData2?idBeneficio=${it.id}`).catch(() => null);
      if (d?.Entity?.Beneficio) details[it.id] = d.Entity.Beneficio;
    }
    return { list, details };
  },
  parse(raw, { today, fetchedAt }): ParseResult {
    if (!Array.isArray(raw.list)) throw new Error("Cuenta DNI: la respuesta no es una lista");
    const drafts: Draft[] = [];
    const skipped: Skipped[] = [];
    for (const it of raw.list) {
      const store = URL_STORE[(it.url ?? "").toLowerCase()];
      if (!store) continue;
      const det = raw.details[it.id] ?? it;
      const legal = det.legal && det.legal !== "supermercados" ? det.legal : "";
      const range = findDateRange(legal);
      const fieldTo = inclusiveEndFromTimestamp(ms(it.fecha_hasta));
      const validTo = range?.to ?? fieldTo;
      const validFrom = range?.from ?? startFromTimestamp(ms(it.fecha_desde));
      if (validTo < today) continue;
      const weekdays = weekdaysFromPhrase(it.titulo_fecha ?? "") as Weekday[];
      const shortText = `${it.porcentaje}% ${it.titulo}. ${det.subtitulo ?? ""} ${it.bajada ?? ""} ${it.titulo_fecha ?? ""}`;
      if (!it.porcentaje || it.porcentaje >= 90) {
        skipped.push({ reason: "beneficio-ilegible", detail: `${it.id} ${it.titulo}` });
        continue;
      }
      const signal = detectChannels(legal);
      const caps = readCaps(`${det.subtitulo ?? ""} ${it.bajada ?? ""}`).known ? readCaps(`${det.subtitulo ?? ""} ${it.bajada ?? ""}`) : readCaps(legal);
      drafts.push(
        baseDraft({
          sourceId: "cuentadni",
          sourceKind: "billetera",
          nativeId: String(it.id),
          stores: [store],
          // Cuenta DNI se paga con Clave DNI o QR en la caja: si el legal no dice otra cosa, es en sucursal.
          channels: signal?.strength === "explicito" ? signal.channels : ["sucursal"],
          channelEvidence: signal ? `legal "${signal.match}"` : "Clave DNI/QR en caja",
          weekdays,
          benefit: { type: "porcentaje", pct: it.porcentaje },
          issuers: ["cuentadni"],
          via: "cuentadni",
          how: "qr",
          kinds: ["dinero-en-cuenta"],
          programs: readPrograms(`${it.titulo} ${det.subtitulo ?? ""} ${legal.slice(0, 300)}`),
          validFrom,
          validTo,
          datesFrom: range ? "legal" : "campo",
          shortText,
          legalText: legal || undefined,
          legalUrl: PAGE_URL,
          structured: { porcentaje: it.porcentaje, bajada: it.bajada ?? null, subtitulo: det.subtitulo ?? null },
          ...capsFields(caps),
          minPurchase: readMinPurchase(`${it.bajada ?? ""} ${legal}`),
          fetchedAt,
        }),
      );
    }
    return { drafts, skipped, rawCount: raw.list.length };
  },
};
