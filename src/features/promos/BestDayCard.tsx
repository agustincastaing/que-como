// "Mejor día para comprar" in Compras: the verdict and
// the day strip, under the total card (the total itself never changes). Its
// other states: an old feed ("a confirmar", no figures), no wallet yet ("¿Con
// qué pagás?"), and a wallet with nothing this week.

import { router, useIsFocused } from "expo-router";
import { ChevronRight, Info, RotateCw, TriangleAlert, Wallet } from "@/components/ui/icons";
import { useEffect, useState } from "react";
import { View } from "react-native";
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withDelay, withTiming } from "react-native-reanimated";
import { Button, T, tapHaptic, Tappable } from "@/components/ui";
import { track } from "@/lib/analytics";
import { formatArs } from "@/lib/format";
import {
  benefitShort,
  cap1,
  dayRef,
  dayWithDate,
  laterNote,
  methodPhrase,
  payWith,
  pesosWords,
  quietLine,
  sincePhrase,
  storeShort,
  verdictLines,
  verifiedPhrase,
  weekdayShortWord,
  weekdayWord,
} from "@/lib/promos/copy";
import { dayDate, mondayOf } from "@/lib/calendar";
import { type DayPlan, type Headline, headlineOption, type Option, quietPromo } from "@/lib/promos/engine";
import { runsOn, showable } from "@/lib/promos/feed-schema";
import { refreshPromoFeed, usePromoFeed } from "@/lib/promos/feed";
import { dismissWalletCard, usePromoLocal } from "@/lib/promos/local";
import type { StoreId } from "@/lib/types";
import { DUR, EASE_OUT_EXPO, HIT, makeStyles, PRESS_OPACITY, radius, useColors } from "@/theme";
import { IssuerMark } from "./IssuerMark";
import type { ShoppingAdvice } from "./useAdvice";

export const EDIT_WALLET = "/empezar?paso=pago&editar=1";
const MONTH = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

interface Props {
  sa: ShoppingAdvice;
  /** The stores Compras compares (the person's first). */
  stores: StoreId[];
  /** Open the detail of a day (with this option first). */
  onOpen: (day: string, option?: Option | null) => void;
}

/** The ⓘ is 20pt: the touch area reaches 44. */
const INFO_SLOP = 12;
/** Each day's bar starts this much after the previous one. */
const BAR_STAGGER = 40;
/** How far the verdict rises as it sets down. */
const RISE = 10;

/** «Best Day Viewed» already sent, by week and status: once each per app session. */
const viewedBestDay = new Set<string>();

export function BestDayCard({ sa, stores, onOpen }: Props) {
  const { advice, pending } = sa;
  // The verdict sets down once, the first time it arrives on screen (it was pending with Compras in view):
  // not when Compras opens with it ready, not on a later tab focus or re-render, not after a store switch.
  const focused = useIsFocused();
  const figures = advice.status !== "sin-tarjetas" && advice.status !== "sin-billetera" && advice.status !== "sin-confirmar";
  // Nothing today or tomorrow but a promo later in the strip: that one, with its figure (never "no hay").
  const head = figures && !pending ? headlineOption(advice) : null;
  const [arrival, setArrival] = useState<"waiting" | "play" | "done">(pending ? "waiting" : "done");
  if (!pending && arrival === "waiting") setArrival(focused && head ? "play" : "done");
  const shownStatus = advice.status === "sin-tarjetas" || pending ? null : advice.status === "ok" && !head ? "sin-promos" : advice.status;
  const week = mondayOf(sa.win.today);
  useEffect(() => {
    const key = `${week}:${shownStatus}`;
    if (!focused || !shownStatus || viewedBestDay.has(key)) return;
    viewedBestDay.add(key);
    track("Best Day Viewed", { status: shownStatus });
  }, [focused, shownStatus, week]);
  if (advice.status === "sin-tarjetas") return null;
  if (advice.status === "sin-billetera") return <WalletCard sa={sa} stores={stores} />;
  if (advice.status === "sin-confirmar") return <Unconfirmed sa={sa} />;
  // Figures only with the person's store priced.
  if (pending) return null;
  if (!head) return <NoPromos sa={sa} />;
  // Spent once the verdict has mounted with it (it reads `arrive` in its first render only).
  return <Verdict sa={sa} head={head} own={stores[0]} onOpen={onOpen} arrive={arrival === "play"} onArrived={() => setArrival("done")} />;
}

