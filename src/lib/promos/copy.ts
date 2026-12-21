// Words for promos: days, payment methods, caps, savings, "verificado el…".
// Pure. Rioplatense, short, never "!". Reintegros are "te devuelven", never
// "pagás menos": the store charges the full total.

import { formatArs } from "../format";
import { shortStoreName } from "../store-meta";
import { storeInfo } from "../stores";
import type { StoreId } from "../types";
import { addDays, dayDate, daysBetween, MONTH_NAMES, MONTH_SHORT, pad2, promoDay, WEEKDAY_SHORT, WEEKDAY_WORDS } from "../calendar";
import type { Headline, Option, PromoSummary, QuietPick, Risk, StorePromos } from "./engine";
import type { PromoReminder } from "./local";
import type { Match } from "./match";
import type { Cap, ExclusionTag, Issuer, Promo } from "./types";

export const cap1 = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const and = (words: string[]) => (words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} y ${words[words.length - 1]}`);

/** "martes" */
export const weekdayWord = (day: string) => WEEKDAY_WORDS[dayDate(day).getDay()];
/** "mar" */
export const weekdayShortWord = (day: string) => WEEKDAY_SHORT[dayDate(day).getDay()];
/** "martes 3" */
export const dayWithDate = (day: string) => `${weekdayWord(day)} ${dayDate(day).getDate()}`;
/** "martes 3 de noviembre" */
export const dayLong = (day: string) => `${dayWithDate(day)} de ${MONTH_NAMES[dayDate(day).getMonth()]}`;

/** "hoy", "mañana", "el martes" (inside a sentence). */
export function dayRef(day: string, today: string) {
  const n = daysBetween(today, day);
  if (n === 0) return "hoy";
  if (n === 1) return "mañana";
  return `el ${weekdayWord(day)}`;
}

/** "Coto", "Día". */
export const storeShort = (store: StoreId) => shortStoreName(storeInfo(store).name);
export const storeName = (store: StoreId) => storeInfo(store).name;

function issuerName(id: string, issuers: ReadonlyMap<string, Issuer>) {
  return issuers.get(id)?.name ?? cap1(id.replace(/-/g, " "));
}

/** Short bank names read better inside a sentence ("desde Galicia", not "desde Banco Galicia"). */
function issuerShortName(id: string, issuers: ReadonlyMap<string, Issuer>) {
  return issuerName(id, issuers).replace(/^Banco (de (la )?)?/, "");
}

const NETWORK: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", amex: "Amex", cabal: "Cabal", naranja: "Naranja" };

/** What card it is: "débito", "crédito Visa", "tarjeta". */
function cardWord(m: Match["method"]) {
  if (m.kind === "debito") return m.network ? `débito ${NETWORK[m.network]}` : "débito";
  if (m.kind === "credito") return m.network ? `crédito ${NETWORK[m.network]}` : "crédito";
  if (m.kind === "prepaga") return "prepaga";
  return "tarjeta";
}

/** "con MODO desde Galicia", "con Mercado Pago", "con tu débito de BNA", "con la Tarjeta Carrefour". */
export function methodPhrase(match: Match, issuers: ReadonlyMap<string, Issuer>) {
  const m = match.method;
  if (m.id.startsWith("wallet:")) return `con ${issuerName(m.issuer, issuers)}`;
  const bank = issuerShortName(m.issuer, issuers);
  if (match.via) {
    const via = issuerName(match.via, issuers);
    return via === bank ? `con ${via}` : `con ${via} desde ${bank}`;
  }
  if (issuers.get(m.issuer)?.kind === "tarjeta-de-tienda") return `con la ${issuerName(m.issuer, issuers)}`;
  if (m.kind === "no-se") return `con ${bank}`;
  return `con tu ${cardWord(m)} de ${bank}`;
}

/** The app or bank a promo is "with", for titles: "MODO", "Mercado Pago", "Galicia". */
export function payWith(match: Match, issuers: ReadonlyMap<string, Issuer>) {
  if (match.via) return issuerName(match.via, issuers);
  return issuerShortName(match.method.issuer, issuers);
}

/** "25 %", "$ 5.000", "6 cuotas". */
export function benefitShort(promo: Pick<Promo, "benefit">) {
  const b = promo.benefit;
  if (b.type === "porcentaje") return `${b.pct} %`;
  if (b.type === "monto-fijo") return formatArs(b.amount);
  return `${b.count} cuotas sin interés`;
}

const PERIOD: Record<Cap["period"], string> = { compra: "por compra", dia: "por día", semana: "por semana", mes: "por mes", vigencia: "en toda la promo" };
const PER: Record<Cap["per"], string> = { persona: "por persona", cuenta: "por cuenta", tarjeta: "por tarjeta", banco: "por banco", cuit: "por persona" };

/** "tope $ 7.500 por mes" / "tope $ 20.000 por mes y por banco". */
function capPhrase(cap: Cap) {
  const per = cap.per === "persona" || cap.per === "cuit" ? "" : ` y ${PER[cap.per]}`;
  return `tope ${formatArs(cap.amount)} ${PERIOD[cap.period]}${cap.period === "compra" ? "" : per}`;
}

export function capsPhrase(promo: Pick<Promo, "caps">) {
  return promo.caps.length ? promo.caps.map(capPhrase).join(" y ") : "sin tope";
}

/** "Martes", "Viernes y sábado", "Todos los días", "Lunes 2, 9 y 16". */
export function weekdaysPhrase(promo: Pick<Promo, "weekdays" | "dates">) {
  if (promo.dates?.length) {
    const ds = promo.dates.map((d) => dayDate(d));
    const sameWeekday = ds.every((d) => d.getDay() === ds[0].getDay());
    // Across a month change the month goes with each day ("Lunes 30 nov y 7 dic"), never "Lunes 30 y 7".
    const months = new Set(ds.map((d) => d.getMonth())).size > 1;
    const nums = and(ds.map((d) => (months ? `${d.getDate()} ${MONTH_SHORT[d.getMonth()]}` : String(d.getDate()))));
    return sameWeekday ? `${cap1(WEEKDAY_WORDS[ds[0].getDay()])} ${nums}` : `El ${nums}`;
  }
  if (!promo.weekdays.length || promo.weekdays.length === 7) return "Todos los días";
  // Week order from Monday, the way people say it.
  const order = [1, 2, 3, 4, 5, 6, 0];
  return cap1(and(order.filter((d) => promo.weekdays.includes(d as never)).map((d) => WEEKDAY_WORDS[d])));
}

/** "Martes 25 % con MODO · desde $ 100.000" (the store step). */
export function storeLine(promo: Promo, match: Match, issuers: ReadonlyMap<string, Issuer>) {
  const min = promo.minPurchase ? ` · desde ${formatArs(promo.minPurchase)}` : "";
  return `${weekdaysPhrase(promo)} ${benefitShort(promo)} con ${payWith(match, issuers)}${min}`;
}

/**
 * The payment step's counter, over the same set the store step shows:
 * "3 promos esta semana en Carrefour y ChangoMás", "… en 4 súper".
 */
export function promoCountLine(summary: PromoSummary, stale = false) {
  const { total, stores } = summary;
  if (total === 0) return "Todavía ninguna promo online para lo que marcaste";
  const where = stores.length <= 2 ? and(stores.map((x) => storeShort(x.store))) : `${stores.length} súper`;
  return `${total === 1 ? "1 promo" : `${total} promos`} esta semana en ${where}${stale ? ", a confirmar" : ""}`;
}

/**
 * Under a store in the store step: its best promo and, when it has more, how
 * many ("Jueves 10 % con Galicia · y 1 más"), so the cards add up to the
 * counter. `promo` is the green part; `rest` starts with " · ".
 */
export function storePromoLine(sp: StorePromos, issuers: ReadonlyMap<string, Issuer>, stale = false): { text: string; promo: string; rest: string } {
  const { promo: p, match } = sp.best;
  const [promo, ...rest] = storeLine(p, match, issuers).split(" · ");
  const more = sp.count > 1 ? [`y ${sp.count - 1} más`] : [];
  const tail = [...rest, ...(match.conditional ? [match.conditional] : []), ...more, ...(stale ? ["a confirmar"] : [])].map((t) => ` · ${t}`).join("");
  return { text: promo + tail, promo, rest: tail };
}

/** The same promo for a narrow tile: "20 % con MODO" and, under it, "vie y sáb". The conditions go in storePromoLine. */
export function storePromoTile(sp: StorePromos, issuers: ReadonlyMap<string, Issuer>): { benefit: string; days: string } {
  const { promo, match } = sp.best;
  const days = weekdaysPhrase(promo).toLowerCase().replace(/(lunes|martes|miércoles|jueves|viernes|sábado|domingo)/g, (d) => d.slice(0, 3));
  return { benefit: `${benefitShort(promo)} con ${payWith(match, issuers)}`, days };
}

const lower1 = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** "En Carrefour: jueves 10 % con Galicia · desde $ 50.000 · si tenés crédito Visa": the store step's pieces in a sentence. */
function promoAt(store: StoreId, promo: Promo, match: Match, issuers: ReadonlyMap<string, Issuer>) {
  return `En ${storeShort(store)}: ${lower1(storeLine(promo, match, issuers))}${match.conditional ? ` · ${match.conditional}` : ""}`;
}

/**
 * The best-day card when nothing counts for this cart with a figure: one quiet
 * line, no apology, never "no hay" while there is one. `link` is what the link
 * beside it says.
 */
export function quietLine(pick: QuietPick, issuers: ReadonlyMap<string, Issuer>, today: string): { text: string; link: "Sumarlo" | "Mis medios" } {
  const medios = (text: string) => ({ text, link: "Mis medios" as const });
  switch (pick.kind) {
    case "minimo":
      // One sentence, no «·» to hang when it wraps; the minimum itself is implied by what's missing to reach it.
      return medios(
        `En ${storeShort(pick.store)}, ${lower1(storeLine(pick.promo, pick.match, issuers).split(" · ")[0])}${pick.match.conditional ? `, ${pick.match.conditional}` : ""}: te faltan ${formatArs(pick.shortBy)} para el mínimo.`,
      );
    case "sin-precio":
      return medios(`${promoAt(pick.store, pick.promo, pick.match, issuers)}.`);
    case "proxima":
      return medios(`${promoAt(pick.store, pick.promo, pick.match, issuers)} · te sirve para la próxima compra.`);
    case "mas-caro":
      return medios(`${promoAt(pick.store, pick.promo, pick.match, issuers)} · igual te sale más que en ${storeShort(pick.own)}.`);
    case "app": {
      const app = issuers.get(pick.via)?.name ?? pick.via;
      return { text: `${cap1(dayRef(pick.day, today))}, ${storeShort(pick.store)} tiene ${benefitShort(pick.promo)} con ${app}. ¿Tenés ${app}?`, link: "Sumarlo" };
    }
    case "nada": {
      const until = `hasta ${dayRef(pick.until, today)}`;
      const d = dayDate(today);
      return medios(
        d.getDate() <= 3
          ? `Las promos de ${MONTH_NAMES[d.getMonth()]} se están publicando: ${until}, ninguna online para tus medios en estos súper.`
          : `${cap1(until)} no hay promos online para tus medios en estos súper.`,
      );
    }
  }
}

/**
 * When to buy, from the days that are worth the same (bestDays): "hoy", "mañana", "el domingo",
 * "hoy o mañana", "el sábado o el domingo". Three or more: today when it is one of them, else the first.
 */
export function daysPhrase(days: readonly string[], today: string) {
  if (days.length === 2) return `${dayRef(days[0], today)} o ${dayRef(days[1], today)}`;
  return dayRef(days.includes(today) ? today : days[0], today);
}

/**
 * The verdict's first line. Only today is an order («Comprá hoy»); another day is a comparison («Conviene
 * más mañana»), so nobody reads it as "don't buy today" with tonight's dinner still to cook.
 */
export function whenTitle(days: readonly string[], today: string, where = "") {
  return `${days.includes(today) ? "Comprá" : "Conviene más"} ${daysPhrase(days, today)}${where}`;
}

/**
 * The card's figure and the line under it. At another store the figure is the one that compares with the
 * person's own total ("$ 3.754 menos que en Coto"); at their own store it is the promo itself ("Ahorrás
 * hasta $ 2.161"). One saving per card, never two, and "hasta" whenever a cap makes it an upper bound.
 * The line under it: what to pay with and its condition.
 */
export function verdictLines({ option: o, cheaperThan }: Pick<Headline, "option" | "cheaperThan">, issuers: ReadonlyMap<string, Issuer>) {
  const how = `${cap1(methodPhrase(o.match, issuers))}${o.conditional ? `, ${o.conditional}` : ""}`;
  // «Te devuelven $ X» already says it comes back later; against another store's total it has to be said.
  if (!cheaperThan) return { figure: savingsLine(o), sub: how };
  return {
    figure: `${o.upTo ? "Hasta " : ""}${formatArs(cheaperThan.amount)} menos que en ${storeShort(cheaperThan.store)}`,
    sub: o.settlement === "reintegro" ? `${how} · te lo devuelven después` : how,
  };
}

/** "Te devuelven $ 21.840" / "Ahorrás hasta $ 9.000". */
export function savingsLine(o: Pick<Option, "savings" | "settlement" | "upTo">) {
  const amount = `${o.upTo ? "hasta " : ""}${formatArs(o.savings)}`;
  return o.settlement === "reintegro" ? `Te devuelven ${amount}` : `Ahorrás ${amount}`;
}

/** Rounded down to $100, for "unos $X". */
export const roughly = (n: number) => Math.floor(n / 100) * 100;

/** "21.800 pesos", for screen readers. */
export function pesosWords(n: number) {
  return `${Math.round(n).toLocaleString("es-AR")} pesos`;
}

const hhmm = (d: Date) => `${d.getHours()}:${pad2(d.getMinutes())}`;

/** "hoy, 9:00", "ayer, 21:00", "el jue 29 oct, 21:00". */
export function verifiedPhrase(iso: string, now = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const n = daysBetween(promoDay(d), promoDay(now));
  if (n === 0) return `hoy, ${hhmm(d)}`;
  if (n === 1) return `ayer, ${hhmm(d)}`;
  return `el ${WEEKDAY_SHORT[d.getDay()]} ${d.getDate()} ${MONTH_SHORT[d.getMonth()]}, ${hhmm(d)}`;
}

/** "desde ayer", "desde el jueves", "desde el 29 oct". */
export function sincePhrase(iso: string, now = new Date()) {
  const d = new Date(iso);
  const n = daysBetween(promoDay(d), promoDay(now));
  if (n <= 1) return "desde ayer";
  if (n < 7) return `desde el ${WEEKDAY_WORDS[d.getDay()]}`;
  return `desde el ${d.getDate()} ${MONTH_SHORT[d.getMonth()]}`;
}

/** Who the source ids name ("coto-multicanal" → "Coto", "modo-pages" → "MODO"). */
const SOURCE_NAME: Record<string, string> = {
  coto: "Coto",
  carrefour: "Carrefour",
  dia: "Día",
  cencosud: "Jumbo, Disco y Vea",
  jumbo: "Jumbo",
  disco: "Disco",
  vea: "Vea",
  changomas: "ChangoMás",
  modo: "MODO",
  bbva: "BBVA",
  galicia: "Galicia",
  cuentadni: "Cuenta DNI",
  ciudad: "Banco Ciudad",
  bna: "Banco Nación",
  mercadopago: "Mercado Pago",
};

/** "Coto y MODO": who confirmed it. */
export function sourcesPhrase(promo: Pick<Promo, "sources">) {
  const names = [...new Set(promo.sources.map((s) => SOURCE_NAME[s.id.split("-")[0]] ?? cap1(s.id.split("-")[0])))];
  return and(names);
}

const EXCLUSION: Record<ExclusionTag, string> = {
  carniceria: "Carnicería",
  "bebidas-alcoholicas": "Bebidas con alcohol",
  electro: "Electro",
  perfumeria: "Perfumería",
  limpieza: "Limpieza",
  otras: "Otras exclusiones",
};
export const exclusionLabel = (tag: ExclusionTag) => EXCLUSION[tag];

/**
 * "20 % con Galicia", "25 % con MODO y 10 % extra": built from the benefit and the method that
 * matched, never from the feed's own title, which can say "con todos los medios de pago" over a
 * promo that only one bank pays.
 */
export function optionTitle(o: Pick<Option, "applied" | "match">, issuers: ReadonlyMap<string, Issuer>) {
  return o.applied.map((a, i) => (i === 0 ? `${benefitShort(a.promo)} con ${payWith(o.match, issuers)}` : `${benefitShort(a.promo)} extra`)).join(" y ");
}

// ---------------------------------------------------------------------------
// The promo notifications

export interface NotificationCopy {
  title: string;
  body: string;
}

/**
 * The evening-before reminder ("mañana") and the morning-of one ("hoy"). Discreet on purpose: it
 * shows on the lock screen, so it names neither the bank, wallet or card nor any amount. The store
 * and the savings are one tap away in Compras.
 */
export function promoNotification(when: "mañana" | "hoy"): NotificationCopy {
  return { title: `${cap1(when)} conviene comprar`, body: "Tenés un descuento para tu súper. Tocá para ver cuál." };
}

/** When to remind: 20:00 the evening before; if that's gone, 9:00 on the day. */
export function reminderFor(risk: Risk, now = new Date()): { at: Date; label: string; reminder: PromoReminder } {
  const eve = dayDate(addDays(risk.best.day, -1));
  eve.setHours(20, 0, 0, 0);
  const morning = dayDate(risk.best.day);
  morning.setHours(9, 0, 0, 0);
  const evening = eve.getTime() > now.getTime() + 5 * 60_000;
  const at = evening ? eve : morning;
  const { title, body } = promoNotification(evening ? "mañana" : "hoy");
  const n = daysBetween(promoDay(now), risk.best.day);
  const label = evening ? (n === 1 ? "Recordámelo hoy a la noche" : `Recordámelo el ${weekdayWord(addDays(risk.best.day, -1))} a la noche`) : `Recordámelo el ${weekdayWord(risk.best.day)} a la mañana`;
  return { at, label, reminder: { date: at.toISOString(), title, body, url: "/compras" } };
}
