// "¿Con qué pagás en el súper?": banks (with what card of each), wallet apps
// and store cards, on one screen. Only names and
// card types, never numbers. "No sé" is each bank's default: it counts as some
// card of that bank, and promos for a specific card say "si tenés…".

import { Check, Search } from "@/components/ui/icons";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { Button, Chip, RollingNumber, Switch, T, tapHaptic, Tappable, TextField } from "@/components/ui";
import { dayRange } from "@/lib/calendar";
import { PROMO_STEP_DAYS, promoSummary } from "@/lib/promos/engine";
import { promoCountLine } from "@/lib/promos/copy";
import { byPopularity, freshness } from "@/lib/promos/feed-schema";
import { issuerMap, usePromoFeed } from "@/lib/promos/feed";
import { usePromoLocal } from "@/lib/promos/local";
import type { Issuer, WalletId } from "@/lib/promos/types";
import { CARD_KEYS, CARD_LABEL, hasPicks, toggleCard, walletFromPicks, type WalletPicks } from "@/lib/promos/wallet";
import { STORE_LIST } from "@/lib/store-meta";
import { fold } from "@/lib/text";
import { HIT, makeStyles, radius, useColors } from "@/theme";
import { IssuerMark } from "./IssuerMark";

/** Banks shown before searching. */
const TOP_BANKS = 9;


const fadeIn = FadeIn.duration(200).reduceMotion(ReduceMotion.System);

const WALLET_HELP: Partial<Record<WalletId, string>> = {
  mercadopago: "Pagando con QR o con su tarjeta",
  cuentadni: "De Banco Provincia",
  naranjax: "Dinero en cuenta o tarjeta",
  bnamas: "La app de Banco Nación",
};

/** The issuers of the feed (with the bundled snapshot's as fallback), by kind and popularity. */
function useIssuers() {
  const { feed } = usePromoFeed();
  return useMemo(() => {
    // popularity is a rank: 1 (Banco Nación) first.
    const all = [...issuerMap(feed).values()].sort(byPopularity);
    return { all, byId: new Map(all.map((i) => [i.id, i])), banks: all.filter((i) => i.kind === "banco"), wallets: all.filter((i) => i.kind === "billetera"), storeCards: all.filter((i) => i.kind === "tarjeta-de-tienda") };
  }, [feed]);
}

/**
 * "Hay 3 promos para vos esta semana en Carrefour y ChangoMás": live, as the person picks. The store
 * step shows the same set, from the same `today` and `now` (the flow's, see StepProps).
 */
export function WalletCounter({ picks, today, now }: { picks: WalletPicks; today: string; now: number }) {
  const s = useStyles();
  const c = useColors();
  const { feed } = usePromoFeed();
  const { reported } = usePromoLocal();
  const { byId, all } = useIssuers();
  const stores = STORE_LIST;
  const [hadCount, setHadCount] = useState<boolean | null>(null);
  const [countAppeared, setCountAppeared] = useState(false);
  if (!hasPicks(picks)) return null;
  const summary = promoSummary(feed.promos, walletFromPicks(picks, all), byId, dayRange(today, PROMO_STEP_DAYS), stores.map((st) => st.id), new Set(reported));
  const n = summary.total;
  // Track whether the count was there when the counter showed; the check animates only on a later 0 → some.
  if (hadCount === null) setHadCount(n > 0);
  else if (!countAppeared && n > 0 !== hadCount) setCountAppeared(true);
  const text = promoCountLine(summary, freshness(feed, new Date(now)).stale);
  const tone = n > 0 ? "albahaca" : "muted";
  const count = countParts(text);
  return (
    <View style={s.counter} accessibilityLiveRegion="polite">
      {n > 0 && (
        // Fades in when the count goes from none to some under the finger, not when the counter first shows.
        <Animated.View entering={countAppeared ? fadeIn : undefined} style={{ marginTop: 3 }}>
          <Check size={16} strokeWidth={2.6} color={c.albahacaInk} />
        </Animated.View>
      )}
      {count ? (
        // The count rolls as the person picks. A rolling figure can't sit inside a Text, so the sentence is
        // laid out word by word in a wrapping row (it still wraps like text), and read whole by VoiceOver.
        <View style={s.counterLine} accessible accessibilityRole="text" accessibilityLabel={text}>
          {count.before ? (
            <T v="bodySm" weight="semibold" tone={tone}>
              {count.before}
            </T>
          ) : null}
          <RollingNumber v="bodySm" weight="semibold" tone={tone} text={count.n} />
          {count.after.map((w, i) => (
            <T key={i} v="bodySm" weight="semibold" tone={tone}>
              {w}
            </T>
          ))}
        </View>
      ) : (
        <T v="bodySm" weight="semibold" tone={tone}>
          {text}
        </T>
      )}
    </View>
  );
}