/** 0 → 1 once on mount when `play`, else already 1. Read in the first render only: a later change never replays it. */
function useArrival(play: boolean, delay = 0) {
  const [from] = useState(play ? 0 : 1);
  const t = useSharedValue(from);
  useEffect(() => {
    if (from === 0) t.set(withDelay(delay, withTiming(1, { duration: DUR.setDown, easing: EASE_OUT_EXPO, reduceMotion: ReduceMotion.System })));
  }, [from, delay, t]);
  return t;
}

function Verdict({ sa, head, own, onOpen, arrive, onArrived }: { sa: ShoppingAdvice; head: Headline; /** The person's store: the title names a store only when it is another one. */ own: StoreId; onOpen: (day: string, option?: Option | null) => void; arrive: boolean; onArrived: () => void }) {
  const s = useStyles();
  const c = useColors();
  // The set-down: a fade and a 10 pt rise, 480 ms out-expo.
  const t = useArrival(arrive);
  useEffect(() => {
    if (arrive) onArrived();
  }, [arrive, onArrived]);
  const setDown = useAnimatedStyle(() => ({ opacity: t.get(), transform: [{ translateY: (1 - t.get()) * RISE }] }));
  const { advice, issuers, feed, win } = sa;
  const best = head.option;
  const verified = verifiedPhrase(feed.generatedAt);
  // «Mañana, con Nación»: the store is on the total right above; said only when the promo is somewhere else.
  const title = `${cap1(dayRef(best.day, win.today))}${best.store === own ? "" : ` en ${storeShort(best.store)}`}, ${methodPhrase(best.match, issuers)}`;
  // One saving per card: at another store, what it comes to against the person's own total; at theirs, the promo.
  const { figure, sub } = verdictLines(head);
  // The strip follows the verdict's store, so the bars compare like with like (same total). Other
  // stores' days are in the detail ("También ese día").
  const strip = advice.days.slice(0, win.days.length).map((d) => ({ ...d, best: d.options.find((o) => o.store === best.store) ?? null }));
  const max = Math.max(...strip.map((d) => d.best?.savings ?? 0), 1);
  const inWindow = new Set(win.window);
  // A strip of one bar and four dashes compares nothing: the title already names the day.
  const promoDays = strip.filter((d) => d.best).length;

  return (
    <Animated.View style={[s.card, setDown]}>
      <View style={s.headRow}>
        <T v="caps" accessibilityRole="header" style={s.fill}>
          Mejor día para comprar
        </T>
        {/* At the person's own store the sum is one tap away, as an ⓘ. (At another store the way there is spelled out below.) */}
        {!head.cheaperThan && (
          <Tappable accessibilityRole="button" accessibilityLabel="Cómo lo calculamos" onPress={() => onOpen(best.day, best)} hitSlop={INFO_SLOP} style={s.info}>
            <Info size={20} color={c.inkMuted} />
          </Tappable>
        )}
      </View>
      <T v="title" style={s.marginTop10}>
        {title}
      </T>
      <T tabular weight="bold" style={s.figure} adjustsFontSizeToFit minimumFontScale={0.7} numberOfLines={1} accessibilityLabel={figure.replace(/\$\s?[\d.]+/, pesosWords(head.cheaperThan?.amount ?? best.savings))}>
        {figure}
      </T>
      <T v="bodySm" tone="muted" tabular style={s.marginTop2}>
        {sub}
      </T>
      {head.later && (
        <T v="meta" tone="muted" style={s.marginTop4}>
          {laterNote(win)}
        </T>
      )}

      {promoDays > 1 && (
      <View style={s.strip} accessibilityRole="list" accessibilityLabel={`Ahorro por día en ${storeShort(best.store)}`}>
        {strip.map((d, i) => (
          <DayColumn key={d.day} d={d} arrive={arrive} delay={i * BAR_STAGGER} today={win.today} start={win.start} best={d.day === best.day} max={max} usable={inWindow.has(d.day)} issuersText={(o) => `${storeShort(o.store)} ${methodPhrase(o.match, issuers)}`} onPress={() => onOpen(d.day, d.best)} />
        ))}
      </View>
      )}

      {/* When it was verified is in the promo's sheet; here only if it wasn't today. */}
      {!verified.startsWith("hoy") && (
        <T v="meta" tone="muted" style={s.marginTop8}>
          Verificado {verified}
        </T>
      )}
      {head.cheaperThan && (
        <View style={s.footRow}>
          {/* The detail is where the list is taken to that store: the link says what's behind it. */}
          <Tappable accessibilityRole="button" onPress={() => onOpen(best.day, best)} hitSlop={8} style={s.link}>
            <T v="bodySm" tone="accent" weight="semibold">
              Ver la promo
            </T>
            <ChevronRight size={16} color={c.accent} />
          </Tappable>
        </View>
      )}
      <MonthNote today={win.today} />
    </Animated.View>
  );
}

