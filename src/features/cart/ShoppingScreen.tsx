// «Ir al súper con la lista»: the week's list in the hand, in the aisles. Big rows that tick with a thumb, no
// prices (the shelf has its own) and nothing asked to the network. What a tick means: lib/shopping-list.ts.

import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { router, useLocalSearchParams } from "expo-router";
import { memo, useCallback, useEffect, useRef } from "react";
import { Platform, ScrollView, View } from "react-native";
import Animated, { interpolateColor, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Doodle, IconButton, notifyHaptic, Screen, T, tapHaptic, Tappable } from "@/components/ui";
import { Check, ChevronLeft, TriangleAlert, WheatOff } from "@/components/ui/icons";
import { track } from "@/lib/analytics";
import { type AppState, markShopped, setState, useAppState } from "@/lib/app-state";
import { cancelHandoff, endFollowUp } from "@/lib/handoff-followup";
import { warnInDev } from "@/lib/log";
import { avoidPhrase, needsTaccLabel, shoppingAisles, type ShoppingLine, shoppingLines, taccNote, tweakPicked } from "@/lib/shopping-list";
import type { Plan, Profile } from "@/lib/types";
import { showToast } from "@/lib/ui-store";
import { EASE_OUT_EXPO, makeStyles, useColors } from "@/theme";
import { AisleHeader } from "./AisleHeader";
import { CartSkeleton, EmptyCart } from "./CartStates";
import { usedByPhrase } from "./model";

const KEEP_AWAKE_TAG = "lista";
/** Ticks in one visit that count as using the list, not as trying it. */
const USED_AT = 5;
/** Share of the list that can be missing from a finished shopping. */
const LEFT_OUT = 0.2;
/** Without a touch for this long, the screen may go off. */
const AWAKE_MS = 5 * 60_000;

/** Between two ticks, longer than this is another visit. */
const VISIT_GAP_MS = 60 * 60_000;
const newVisit = () => ({ ticks: new Set<string>(), first: 0, last: 0, sent: false });

export function ShoppingScreen() {
  const app = useAppState();
  if (!app) return <CartSkeleton />;
  if (!app.plan || !app.profile) return <EmptyCart />;
  return <Shopping app={app} plan={app.plan} profile={app.profile} />;
}

function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace("/compras");
}

function Shopping({ app, plan, profile }: { app: AppState; plan: Plan; profile: Profile }) {
  const s = useStyles();
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { desde } = useLocalSearchParams<{ desde?: string }>();
  const lines = shoppingLines(plan, app.tweaks);
  const aisles = shoppingAisles(lines);
  const picked = lines.filter((l) => l.picked).length;
  const celiac = profile.avoidAllergens.includes("gluten");
  const avoid = avoidPhrase(profile.avoidAllergens);

  // The screen stays on while the list is being used; left alone it goes off as usual, so a phone back in the pocket
  // doesn't tick rows on its own.
  const awake = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stayOn = useCallback(() => {
    if (Platform.OS === "web") return;
    if (awake.current) clearTimeout(awake.current);
    else activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(warnInDev("no pudimos mantener la pantalla prendida"));
    awake.current = setTimeout(letGo, AWAKE_MS);
    function letGo() {
      awake.current = null;
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch(warnInDev("no pudimos soltar la pantalla"));
    }
  }, []);
  useEffect(() => {
    stayOn();
    return () => {
      if (!awake.current) return;
      clearTimeout(awake.current);
      awake.current = null;
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch(warnInDev("no pudimos soltar la pantalla"));
    };
  }, [stayOn]);

  // Read by the rows' stable callback and by the events.
  const latest = useRef({ app, plan, lines });
  useEffect(() => {
    latest.current = { app, plan, lines };
  });

  const source = desde === "llevar" ? "handoff" : "cart";
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    const { app: a, lines: ls } = latest.current;
    track("Shopping List Opened", { store: a.store, source, lines: ls.length, picked: ls.filter((l) => l.picked).length });
  }, [source]);

  // One «Shopping List Used» per visit: trying it at home on Sunday must not use up Saturday's shopping.
  const visit = useRef(newVisit());

  const onTick = useCallback((id: string, on: boolean) => {
    const { app: a, plan: p, lines: ls } = latest.current;
    const line = ls.find((l) => l.ingredientId === id);
    if (!line || line.picked === on) return;
    const rest = ls.filter((l) => l !== line && !l.picked);
    const done = on && !rest.length;
    if (on && !rest.some((l) => l.category === line.category)) notifyHaptic("success");
    else tapHaptic();
    setState((st) => ({ tweaks: tweakPicked(st.tweaks, p, line, on) }));
    // Nearly all of it (there's always something the store doesn't have): the week counts as bought, as when the list
    // goes to the store. No more reminders to shop, and no leftovers of what wasn't ticked.
    if (on && rest.length <= ls.length * LEFT_OUT) markShopped({ planId: p.id, notBought: rest.map((l) => l.ingredientId) });
    if (done) showToast("Listo, tenés todo.");
    if (!on) return;
    // Buying in person: «¿Llegó todo al carrito?» about a cart opened before isn't the question any more.
    cancelHandoff();
    endFollowUp();
    const now = Date.now();
    // The app can stay on this screen for days: a tick long after the last one is another visit.
    if (now - visit.current.last > VISIT_GAP_MS) visit.current = newVisit();
    const v = visit.current;
    v.last = now;
    v.first ||= now;
    v.ticks.add(id);
    if (v.sent || (v.ticks.size < USED_AT && !done)) return;
    v.sent = true;
    track("Shopping List Used", {
      store: a.store,
      lines: ls.length,
      picked: ls.length - rest.length,
      min_since_plan: Math.max(0, Math.round((now - Date.parse(p.createdAt)) / 60_000)),
      ticking_s: Math.round((now - v.first) / 1000),
    });
  }, []);

  return (
    <Screen static>
      {/* Out of the scroll: how much is left stays in sight in every aisle. */}
      <View style={s.head}>
        <IconButton label="Volver" onPress={goBack}>
          <ChevronLeft size={22} color={c.ink} />
        </IconButton>
        <View style={s.fill}>
          {/* The figure looked at in every aisle leads; the screen's name steps back. */}
          {lines.length > 0 && (
            <T v="day" tabular>
              {picked} de {lines.length} en el changuito
            </T>
          )}
          <T v="bodySm" tone="muted" accessibilityRole="header">
            En el súper
          </T>
        </View>
      </View>
      {!!avoid && lines.length > 0 && (
        <View style={s.avoid}>
          <TriangleAlert size={18} color={c.yemaInk} style={s.marginTop2} />
          <T v="bodySm" tone="yema" weight="semibold" style={s.fill}>
            En envasados y fiambres, fijate que no tengan {avoid}.
          </T>
        </View>
      )}
      <ScrollView showsVerticalScrollIndicator={false} onTouchStart={stayOn} contentContainerStyle={{ paddingBottom: insets.bottom + 88 }}>
        {aisles.map((a) => (
          <View key={a.id}>
            <AisleHeader title={a.label} count={a.lines.filter((l) => !l.picked).length} total={a.lines.length} />
            {a.lines.map((l) => (
              <ShoppingRow key={l.ingredientId} id={l.ingredientId} name={l.name} amount={l.amount} forWhat={usedByPhrase(l.usedBy)} tacc={celiac ? taccNote(l.ingredientId, l.category) : null} label={needsTaccLabel(l.ingredientId, l.category)} picked={l.picked} onTick={onTick} />
            ))}
          </View>
        ))}
        {lines.length ? (
          <T v="meta" tone="faint" style={s.footer}>
            Sal, aceite y especias no están en la lista.
          </T>
        ) : (
          <View style={s.empty}>
            <Doodle name="changuito" size={128} draw />
            <T v="bodyLg" tone="muted" center>
              Ya tenés en casa todo lo de esta semana.
            </T>
          </View>
        )}
      </ScrollView>
    </Screen>
  );
}

