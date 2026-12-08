// Bienvenida: the dish, the promise (the week's three decisions), three facts that back it, and one button.

import { Redirect, router } from "expo-router";
import { useEffect } from "react";
import { ScrollView, View } from "react-native";
import Animated, { FadeIn, FadeInDown, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, DishPhoto, Doodle, Scribble, T } from "@/components/ui";
import { BadgePercent, Store, WheatOff } from "@/components/ui/icons";
import { track } from "@/lib/analytics";
import { hasRecoveredProfile, useAppState } from "@/lib/app-state";
import { recipesById } from "@/lib/catalog";
import { costPerPortion } from "@/lib/derive";
import { formatArs } from "@/lib/format";
import { EASE_OUT_EXPO, makeStyles, radius, useColors } from "@/theme";
import { trackOnboardingStarted } from "./analytics";
import { PROOF_POINTS, type ProofIcon } from "./welcome-copy";

const HERO_ID = "milanesas-con-pure";

const setDown = FadeInDown.delay(100).duration(520).easing(EASE_OUT_EXPO).reduceMotion(ReduceMotion.System);

const PROOF_ICON = { store: Store, promo: BadgePercent, tacc: WheatOff } satisfies Record<ProofIcon, unknown>;

export function Welcome() {
  const app = useAppState();
  // A saved profile we couldn't trust after an update: answer again, with what we kept pre-filled.
  if (app && hasRecoveredProfile()) return <Redirect href="/empezar" />;
  // A returning user with a plan goes straight to the week.
  if (app?.plan) return <Redirect href="/semana" />;
  // The app was closed while the first week was being put together: finish that, not the questions again.
  if (app?.profile) return <Redirect href="/armando" />;
  return <WelcomeScreen />;
}

function WelcomeScreen() {
  const s = useStyles();
  const c = useColors();
  const insets = useSafeAreaInsets();
  const recipe = recipesById.get(HERO_ID);
  // Only here: the returning-user redirect above never counts as a welcome.
  useEffect(() => {
    track("Welcome Viewed");
  }, []);

  return (
    <View style={s.root}>
      {/* Scrolls only when Dynamic Type or a short screen makes the copy taller than the screen; the photo gives way first. */}
      <ScrollView style={s.fill} contentContainerStyle={[s.column, s.grow, { paddingTop: Math.max(insets.top, 20) }]} showsVerticalScrollIndicator={false}>
        <View style={s.masthead}>
          <T v="titleLg" weight="heavy" accessibilityRole="header" style={s.wordmark}>
            Qué Como
          </T>
          {/* Next to the name, off the photo (DESIGN.md: a doodle never sits on a dish). */}
          <Animated.View entering={FadeIn.delay(60).duration(260).reduceMotion(ReduceMotion.System)}>
            <Doodle name="olla" size={52} draw />
          </Animated.View>
        </View>

        {recipe && (
          <View style={s.figure}>
            <Animated.View entering={setDown} style={s.photoWrap}>
              <DishPhoto recipe={recipe} style={s.photo} transition={0} />
            </Animated.View>
            <View style={s.caption}>
              <T v="meta" weight="semibold" style={s.flexShrink1}>
                {recipe.name}
              </T>
              <T v="meta" tone="muted" tabular style={s.flexShrink0}>
                aprox. {formatArs(costPerPortion(recipe))} por porción
              </T>
            </View>
          </View>
        )}

        <View style={s.copy}>
          <T v="display" accessibilityRole="header">
            La semana <Scribble>resuelta</Scribble>.
          </T>
          <T v="bodyLg" tone="muted" style={s.lede}>
            Qué cocinar, cuánto sale y en qué súper te sale menos.
          </T>
          <View style={s.proofs}>
            {PROOF_POINTS.map(({ icon, text }) => {
              const Icon = PROOF_ICON[icon];
              return (
                <View key={icon} style={s.proof}>
                  <View style={s.proofIcon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                    <Icon size={18} strokeWidth={2} color={c.accent} />
                  </View>
                  <T v="bodySm" style={s.flexShrink1}>
                    {text}
                  </T>
                </View>
              );
            })}
          </View>
        </View>
      </ScrollView>
      {/* Behind the status bar: the photo and copy scroll under it when Dynamic Type makes the page taller. */}
      <View pointerEvents="none" style={[s.statusBackdrop, { height: insets.top }]} />

      <View style={[s.column, s.dock, { paddingBottom: Math.max(insets.bottom, 20) }]}>
        <Button
          label="Empezar"
          onPress={() => {
            trackOnboardingStarted();
            router.navigate("/empezar");
          }}
        />
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.enamel },
  column: { width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 20 },
  grow: { flexGrow: 1 },
  masthead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 52 },
  wordmark: { fontSize: 22, lineHeight: 26, letterSpacing: -0.4 },
  figure: { flex: 1, minHeight: 176, marginTop: 12 },
  photoWrap: { flex: 1, minHeight: 0 },
  photo: { flex: 1, borderRadius: radius.plate },
  caption: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", columnGap: 12, rowGap: 2, marginTop: 10 },
  copy: { flexShrink: 0, paddingTop: 24 },
  lede: { marginTop: 10, maxWidth: 340 },
  proofs: { marginTop: 20, gap: 10 },
  proof: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  // Centers the 18pt icon on the first line of bodySm (21.75pt).
  proofIcon: { width: 20, height: 21.75, alignItems: "center", justifyContent: "center" },
  dock: { paddingTop: 16, backgroundColor: c.enamel },
  fill: { flex: 1 },
  statusBackdrop: { position: "absolute", top: 0, left: 0, right: 0, backgroundColor: c.enamel },
  flexShrink1: { flexShrink: 1 },
  flexShrink0: { flexShrink: 0 },
}));