function DayColumn({
  d,
  arrive,
  delay,
  today,
  start,
  best,
  max,
  usable,
  issuersText,
  onPress,
}: {
  d: DayPlan;
  /** The card is setting down: the bar grows from the baseline, `delay` ms after the card starts. */
  arrive: boolean;
  delay: number;
  today: string;
  start: string | null;
  best: boolean;
  max: number;
  usable: boolean;
  issuersText: (o: Option) => string;
  onPress: () => void;
}) {
  const s = useStyles();
  const c = useColors();
  const grow = useArrival(arrive, delay);
  const rise = useAnimatedStyle(() => ({ transform: [{ scaleY: grow.get() }] }));
  const o = d.best;
  const min = d.mentions.find((m) => m.why === "minimo");
  const label = best ? "Mejor" : d.day === today ? "Hoy" : d.day === start ? "Inicio" : "";
  const fill = o ? Math.max(0.12, o.savings / max) : 0;
  const name = cap1(dayWithDate(d.day));
  const spoken = o
    ? `${name}: ${o.settlement === "reintegro" ? "te devuelven" : "ahorrás"} ${o.upTo ? "hasta " : ""}${pesosWords(o.savings)} en ${issuersText(o)}${o.conditional ? `, ${o.conditional}` : ""}.${best ? " Mejor día." : ""}${usable ? "" : " Después de que arranca tu semana."}`
    : min
      ? `${name}: te faltan ${pesosWords(min.shortBy ?? 0)} para el mínimo de ${benefitShort(min.promo)} en ${storeShort(min.store)}.`
      : `${name}: sin promo para tus medios.`;
  return (
    <Tappable
      accessible
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityHint={o ? "Muestra la cuenta" : undefined}
      disabled={!o && !min}
      onPress={() => {
        tapHaptic();
        onPress();
      }}
      style={[s.col, best && s.colBest]}
      feedback={{ opacity: PRESS_OPACITY, restOpacity: !usable && !best ? 0.5 : 1 }}
    >
      <T v="caps" tone={best ? "onCobalt" : "faint"} style={s.dayLabel}>
        {weekdayShortWord(d.day)} {dayDate(d.day).getDate()}
      </T>
      <View style={[s.bar, best && { backgroundColor: c.onCobaltMuted }]}>
        {o && <Animated.View style={[s.barFill, { height: `${Math.round(fill * 100)}%`, backgroundColor: best ? c.albahaca : c.albahacaTint }, rise]} />}
      </View>
      {o ? (
        <T v="meta" weight="semibold" tabular style={{ color: best ? c.onCobalt : c.albahacaInk }} numberOfLines={1}>
          {compact(o.savings)}
        </T>
      ) : min ? (
        <T v="label" tone="faint" tabular numberOfLines={1} adjustsFontSizeToFit style={s.strike}>
          mín.
        </T>
      ) : (
        <T v="label" tone={best ? "onCobalt" : "faint"}>
          —
        </T>
      )}
      <T v="caps" tone={best ? "onCobalt" : "faint"} numberOfLines={1} style={s.badge}>
        {label}
      </T>
    </Tappable>
  );
}

/** "−20 mil", "−900": short enough for seven columns; rounded down, never up. The spoken label has the exact figure. */
function compact(n: number) {
  return n >= 1000 ? `−${Math.floor(n / 1000)} mil` : `−${Math.floor(n)}`;
}

/** Days 1 to 3 of a month: the chains are still publishing. */
function MonthNote({ today }: { today: string }) {
  const s = useStyles();
  const d = dayDate(today);
  if (d.getDate() > 3) return null;
  return (
    <T v="meta" tone="muted" style={s.marginTop8}>
      Las promos de {MONTH[d.getMonth()]} todavía se están publicando.
    </T>
  );
}

