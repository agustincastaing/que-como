// "Mejor día para comprar" in Compras: the verdict (when to buy, what it is
// worth, what to pay with), under the total card (the total itself never changes). Its
// other states: an old feed ("a confirmar", no figures), no wallet yet ("¿Con
// qué pagás?"), and a wallet with nothing this week.

import { router, useIsFocused } from "expo-router";
import { ChevronRight, RotateCw, TriangleAlert, Wallet } from "@/components/ui/icons";
import { useEffect, useState } from "react";
import { View } from "react-native";
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withDelay, withTiming } from "react-native-reanimated";
import { Button, Joined, JOIN_GAP, T, tapHaptic, Tappable } from "@/components/ui";
import { track } from "@/lib/analytics";
import { formatArs } from "@/lib/format";
import {
  cap1,
  dayRef,
  methodPhrase,
  payWith,
  pesosWords,
  quietLine,
  savingsLine,
  sincePhrase,
  storeShort,
  verdictLines,
  whenTitle,
  verifiedPhrase,
  weekdayShortWord,
} from "@/lib/promos/copy";
import { dayDate, mondayOf } from "@/lib/calendar";
import { bestDays, cheaperThanOwn, type Headline, headlineOption, type Option, pickBest, quietPromo } from "@/lib/promos/engine";
import { runsOn, showable } from "@/lib/promos/feed-schema";
import { refreshPromoFeed, usePromoFeed } from "@/lib/promos/feed";
import { dismissWalletCard, usePromoLocal } from "@/lib/promos/local";
import type { StoreId } from "@/lib/types";
import { DUR, EASE_OUT_EXPO, HIT, makeStyles, radius, useColors } from "@/theme";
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
  /** How many of the list's products a store doesn't have (0 when unknown): a verdict that sends the list there says so, or isn't given. */
  missingAt?: (store: StoreId) => number;
  /** How many products the list has. */
  lines?: number;
}

/** More of the list missing at a store than this share, and its total can't be held against the person's own (as cart-compare refuses to). */
const UNBACKED = 0.2;

/**
 * What the card leads with: headlineOption, unless that is another store missing too much of the list, or
 * another store for the next purchase (by then the list is another one). Then the best at the person's own
 * store, or nothing.
 */
export function cardHeadline(sa: ShoppingAdvice, own: StoreId, missingAt: (store: StoreId) => number = () => 0, lines = 0): Headline | null {
  const head = headlineOption(sa.advice);
  if (!head || head.option.store === own) return head;
  // Another store leads for this purchase only, and only with enough of the list to hold its total against the person's own.
  if (!head.later && (!lines || missingAt(head.option.store) <= lines * UNBACKED)) return head;
  const mine = pickBest(sa.advice.days, new Set(sa.win.window), { store: own });
  return mine ? { option: mine, later: false } : null;
}

/** How far the verdict rises as it sets down. */
const RISE = 10;

/** «Best Day Viewed» already sent, by week and status: once each per app session. */
const viewedBestDay = new Set<string>();