/**
 * "Hay 3 promos para vos…" → "Hay", "3" and the rest word by word; null without a count. The row puts
 * the spaces back as a gap (iOS drops a Text's trailing space when it measures it).
 */
export function countParts(text: string): { before: string; n: string; after: string[] } | null {
  const m = /^(\D*?)\s*(\d+)(.*)$/.exec(text);
  if (!m) return null;
  return { before: m[1].trim(), n: m[2], after: m[3].trim().split(/\s+/).filter(Boolean) };
}

export function WalletStep({ picks, onChange, onSearch }: { picks: WalletPicks; onChange: (p: WalletPicks) => void; onSearch?: () => void }) {
  const s = useStyles();
  const c = useColors();
  const { banks, wallets, storeCards, byId } = useIssuers();
  const [query, setQuery] = useState("");
  const q = fold(query.trim());
  // The list changes under the field as the person types: keep the field and what it found in view.
  useEffect(() => {
    if (query) onSearch?.();
  }, [query, onSearch]);
  const matches = (i: Issuer) => [i.name, i.short, ...i.aliases].some((t) => fold(t).includes(q));

  const picked = new Set(picks.banks.map((b) => b.issuer));
  const shownBanks = q.length >= 2 ? banks.filter(matches) : [...banks.slice(0, TOP_BANKS), ...banks.slice(TOP_BANKS).filter((b) => picked.has(b.id))];
  const shownWallets = q.length >= 2 ? wallets.filter(matches) : wallets;
  const shownCards = q.length >= 2 ? storeCards.filter(matches) : storeCards;

  const update = (patch: Partial<WalletPicks>) => onChange({ ...picks, none: false, ...patch });
  const toggleBank = (id: string) => update({ banks: picked.has(id) ? picks.banks.filter((b) => b.issuer !== id) : [...picks.banks, { issuer: id, cards: ["no-se"] }] });
  const setCards = (id: string, key: (typeof CARD_KEYS)[number]) => update({ banks: picks.banks.map((b) => (b.issuer === id ? { ...b, cards: toggleCard(b.cards, key) } : b)) });
  const toggleWallet = (id: WalletId) => update({ wallets: picks.wallets.includes(id) ? picks.wallets.filter((w) => w !== id) : [...picks.wallets, id] });
  const toggleStoreCard = (id: string) => update({ storeCards: picks.storeCards.includes(id) ? picks.storeCards.filter((x) => x !== id) : [...picks.storeCards, id] });

  const walletHelp = (w: Issuer) => {
    const with_ = picks.banks.filter((b) => byId.get(b.issuer)?.worksWith?.includes(w.id as WalletId)).map((b) => shortName(byId.get(b.issuer)!));
    if (with_.length) return `Funciona con ${with_.length === 1 ? with_[0] : `${with_.slice(0, -1).join(", ")} y ${with_[with_.length - 1]}`}`;
    if (w.id === "modo") return "Pagás con QR desde la app de tu banco";
    return WALLET_HELP[w.id as WalletId];
  };

  return (
    <View>
      <TextField
        icon={<Search size={18} color={c.inkFaint} />}
        value={query}
        onChangeText={setQuery}
        placeholder="Buscar banco o billetera"
        accessibilityLabel="Buscar banco o billetera"
      />

      {shownBanks.length > 0 && (
        <>
          <T v="caps" accessibilityRole="header" style={s.section}>
            {q.length >= 2 ? "Bancos" : "Bancos más usados"}
          </T>
          <View style={s.wrap}>
            {shownBanks.map((b) => (
              <BankPill key={b.id} issuer={b} selected={picked.has(b.id)} onPress={() => toggleBank(b.id)} />
            ))}
          </View>
        </>
      )}

      {picks.banks.map(({ issuer, cards }) => {
        const bank = byId.get(issuer);
        if (!bank) return null;
        return (
          <Animated.View key={issuer} entering={fadeIn} style={s.panel}>
            <View style={s.panelHead}>
              <IssuerMark issuer={bank} size={28} />
              <T v="title" accessibilityRole="header" style={s.fill}>
                ¿Qué tenés de {shortName(bank)}?
              </T>
            </View>
            <View style={[s.wrap, { marginTop: 12 }]} accessibilityLabel={`Tarjetas de ${bank.name}`}>
              {CARD_KEYS.map((key) => {
                const on = cards.includes(key);
                return <Chip key={key} label={CARD_LABEL[key]} selected={on} onPress={() => setCards(issuer, key)} icon={on ? <Check size={16} strokeWidth={2.8} color={c.onCobalt} /> : undefined} />;
              })}
            </View>
            <View style={s.panelFoot}>
              <View style={s.fill}>
                {cards.includes("no-se") && (
                  <T v="meta" tone="muted">
                    Con «No sé» contamos alguna tarjeta: te avisamos cuando una promo pida una en particular.
                  </T>
                )}
              </View>
              <Button variant="quiet" label="Quitar" accessibilityLabel={`Quitar ${bank.name}`} onPress={() => toggleBank(issuer)} style={{ minHeight: HIT, paddingHorizontal: 8, marginRight: -8 }} />
            </View>
          </Animated.View>
        );
      })}

      {shownWallets.length > 0 && (
        <>
          <T v="caps" accessibilityRole="header" style={s.section}>
            Billeteras y apps
          </T>
          <View>
            {shownWallets.map((w, i) => (
              <View key={w.id} style={[s.switchRow, i > 0 && s.rowLine]}>
                <Switch icon={<IssuerMark issuer={w} size={40} />} checked={picks.wallets.includes(w.id as WalletId)} onChange={() => toggleWallet(w.id as WalletId)} label={w.name} description={walletHelp(w)} />
              </View>
            ))}
          </View>
        </>
      )}

      {shownCards.length > 0 && (
        <>
          <T v="caps" accessibilityRole="header" style={s.section}>
            Tarjetas de súper
          </T>
          {shownCards.map((card) => (
            <View key={card.id} style={s.switchRow}>
              <Switch icon={<IssuerMark issuer={card} size={40} />} checked={picks.storeCards.includes(card.id)} onChange={() => toggleStoreCard(card.id)} label={card.name} description="Tarjeta de crédito del súper" />
            </View>
          ))}
        </>
      )}

      {q.length >= 2 && !shownBanks.length && !shownWallets.length && !shownCards.length && (
        <T v="bodySm" tone="muted" style={s.marginTop20} accessibilityLiveRegion="polite">
          No lo encontramos. Por ahora seguimos estos bancos y billeteras.
        </T>
      )}

      <View style={s.marginTop28}>
        <Chip
          label="No tengo tarjetas ni billeteras"
          selected={picks.none}
          onPress={() => onChange(picks.none ? { ...picks, none: false } : { banks: [], wallets: [], storeCards: [], none: true })}
          icon={picks.none ? <Check size={16} strokeWidth={2.8} color={c.onCobalt} /> : undefined}
        />
      </View>
      <T v="meta" tone="faint" style={s.marginTop16}>
        Queda solo en este teléfono. Nunca te pedimos números de tarjeta.
      </T>
    </View>
  );
}