/** The feed is older than 72 h. Promos without figures, "a confirmar al pagar". */
function Unconfirmed({ sa }: { sa: ShoppingAdvice }) {
  const s = useStyles();
  const c = useColors();
  const { advice, issuers, feed, win } = sa;
  const [retrying, setRetrying] = useState(false);
  const rows = advice.unconfirmed.slice(0, 4);
  const retry = () => {
    setRetrying(true);
    refreshPromoFeed({ force: true }).finally(() => setRetrying(false));
  };
  return (
    <View style={s.card}>
      <T v="caps" tone="muted" accessibilityRole="header">
        Promos de esta semana
      </T>
      <View style={s.warn} accessibilityRole="alert">
        <TriangleAlert size={18} color={c.yemaInk} style={s.marginTop2} />
        <T v="bodySm" tone="yema" style={s.fill}>
          No pudimos confirmar las promos {sincePhrase(feed.generatedAt)}. Pueden haber cambiado.
        </T>
      </View>
      {rows.map((u, i) => {
        const via = u.match.via ? issuers.get(u.match.via) : issuers.get(u.match.method.issuer);
        const short = u.days.filter((d) => win.days.includes(d)).map((d) => cap1(weekdayShortWord(d)));
        const days = [short.length > 1 ? `${short.slice(0, -1).join(", ")} y ${short[short.length - 1]}` : (short[0] ?? "")];
        return (
          <View key={`${u.promo.id}-${u.store}`} style={[s.row, i > 0 && s.rowLine]} accessible accessibilityLabel={`${days.join(" y ")}, ${storeShort(u.store)}, ${u.promo.title}. A confirmar al pagar.`}>
            {via && <IssuerMark issuer={via} size={32} />}
            <View style={s.fill}>
              <T weight="semibold">
                {days.join(" y ")} · {storeShort(u.store)} · {u.promo.title}
              </T>
            </View>
          </View>
        );
      })}
      <View style={s.footRow}>
        <T v="meta" tone="muted" style={s.fill}>
          Última verificación: {verifiedPhrase(feed.generatedAt)}
        </T>
        <Tappable accessibilityRole="button" accessibilityState={{ busy: retrying }} disabled={retrying} onPress={retry} hitSlop={8} style={s.link}>
          <RotateCw size={16} color={c.accent} />
          <T v="bodySm" tone="accent" weight="semibold">
            {retrying ? "Reintentando…" : "Reintentar"}
          </T>
        </Tappable>
      </View>
    </View>
  );
}

/** "¿Con qué pagás?", until the person answers or puts it away for the week. */
function WalletCard({ sa, stores }: { sa: ShoppingAdvice; stores: StoreId[] }) {
  const s = useStyles();
  const c = useColors();
  const local = usePromoLocal();
  const { feed } = usePromoFeed();
  const week = mondayOf(sa.win.today);
  if (local.walletCardDismissed === week) return null;
  const n = feed.promos.filter((p) => showable(p, sa.win.today) && p.benefit.type !== "cuotas" && p.confidence !== "baja" && p.stores.some((st) => stores.includes(st)) && sa.win.days.some((d) => runsOn(p, d, dayDate(d).getDay()))).length;
  const names = stores.map(storeShort);
  const where = names.length > 1 ? `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}` : names[0];
  return (
    <View style={s.card}>
      <View style={s.flexDirectionRowGap14}>
        <View style={s.walletIcon}>
          <Wallet size={22} color={c.accent} />
        </View>
        <View style={s.fill}>
          <T v="title" accessibilityRole="header">
            ¿Con qué pagás?
          </T>
          <T v="bodySm" tone="muted" style={s.marginTop4}>
            {n > 0 ? `${n === 1 ? "Hay 1 promo" : `Hay ${n} promos`} online esta semana en ${where}. ` : ""}Te decimos qué día te conviene comprar.
          </T>
        </View>
      </View>
      <Button label="Elegir mis medios de pago" onPress={() => router.push(EDIT_WALLET)} style={s.marginTop16MinHeight48} />
      <Button variant="quiet" fullWidth label="Ahora no" accessibilityHint="Vuelve a aparecer la semana que viene" onPress={() => dismissWalletCard(week)} />
    </View>
  );
}

