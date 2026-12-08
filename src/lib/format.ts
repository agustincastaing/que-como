import { addDays, dayDate, WEEKDAY_NAMES } from "./calendar";

const ars = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });

const nf = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 });
/** "1,5", "12": up to one decimal. */
export const formatNumber = (n: number) => nf.format(n);

export function formatArs(n: number): string {
  return ars.format(Math.round(n));
}

export function formatQty(qty: number, unit: "g" | "ml" | "u"): string {
  // Round away float noise first: 1.6 × 1.5 is 2.4000000000000004, which must not show as 2.5.
  // Spanish decimals: "1,5 u", never "1.5 u".
  if (unit === "u") return `${(Math.ceil(Math.round(qty * 1e6) / 1e5) / 10).toLocaleString("es-AR", { maximumFractionDigits: 1 })} u`;
  if (qty >= 1000) return `${(qty / 1000).toLocaleString("es-AR", { maximumFractionDigits: 2 })} ${unit === "g" ? "kg" : "L"}`;
  return `${Math.round(qty)} ${unit}`;
}

export function dayLabel(startDate: string, day: number): { name: string; date: string } {
  const d = dayDate(addDays(startDate, day));
  return {
    name: WEEKDAY_NAMES[d.getDay()],
    date: d.toLocaleDateString("es-AR", { day: "numeric", month: "short" }),
  };
}

/** "45 min", "2 h", "1 h 30 min". */
export function formatMinutes(m: number) {
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}
