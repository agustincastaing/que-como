// ChangoMás (masonline.com.ar/promociones-bancarias): mismo esquema que Carrefour,
// servido por gdn-services (pese al "private", responde sin auth). Bancos y tarjetas
// en financing-banks / financing-cards. Los flags: market = solo sucursal (MasGO),
// express = presencial y online; el legal manda cuando lo dice explícito.

import type { Channel, Promo } from "../../../../src/lib/promos/types";
import type { Adapter } from "../lib/draft";
import { parseVtexBankPromos, VTEX_PROMO_FIELDS, type CarrefourRaw, type Entity, type VtexBankPromo } from "./carrefour";

const BASE = "https://www.masonline.com.ar";
const PAGE_URL = `${BASE}/promociones-bancarias`;
const FIELDS = [...VTEX_PROMO_FIELDS, "isMasClub"];

const content = (entity: string, fields: string[], where?: string) =>
  `${BASE}/_v/private/gdn-services/content/${entity}?_fields=${fields.join(",")}&_from=0&_to=999${where ? `&_where=${encodeURIComponent(where)}` : ""}`;

export const changomas: Adapter<CarrefourRaw> = {
  id: "changomas",
  kind: "cadena",
  url: PAGE_URL,
  async fetch({ http }) {
    const [promos, banks, cards] = await Promise.all([
      http.json<VtexBankPromo[]>(content("banks-promotions", FIELDS, "active=true")),
      http.json<Entity[]>(content("financing-banks", ["id", "name", "image"])),
      http.json<Entity[]>(content("financing-cards", ["id", "name", "image"])),
    ]);
    return { promos, banks, cards };
  },
  parse(raw, { today, fetchedAt }) {
    return parseVtexBankPromos(
      raw,
      {
        sourceId: "changomas",
        store: "changomas",
        pageUrl: PAGE_URL,
        textOverridesFlags: true,
        imageUrl: (e, id, file) => changomasAttachmentUrl(e === "bank" ? "financing-banks" : "financing-cards", id, file),
        flagsToChannels(p) {
          const formats: NonNullable<Promo["formats"]> = [];
          const channels = new Set<Channel>();
          if (p.market || p.hyper || p.maxi) channels.add("sucursal");
          if (p.express) {
            channels.add("sucursal");
            channels.add("online");
          }
          if (p.ecommerce) channels.add("online");
          return { channels: (["sucursal", "online"] as Channel[]).filter((c) => channels.has(c)), formats };
        },
      },
      today,
      fetchedAt,
    );
  },
};

export function changomasAttachmentUrl(entity: "financing-banks" | "financing-cards", id: string, file: string): string {
  return `${BASE}/_v/gdn-services/attachments/${entity}/${id}/image/${encodeURIComponent(file)}`;
}