export function BestDayCard({ sa, stores, onOpen, missingAt, lines }: Props) {
  const { advice, pending } = sa;
  // The verdict sets down once, the first time it arrives on screen (it was pending with Compras in view):
  // not when Compras opens with it ready, not on a later tab focus or re-render, not after a store switch.
  const focused = useIsFocused();
  const figures = advice.status !== "sin-tarjetas" && advice.status !== "sin-billetera" && advice.status !== "sin-confirmar";
  // Nothing today or tomorrow but a promo later in the strip: that one, with its figure (never "no hay").
  const head = figures && !pending ? cardHeadline(sa, stores[0], missingAt, lines) : null;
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
  return <Verdict sa={sa} head={head} own={stores[0]} missing={head.option.store === stores[0] ? 0 : (missingAt?.(head.option.store) ?? 0)} onOpen={onOpen} arrive={arrival === "play"} onArrived={() => setArrival("done")} />;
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

/**
 * When to buy, what it is worth and what to pay with: three lines, and the whole card opens the sum.
 * Today being the day shows at a glance (the card fills green); a day that comes after the shopping
 * window is said as what it is, the next purchase.
 */
function Verdict({ sa, head, own, missing, onOpen, arrive, onArrived }: { sa: ShoppingAdvice; head: Headline; /** Products of the list the verdict's store doesn't have (another store only). */ missing: number; /** The person's store: the title names a store only when it is another one. */ own: StoreId; onOpen: (day: string, option?: Option | null) => void; arrive: boolean; onArrived: () => void }) {
  const s = useStyles();
  const c = useColors();
  // The set-down: a fade and a 10 pt rise, 480 ms out-expo.
  const t = useArrival(arrive);
  useEffect(() => {
    if (arrive) onArrived();
  }, [arrive, onArrived]);
  const setDown = useAnimatedStyle(() => ({ opacity: t.get(), transform: [{ translateY: (1 - t.get()) * RISE }] }));
  const { advice, issuers, win } = sa;
  // Days worth the same are said together, and today wins among them: nobody waits for nothing.
  // At another store a day only ties if it comes to exactly the same against the person's own store that day
  // (their store may have a promo on one of the days): the figure is one, true on every day named and in the sheet it opens.
  const elsewhere = !!head.cheaperThan;
  const versus = (o: Option) => cheaperThanOwn(advice, o)?.amount ?? 0;
  const tied = head.later ? [head.option] : bestDays(advice.days, new Set(win.window), head.option);
  const anchor = tied.find((o) => o.day === win.today) ?? tied[0];
  const same = elsewhere ? tied.filter((o) => versus(o) > 0 && versus(o) === versus(anchor)) : tied;
  const days = same.length ? same : [head.option];
  const isToday = days.some((o) => o.day === win.today);
  const best = (isToday ? days.find((o) => o.day === win.today) : days[0]) ?? head.option;
  const cheaperThan = elsewhere ? (cheaperThanOwn(advice, best) ?? head.cheaperThan) : undefined;
  const where = best.store === own ? "" : ` en ${storeShort(best.store)}`;
  const title = head.later ? `Para la próxima: ${dayRef(best.day, win.today)}${where}` : whenTitle(days.map((o) => o.day), win.today, where);
  // One saving per card: at another store, what it comes to against the person's own total; at theirs, the promo.
  const lines = verdictLines({ option: best, cheaperThan }, issuers);
  const figure = lines.figure;
  const sub = missing > 0 ? `${lines.sub} · en ${storeShort(best.store)} ${missing === 1 ? "falta 1 producto" : `faltan ${missing} productos`}` : lines.sub;
  // Waiting has a price when today has a smaller promo of its own (same store, so the same total).
  const now = !isToday && !head.later && !elsewhere ? (advice.days.find((d) => d.day === win.today)?.options.find((o) => o.store === best.store && o.savings > 0) ?? null) : null;
  // Only what is certain (no «si tenés…»), and with its way to pay when that isn't the card's.
  const sameWay = !!now && now.match.method.id === best.match.method.id && now.match.via === best.match.via;
  const todayLine = now && !now.conditional ? `Hoy ${savingsLine(now).toLowerCase()}${sameWay ? "" : ` ${methodPhrase(now.match, issuers)}`}` : null;
  const spokenFigure = figure.replace(/\$\s?[\d.]+/, pesosWords(cheaperThan?.amount ?? best.savings));

  return (
    <Animated.View style={setDown}>
      <Tappable
        accessibilityRole="button"
        accessibilityLabel={["Mejor día para comprar", title, spokenFigure, sub, todayLine].filter(Boolean).join(". ")}
        accessibilityHint={elsewhere ? "Muestra la promo y cómo pasar tu lista" : "Muestra la cuenta"}
        onPress={() => {
          tapHaptic();
          onOpen(best.day, best);
        }}
        style={[s.card, isToday && s.cardToday]}
      >
        <View style={s.headRow}>
          <T v="titleLg" style={s.fill}>
            {title}
          </T>
          <ChevronRight size={20} color={c.inkFaint} />
        </View>
        <T tabular weight="bold" style={s.figure} adjustsFontSizeToFit minimumFontScale={0.8} numberOfLines={2}>
          {figure}
        </T>
        {/* Pieces: when the line wraps, no «·» is left at either end of a line. */}
        <View style={s.sub}>
          {sub.split(" · ").map((piece, i) => {
            const text = (
              <T key={piece} v="bodySm" tone="muted">
                {piece}
              </T>
            );
            return i === 0 ? text : <Joined key={piece}>{text}</Joined>;
          })}
        </View>
        {todayLine && (
          <T v="bodySm" tone="muted" tabular style={s.marginTop2}>
            {todayLine}
          </T>
        )}
        <MonthNote today={win.today} />
      </Tappable>
    </Animated.View>
  );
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
  // Nothing to act on for this purchase (no promo, one that still comes out dearer than the person's store, one for the next purchase): no line at all.
  if (pick.kind === "nada" || pick.kind === "mas-caro" || pick.kind === "proxima") return null;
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
export function storeBestLine(o: Option | null, issuers: ShoppingAdvice["issuers"], today: string, net = false) {
  if (!o) return null;
  // The day as the card says it: «Hoy», «Mañana», «El jueves».
  const when = cap1(dayRef(o.day, today));
  if (net) return `${when} con ${payWith(o.match, issuers)}: te sale ${formatArs(o.net)}`;
  const amount = `${o.upTo ? "hasta " : ""}${formatArs(o.savings)}`;
  return `${when} con ${payWith(o.match, issuers)} · ${o.settlement === "reintegro" ? `te devuelven ${amount}` : `${amount} menos`}`;
}

const useStyles = makeStyles((c) => ({
  // Today is the day: the one green fill in Compras.
  cardToday: { backgroundColor: c.albahacaTint, borderColor: c.albahacaTint },
  card: { marginTop: 16, padding: 18, borderRadius: radius.lg, borderWidth: 1.5, borderColor: c.line, backgroundColor: c.enamelRaised },
  quiet: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 12, paddingVertical: 4 },
  sub: { flexDirection: "row", flexWrap: "wrap", columnGap: JOIN_GAP, marginTop: 4 },
  headRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  figure: { marginTop: 6, fontSize: 20, lineHeight: 26, letterSpacing: -0.3, color: c.albahacaInk },
  footRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6, marginBottom: -8 },
  link: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: HIT },
  warn: { flexDirection: "row", gap: 8, marginTop: 12, borderRadius: radius.sm, backgroundColor: c.yemaTint, paddingHorizontal: 12, paddingVertical: 10 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12 },
  rowLine: { borderTopWidth: 1, borderTopColor: c.line },
  walletIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: c.accentTint, alignItems: "center", justifyContent: "center" },
  fill: { flex: 1 },
  marginTop2: { marginTop: 2 },
  marginTop8: { marginTop: 8 },
  flexDirectionRowGap14: { flexDirection: "row", gap: 14 },
  marginTop4: { marginTop: 4 },
  marginTop16MinHeight48: { marginTop: 16, minHeight: 48 },
}));