interface RowProps extends Pick<ShoppingLine, "name" | "amount" | "picked"> {
  id: string;
  forWhat: string;
  /** What a celiac household has to look at on this one (shopping-list.ts `taccNote`). */
  tacc: string | null;
  /** It's on the label (Sin TACC), not advice on the cut. */
  label: boolean;
  onTick: (id: string, on: boolean) => void;
}

/** The whole row ticks: one thumb, the other hand on the trolley. */
const ShoppingRow = memo(function ShoppingRow({ id, name, amount, forWhat, tacc, label, picked, onTick }: RowProps) {
  const s = useStyles();
  const c = useColors();
  return (
    <Tappable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: picked }}
      accessibilityLabel={[name, amount, tacc, forWhat].filter(Boolean).join(", ")}
      onPress={() => onTick(id, !picked)}
      style={s.row}
    >
      <Mark on={picked} />
      <View style={s.fill}>
        <T v="title" tone={picked ? "faint" : "ink"} style={picked && s.struck}>
          {name}
        </T>
        <T tone={picked ? "faint" : "ink"} style={s.marginTop2}>
          {amount}
          {!!forWhat && (
            <T v="bodySm" tone={picked ? "faint" : "muted"}>
              {" "}
              · {forWhat}
            </T>
          )}
        </T>
        {/* Also once ticked: it may already be in the trolley when the household says so. */}
        {tacc && (
          <View style={s.tacc}>
            {/* Yellow is for what's still to check: ticked, or only advice, it says the same quietly. */}
            <WheatOff size={16} color={picked ? c.inkFaint : label ? c.yemaInk : c.inkMuted} />
            <T v="bodySm" tone={picked ? "faint" : label ? "yema" : "muted"} weight={label && !picked ? "semibold" : undefined}>
              {tacc}
            </T>
          </View>
        )}
      </View>
    </Tappable>
  );
});

function Mark({ on }: { on: boolean }) {
  const s = useStyles();
  const c = useColors();
  const p = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    p.set(withTiming(on ? 1 : 0, { duration: 160, easing: EASE_OUT_EXPO, reduceMotion: ReduceMotion.System }));
  }, [on, p]);
  const [bg, off, full] = [c.enamel, c.lineStrong, c.cobalt];
  const disc = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(p.get(), [0, 1], [bg, full]), borderColor: interpolateColor(p.get(), [0, 1], [off, full]) }));
  const check = useAnimatedStyle(() => ({ opacity: p.get(), transform: [{ scale: 0.6 + 0.4 * p.get() }] }));
  return (
    <Animated.View style={[s.mark, disc]}>
      <Animated.View style={check}>
        <Check size={18} strokeWidth={3} color={c.onCobalt} />
      </Animated.View>
    </Animated.View>
  );
}

const useStyles = makeStyles((c) => ({
  head: { flexDirection: "row", alignItems: "center", gap: 12, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: c.line },
  avoid: { flexDirection: "row", gap: 8, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: c.line },
  empty: { alignItems: "center", gap: 16, marginTop: 64 },
  row: { flexDirection: "row", alignItems: "center", gap: 16, minHeight: 68, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: c.line },
  mark: { width: 32, height: 32, borderRadius: 16, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  struck: { textDecorationLine: "line-through" },
  tacc: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
  footer: { marginTop: 32 },
  fill: { flex: 1, minWidth: 0 },
  marginTop2: { marginTop: 2 },
}));
