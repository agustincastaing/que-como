// Reglas duras (docs/PROMOS.md §2). Nada se borra:
// lo que no pasa queda con un motivo en `flags` y sale con confianza "baja".

import type { Draft } from "../lib/draft";
import { appearsLiterally, weekdaysInLegal } from "../lib/text";
import { addMonths, isIsoDate } from "../lib/time";

function evidenceOf(d: Draft): string {
  const structured = Object.entries(d.structured)
    .filter(([, v]) => v != null)
    .map(([k, v]) => `${k}: ${v}`)
    .join(" | ");
  return `${d.shortText} ${d.legalText ?? ""} ${structured}`;
}

export function validateDraft(d: Draft, today: string): string[] {
  const flags: string[] = [];
  const ev = evidenceOf(d);

  if (d.benefit.type === "porcentaje") {
    if (!(d.benefit.pct > 0 && d.benefit.pct <= 80)) flags.push(`%: ${d.benefit.pct} fuera de rango`);
    if (!appearsLiterally(d.benefit.pct, ev)) flags.push(`%: ${d.benefit.pct} no está literal en la fuente`);
  } else if (d.benefit.type === "cuotas") {
    if (!(d.benefit.count >= 2 && d.benefit.count <= 36)) flags.push(`cuotas: ${d.benefit.count} fuera de rango`);
    if (!appearsLiterally(d.benefit.count, ev)) flags.push(`cuotas: ${d.benefit.count} no está literal en la fuente`);
  } else if (!appearsLiterally(d.benefit.amount, ev)) flags.push(`monto: ${d.benefit.amount} no está literal`);

  for (const c of d.caps ?? []) {
    if (!appearsLiterally(c.amount, ev)) flags.push(`tope: ${c.amount} no está literal en la fuente`);
  }
  if (d.minPurchase != null && !appearsLiterally(d.minPurchase, ev)) flags.push(`mínimo: ${d.minPurchase} no está literal en la fuente`);

  if (!isIsoDate(d.validFrom) || !isIsoDate(d.validTo)) flags.push(`fechas: inválidas (${d.validFrom} → ${d.validTo})`);
  else {
    if (d.validFrom > d.validTo) flags.push(`fechas: desde ${d.validFrom} es posterior a hasta ${d.validTo}`);
    if (d.validTo > addMonths(today, 6)) flags.push(`fechas: vence el ${d.validTo}, más de 6 meses`);
    if (d.validFrom > addMonths(today, 2)) flags.push(`fechas: empieza el ${d.validFrom}, muy adelante`);
  }

  if (d.legalText && !d.legalStale && d.weekdays.length) {
    const legalDays = weekdaysInLegal(d.legalText);
    if (legalDays.length && !legalDays.some((w) => d.weekdays.includes(w))) {
      flags.push(`días: la fuente dice ${d.weekdays.join(",")} y el legal nombra ${legalDays.join(",")}`);
    }
  }
  if (!d.channels?.length) flags.push("canal: la fuente no dice si es en sucursal u online");
  return flags;
}