/** "Banco Galicia" → "Galicia" inside a sentence. */
function shortName(i: Pick<Issuer, "name">) {
  return i.name.replace(/^Banco (de (la )?)?/, "");
}

function BankPill({ issuer, selected, onPress }: { issuer: Issuer; selected: boolean; onPress: () => void }) {
  const s = useStyles();
  const c = useColors();
  return (
    <Tappable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={issuer.name}
      onPress={() => {
        tapHaptic();
        onPress();
      }}
      style={[s.pill, selected && s.pillOn]}
      feedback={{ scale: 0.97 }}
    >
      <IssuerMark issuer={issuer} size={26} />
      <T v="bodySm" weight="semibold" style={{ color: selected ? c.onCobalt : c.ink }}>
        {shortName(issuer)}
      </T>
    </Tappable>
  );
}

const useStyles = makeStyles((c) => ({
  section: { marginTop: 28, marginBottom: 12 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: HIT + 4,
    paddingLeft: 8,
    paddingRight: 16,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: c.line,
    backgroundColor: c.enamelRaised,
  },
  pillOn: { backgroundColor: c.cobalt, borderColor: c.cobalt },
  panel: { marginTop: 16, padding: 16, borderRadius: radius.lg, backgroundColor: c.enamelSunken },
  panelHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  panelFoot: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 },
  switchRow: { marginHorizontal: -4 },
  rowLine: { borderTopWidth: 1, borderTopColor: c.line },
  // The check sits on the first line of its sentence; when it wraps, the lines start under each other beside it.
  counter: { flexDirection: "row", alignItems: "flex-start", justifyContent: "center", gap: 6, marginBottom: 12 },
  counterLine: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-start", flexShrink: 1, columnGap: 4 },
  fill: { flex: 1 },
  marginTop20: { marginTop: 20 },
  marginTop28: { marginTop: 28 },
  marginTop16: { marginTop: 16 },
}));
