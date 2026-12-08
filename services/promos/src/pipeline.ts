// Las etapas puras del pipeline (sin red ni disco), para usarlas desde run.ts y
// desde los tests: parse → enrich → (extract) → validate → merge → feed.

import { type Issuer, type Promo, type PromoFeed, STALE_AFTER_MS } from "../../../src/lib/promos/types";
import { bbva } from "./adapters/bbva";
import { carrefour } from "./adapters/carrefour";
import { cencosud } from "./adapters/cencosud";
import { changomas } from "./adapters/changomas";
import { coto } from "./adapters/coto";
import { cuentadni } from "./adapters/cuentadni";
import { dia } from "./adapters/dia";
import { modo } from "./adapters/modo";
import type { Adapter, Draft } from "./lib/draft";
import { applyExtraction, type Extraction } from "./stages/extract";
import { enrich } from "./stages/enrich";
import { groupDrafts, promoFromGroup, reasonsOf } from "./stages/merge";
import { validateDraft } from "./stages/validate";

// Each adapter reads its own raw shape; `parse` is a method, so an Adapter<CotoRaw> is an Adapter<unknown>.
export const ADAPTERS: Adapter<unknown>[] = [coto, carrefour, dia, cencosud, changomas, modo, cuentadni, bbva];

/** Borradores listos para validar: con las reglas fijas aplicadas. */
export function prepare(drafts: Draft[]): Draft[] {
  return drafts.map(enrich);
}

/** Aplica extracciones (si hay) y la validación dura. */
export function finalize(drafts: Draft[], extractions: Map<Draft, Extraction>, today: string): Draft[] {
  for (const d of drafts) {
    const x = extractions.get(d);
    if (x) applyExtraction(d, x, today);
    d.flags.push(...validateDraft(d, today));
    d.flags = [...new Set(d.flags)];
  }
  return drafts;
}

const CONF_ORDER = { alta: 0, media: 1, baja: 2 } as const;

export function buildPromos(drafts: Draft[], today: string, verifiedAt: string): { promos: Promo[]; reasons: Record<string, string[]> } {
  const reasons: Record<string, string[]> = {};
  const promos: Promo[] = [];
  const seen = new Set<string>();
  for (const g of groupDrafts(drafts.filter((d) => (d.validTo ?? "") >= today))) {
    const p = promoFromGroup(g, today, verifiedAt);
    if (p.validTo < today) continue; // lo vencido no se publica (docs/PROMOS.md §2)
    let id = p.id;
    for (let n = 2; seen.has(id); n++) id = `${p.id}-${n}`;
    seen.add(id);
    p.id = id;
    promos.push(p);
    const r = reasonsOf(g);
    if (r.length) reasons[id] = r;
  }
  promos.sort(
    (a, b) =>
      a.stores[0].localeCompare(b.stores[0]) ||
      CONF_ORDER[a.confidence] - CONF_ORDER[b.confidence] ||
      (b.benefit.type === "porcentaje" ? b.benefit.pct : 0) - (a.benefit.type === "porcentaje" ? a.benefit.pct : 0) ||
      a.id.localeCompare(b.id),
  );
  return { promos, reasons };
}

export function makeFeed(p: { generatedAt: string; promos: Promo[]; issuers: Issuer[]; sources: PromoFeed["sources"] }): PromoFeed {
  return {
    schema: 1,
    generatedAt: p.generatedAt,
    staleAfter: new Date(Date.parse(p.generatedAt) + STALE_AFTER_MS).toISOString(),
    sources: p.sources,
    issuers: p.issuers,
    promos: p.promos,
  };
}
