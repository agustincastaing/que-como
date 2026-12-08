// MODO: una página por promo (modo.com.ar/promos/<slug>, Next.js). Los slugs de los
// súper son mensuales ("coto-noviembre26") y salen del sitemap. robots.txt bloquea
// /api/ pero no /promos/: leemos la página, no la API.

import type { Cap, Channel, InstrumentKind, Weekday } from "../../../../src/lib/promos/types";
import type { StoreId } from "../../../../src/lib/types";
import { baseDraft, type Adapter, type Draft, type ParseResult, type Skipped } from "../lib/draft";
import { issuersIn } from "../lib/issuers";
import { norm, readCaps, readExclusions, readPct, readRefundDays, readStacking, stripHtml } from "../lib/text";
import { addMonths } from "../lib/time";

const SITEMAP = "https://www.modo.com.ar/promos/sitemap-ai.xml";
const PAGE = (slug: string) => `https://www.modo.com.ar/promos/${slug}`;

const MONTH_SLUG = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
/** Prefijo del slug de MODO → cadena. */
const SLUG_STORE: [RegExp, StoreId][] = [
  [/^coto-/, "coto"],
  [/^carrefour-/, "carrefour"],
  [/^changomas-/, "changomas"],
  [/^(?:super)?dia-/, "dia"],
  [/^jumbo-/, "jumbo"],
  [/^disco-/, "disco"],
  [/^vea-/, "vea"],
];

const DAY_LETTER: Record<string, Weekday> = { D: 0, L: 1, M: 2, X: 3, J: 4, V: 5, S: 6 };

interface ModoPromo {
  promotion: {
    card?: { content?: { row?: { text?: string }[] } };
    meta?: { search_tags?: string[] };
    sections?: { tyc?: { contents?: { description?: string }[] } };
    promotion: {
      id: string;
      slug: string;
      name: string;
      description?: string;
      status: string;
      days_of_week: string;
      start_date: string;
      stop_date: string;
      payment_flow: string;
    };
    trigger_params?: {
      apply_to_credit?: boolean;
      apply_to_debit?: boolean;
      min_amount?: number | null;
      cap_transaction?: number | null;
      cap_amount_period?: number | null;
    };
  };
  /** Términos y condiciones (texto plano). */
  tyc: string;
}

/** Junta los pedazos de `self.__next_f.push([1,"…"])` en el texto del flight de React. */
export function nextFlight(html: string): string {
  let out = "";
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)) out += JSON.parse(`"${m[1]}"`);
  return out;
}

/** Saca del flight el objeto de la promo (el que termina en `"slug":"<slug>"}`) y su legal. */
function modoPromoFromHtml(html: string, slug: string): ModoPromo | null {
  const fl = nextFlight(html);
  const tail = `"slug":"${slug}"}`;
  const end = fl.indexOf(tail);
  if (end < 0) return null;
  let depth = 0;
  let k = end + tail.length - 1;
  for (; k >= 0; k--) {
    const ch = fl[k];
    if (ch === "}") depth++;
    else if (ch === "{" && --depth === 0) break;
  }
  const obj = JSON.parse(fl.slice(k, end + tail.length)) as { promotion: ModoPromo["promotion"] };
  const ref = obj.promotion.sections?.tyc?.contents?.[0]?.description ?? "";
  let tyc = ref;
  const refMatch = ref.match(/^\$(\w+)$/);
  if (refMatch) {
    // El legal viene como texto aparte: "<id>:T<largo hex>,<texto>".
    const m = fl.match(new RegExp(`(?:^|\\n)${refMatch[1]}:T([0-9a-f]+),`));
    if (m && m.index != null) {
      const start = m.index + m[0].length;
      const bytes = parseInt(m[1], 16);
      // El largo está en bytes UTF-8.
      const buf = Buffer.from(fl.slice(start, start + bytes + 64), "utf8").subarray(0, bytes);
      tyc = buf.toString("utf8");
    }
  }
  return { promotion: obj.promotion, tyc: stripHtml(tyc) };
}

/** Slugs de súper del mes en curso (y del que viene, si ya están). */
function storeSlugs(sitemapXml: string, today: string): { slug: string; store: StoreId }[] {
  const months = [today, addMonths(today.slice(0, 7) + "-01", 1)].map((d) => `${MONTH_SLUG[Number(d.slice(5, 7)) - 1]}${d.slice(2, 4)}`);
  const out: { slug: string; store: StoreId }[] = [];
  for (const m of sitemapXml.matchAll(/<loc>https?:\/\/(?:www\.)?modo\.com\.ar\/promos\/([^<]+)<\/loc>/g)) {
    const slug = m[1].trim();
    const store = SLUG_STORE.find(([re]) => re.test(slug))?.[1];
    if (!store) continue;
    if (!months.some((mm) => slug.endsWith(`-${mm}`) || slug.includes(`-${mm}-`))) continue;
    out.push({ slug, store });
  }
  return out;
}

