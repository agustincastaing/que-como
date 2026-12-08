// Completa con reglas fijas (regex) lo que la fuente no trae estructurado:
// liquidación, días de devolución, exclusiones y acumulación. Sin modelo.

import type { Draft } from "../lib/draft";
import { readCaps, readExclusions, readMinPurchase, readRefundDays, readSettlement, readStacking } from "../lib/text";

export function enrich(d: Draft): Draft {
  const legal = d.legalText ?? "";
  const all = `${d.shortText} ${legal}`;
  d.settlement ??= readSettlement(d.shortText) ?? readSettlement(legal) ?? "reintegro";
  d.refundWithinDays ??= readRefundDays(all);
  d.excludes ??= readExclusions(all);
  if (d.withStoreOffers == null || d.withStoreOffers === "no-dice") d.withStoreOffers = readStacking(all);
  // El texto corto dice el monto ("Tope de devolución: $15.000") y el legal vigente dice el período
  // ("TOPE DE $15.000 POR MES Y POR CUENTA"): se completa con el legal si el monto coincide.
  if (d.capsKnown && d.capsAssumed && legal && !d.legalStale && d.caps?.length) {
    const fromLegal = readCaps(legal);
    const same = fromLegal.caps.filter((c) => d.caps!.some((x) => x.amount === c.amount));
    if (same.length && !fromLegal.assumed) {
      d.caps = same;
      d.capsAssumed = false;
    }
  }
  if (!d.capsKnown && legal) {
    const c = readCaps(legal);
    if (c.known) {
      d.caps = c.caps;
      d.capsKnown = true;
      d.capsAssumed = c.assumed;
    }
  }
  d.minPurchase ??= readMinPurchase(all);
  d.caps ??= [];
  return d;
}
