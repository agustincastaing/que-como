// "¿Con qué pagás?" on the first run: the most used banks and wallets in one cloud, the rest behind «Otro».
// Which card of each bank stays as "no sé" (WalletStep, from Vos, asks it).

import { Check, Search } from "@/components/ui/icons";
import { useEffect, useState } from "react";
import { View } from "react-native";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { Chip, clear, T, tapHaptic, Tappable, TextField } from "@/components/ui";
import type { Issuer, WalletId } from "@/lib/promos/types";
import type { WalletPicks } from "@/lib/promos/wallet";
import { fold } from "@/lib/text";
import { HIT, makeStyles, radius, useColors } from "@/theme";
import { BankPill, useIssuers } from "./WalletStep";

const TOP_BANKS = 9;
const TOP_WALLETS = 6;
const RESULTS = 6;

const has = (p: WalletPicks, i: Issuer) => p.banks.some((b) => b.issuer === i.id) || p.wallets.includes(i.id as WalletId) || p.storeCards.includes(i.id);

/** The picks with `i` added or taken out, whatever kind it is. Picking anything undoes "no tengo". */
export function toggleIssuer(p: WalletPicks, i: Issuer): WalletPicks {
  const on = has(p, i);
  const flip = <X,>(list: X[], x: X) => (on ? list.filter((y) => y !== x) : [...list, x]);
  if (i.kind === "banco") return { ...p, none: false, banks: on ? p.banks.filter((b) => b.issuer !== i.id) : [...p.banks, { issuer: i.id, cards: ["no-se"] }] };
  if (i.kind === "billetera") return { ...p, none: false, wallets: flip(p.wallets, i.id as WalletId) };
  return { ...p, none: false, storeCards: flip(p.storeCards, i.id) };
}

export function WalletCloud({ picks, onChange, onSearch }: { picks: WalletPicks; onChange: (p: WalletPicks) => void; onSearch?: () => void }) {
  const s = useStyles();
  const c = useColors();
  const { all, banks, wallets } = useIssuers();
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const top = [...banks.slice(0, TOP_BANKS), ...wallets.slice(0, TOP_WALLETS)];
  const shown = [...top, ...all.filter((i) => has(picks, i) && !top.includes(i))];
  const q = fold(query.trim());
  const results = q.length < 2 ? [] : all.filter((i) => !shown.includes(i) && [i.name, i.short, ...i.aliases].some((t) => fold(t).includes(q))).slice(0, RESULTS);

  // The field and what it finds open under the cloud: bring them above the keyboard.
  useEffect(() => {
    if (searching) onSearch?.();
  }, [searching, results.length, onSearch]);

  return (
    <View>
      <View style={s.wrap} accessibilityLabel="Bancos y billeteras">
        {shown.map((i) => (
          <BankPill key={i.id} issuer={i} selected={has(picks, i)} onPress={() => onChange(toggleIssuer(picks, i))} />
        ))}
        {!searching && (
          <Tappable
            accessibilityRole="button"
            accessibilityLabel="Buscar otro banco o billetera"
            onPress={() => {
              tapHaptic();
              setSearching(true);
            }}
            style={s.other}
            feedback={{ bg: [clear(c.enamelSunken), c.enamelSunken] }}
          >
            <Search size={16} color={c.inkMuted} />
            <T v="bodySm" weight="semibold" tone="muted">
              Otro
            </T>
          </Tappable>
        )}
        <Chip
          label="No tengo"
          selected={picks.none}
          onPress={() => onChange(picks.none ? { ...picks, none: false } : { banks: [], wallets: [], storeCards: [], none: true })}
          icon={picks.none ? <Check size={16} strokeWidth={2.8} color={c.onCobalt} /> : undefined}
        />
      </View>

      {searching && (
        <Animated.View entering={FadeIn.duration(200).reduceMotion(ReduceMotion.System)} style={s.search}>
          <TextField outlined autoFocus icon={<Search size={18} color={c.inkFaint} />} value={query} onChangeText={setQuery} placeholder="Buscar banco o billetera" accessibilityLabel="Buscar banco o billetera" />
          <View style={[s.wrap, s.results]}>
            {results.map((i) => (
              <BankPill
                key={i.id}
                issuer={i}
                selected={false}
                onPress={() => {
                  onChange(toggleIssuer(picks, i));
                  setQuery("");
                  setSearching(false);
                }}
              />
            ))}
          </View>
          {q.length >= 2 && !results.length && (
            <T v="bodySm" tone="muted" accessibilityLiveRegion="polite">
              No lo encontramos. Por ahora seguimos estos bancos y billeteras.
            </T>
          )}
        </Animated.View>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  other: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: HIT, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1.5, borderStyle: "dashed", borderColor: c.lineStrong },
  search: { marginTop: 16, gap: 12 },
  results: { minHeight: 0 },
}));