/** Tramo de los bancos adheridos del legal de MODO. */
function adheredSegment(tyc: string): string {
  const t = norm(tyc);
  const i = t.search(/(?:ENTIDADES|BANCOS) (?:ADHERIDAS|ADHERIDOS|PARTICIPANTES)/);
  return i < 0 ? "" : t.slice(i, i + 1500);
}

export interface ModoRaw {
  pages: { slug: string; store: StoreId; html: string }[];
}

export const modo: Adapter<ModoRaw> = {
  id: "modo",
  kind: "billetera",
  url: "https://www.modo.com.ar/promos",
  async fetch({ http, today }) {
    const xml = await http.text(SITEMAP);
    const slugs = storeSlugs(xml, today);
    const pages: ModoRaw["pages"] = [];
    for (const s of slugs) pages.push({ ...s, html: await http.text(PAGE(s.slug)) });
    return { pages };
  },
  parse(raw, { today, fetchedAt }): ParseResult {
    const drafts: Draft[] = [];
    const skipped: Skipped[] = [];
    for (const { slug, store, html } of raw.pages) {
      const parsed = modoPromoFromHtml(html, slug);
      if (!parsed) {
        skipped.push({ reason: "pagina-sin-promo", detail: slug });
        continue;
      }
      const { promotion: o, tyc } = parsed;
      const p = o.promotion;
      if (p.status !== "active" || p.stop_date < today) continue;
      const rowText = (o.card?.content?.row ?? []).map((r) => r.text ?? "").join(" ");
      const pct = readPct(p.name) ?? readPct(rowText);
      if (pct == null) {
        skipped.push({ reason: "beneficio-ilegible", detail: slug });
        continue;
      }
      const flows = p.payment_flow.split(",").map((f) => f.trim());
      const channels: Channel[] = [];
      if (flows.some((f) => f.startsWith("instore"))) channels.push("sucursal");
      if (flows.includes("online")) channels.push("online");
      const weekdays = [...new Set([...p.days_of_week].map((l) => DAY_LETTER[l]).filter((d) => d != null))].sort() as Weekday[];

      const t = o.trigger_params ?? {};
      const fromText = readCaps(tyc);
      const caps: Cap[] = [];
      let assumed = false;
      for (const [amount, fallback] of [
        [t.cap_transaction, "compra"],
        [t.cap_amount_period, null],
      ] as [number | null | undefined, Cap["period"] | null][]) {
        if (!amount) continue;
        const same = fromText.caps.find((c) => c.amount === amount);
        if (same) caps.push(same);
        else {
          caps.push({ amount, period: fallback ?? "vigencia", per: "persona" });
          assumed = true;
        }
      }
      // cap 0 y "sin tope" en el legal: sin tope. Cap 0 y el legal con tope: se usa el del legal.
      const capsKnown = caps.length > 0 || fromText.known;
      const finalCaps = caps.length ? caps : fromText.caps;

      const kinds: InstrumentKind[] = [];
      if (t.apply_to_credit) kinds.push("credito");
      if (t.apply_to_debit) kinds.push("debito");
      if (/PREPAGA/.test(norm(tyc))) kinds.push("prepaga");
      const adhered = issuersIn(adheredSegment(tyc));

      drafts.push(
        baseDraft({
          sourceId: "modo",
          sourceKind: "billetera",
          nativeId: `${slug}`,
          stores: [store],
          channels: channels.length ? channels : null,
          channelEvidence: `payment_flow ${p.payment_flow}`,
          weekdays,
          benefit: { type: "porcentaje", pct },
          issuers: adhered.length >= 3 ? adhered : [],
          via: "modo",
          how: flows.every((f) => f === "instore_nfc") ? "nfc" : "qr",
          kinds,
          validFrom: p.start_date,
          validTo: p.stop_date,
          datesFrom: "campo",
          shortText: `${p.name}. ${rowText}. ${(o.meta?.search_tags ?? []).join(" ")}`,
          legalText: tyc,
          legalUrl: PAGE(slug),
          structured: { pct, min_amount: t.min_amount ?? null, cap_transaction: t.cap_transaction ?? null, cap_amount_period: t.cap_amount_period ?? null },
          caps: finalCaps,
          capsKnown,
          capsAssumed: assumed || (!caps.length && fromText.assumed),
          minPurchase: t.min_amount ? t.min_amount : undefined,
          settlement: "reintegro",
          refundWithinDays: readRefundDays(tyc),
          excludes: readExclusions(tyc),
          withStoreOffers: readStacking(tyc),
          fetchedAt,
        }),
      );
    }
    return { drafts, skipped, rawCount: raw.pages.length };
  },
};