/**
 * A wallet, but nothing counts for this cart with a figure. One quiet line, no
 * card of "no": the person's own promo this week if there is one (a minimum not reached, a store not
 * priced yet, the next purchase), else "¿Tenés MODO?", else until when there's none (engine.quietPromo).
 */
function NoPromos({ sa }: { sa: ShoppingAdvice }) {
  const s = useStyles();
  const c = useColors();
  const { feed, issuers, win, wallet, carts, capUsage, reported } = sa;
  const pick = quietPromo({ promos: feed.promos, issuers, wallet, capUsage, carts, strip: win.days, today: win.today, reported });
  // Nothing to act on (no promo, or one that still comes out dearer than the person's store): no line at all.
  if (pick.kind === "nada" || pick.kind === "mas-caro") return null;
  const { text, link } = quietLine(pick, issuers, win.today);
  return (
    <View style={s.quiet}>
      <T v="bodySm" tone="muted" style={s.fill}>
        {text}
      </T>
      <Tappable accessibilityRole="button" accessibilityLabel={link === "Sumarlo" ? "Sumarlo a mis medios de pago" : "Revisar mis medios de pago"} onPress={() => router.push(EDIT_WALLET)} hitSlop={8} style={s.link}>
        <T v="bodySm" tone="accent" weight="semibold">
          {link}
        </T>
        <ChevronRight size={16} color={c.accent} />
      </Tappable>
    </View>
  );
}

/**
 * "viernes con Galicia · hasta $ 9.400 menos": a store's best in the window, for the store picker. For the store the
 * best-day card leads with (`net`), what it comes to instead, a figure to hold against the person's own
 * total: "Jueves con Nación: te sale $ 32.022".
 */
export function storeBestLine(o: Option | null, issuers: ShoppingAdvice["issuers"], net = false) {
  if (!o) return null;
  if (net) return `${cap1(weekdayWord(o.day))} con ${payWith(o.match, issuers)}: te sale ${formatArs(o.net)}`;
  const amount = `${o.upTo ? "hasta " : ""}${formatArs(o.savings)}`;
  return `${cap1(weekdayWord(o.day))} con ${payWith(o.match, issuers)} · ${o.settlement === "reintegro" ? `te devuelven ${amount}` : `${amount} menos`}`;
}

const useStyles = makeStyles((c) => ({
  card: { marginTop: 16, padding: 18, borderRadius: radius.lg, borderWidth: 1.5, borderColor: c.line, backgroundColor: c.enamelRaised },
  quiet: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 12, paddingVertical: 4 },
  headRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  info: { marginVertical: -4 },
  figure: { marginTop: 4, fontSize: 30, lineHeight: 34, letterSpacing: -0.9, color: c.albahacaInk },
  strip: { flexDirection: "row", gap: 2, marginTop: 14, marginHorizontal: -8 },
  col: { flex: 1, alignItems: "center", gap: 6, paddingVertical: 10, borderRadius: radius.md, minHeight: HIT },
  colBest: { backgroundColor: c.cobalt },
  bar: { width: 26, height: 52, borderRadius: 8, backgroundColor: c.enamelSunken, justifyContent: "flex-end", overflow: "hidden" },
  // Grows from the baseline (scaleY, never height).
  barFill: { width: "100%", borderRadius: 8, transformOrigin: "bottom" },
  footRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6, marginBottom: -8 },
  link: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: HIT },
  warn: { flexDirection: "row", gap: 8, marginTop: 12, borderRadius: radius.sm, backgroundColor: c.yemaTint, paddingHorizontal: 12, paddingVertical: 10 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12 },
  rowLine: { borderTopWidth: 1, borderTopColor: c.line },
  walletIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: c.accentTint, alignItems: "center", justifyContent: "center" },
  fill: { flex: 1 },
  marginTop10: { marginTop: 10 },
  marginTop2: { marginTop: 2 },
  dayLabel: { letterSpacing: 0.6 },
  strike: { textDecorationLine: "line-through" },
  badge: { fontSize: 10, letterSpacing: 0.8, minHeight: 12 },
  marginTop8: { marginTop: 8 },
  flexDirectionRowGap14: { flexDirection: "row", gap: 14 },
  marginTop4: { marginTop: 4 },
  marginTop16MinHeight48: { marginTop: 16, minHeight: 48 },
}));
