// Bienvenida: a table full of dishes that turns under the finger, the promise and one button. The dish that
// comes to the front says its name and what a portion costs.

import { Redirect, router, useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ScrollView, useWindowDimensions, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { ReduceMotion, useAnimatedReaction, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { Button, Scribble, softHaptic, T } from "@/components/ui";
import { type Camera, handTable, useCamera } from "@/features/table/camera";
import { MiddleFigure, Table } from "@/features/table/Table";
import { track } from "@/lib/analytics";
import { hasRecoveredProfile, useAppState } from "@/lib/app-state";
import { recipesById } from "@/lib/catalog";
import { costPerPortion } from "@/lib/derive";
import { formatArs } from "@/lib/format";
import { DUR, makeStyles } from "@/theme";
import { trackOnboardingStarted } from "./analytics";
import { primeDraft } from "./draft";
import { WELCOME_DISHES } from "./welcome-dishes";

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

const COUNT = WELCOME_DISHES.length;
/** One plate's share of the turn. */
const STEP = (2 * Math.PI) / COUNT;
/** How hard a flick can send it (radians per second). */
const MAX_PUSH = 12;
const WORDS_OUT_MS = 130;

/** The place that's at the front (the bottom of the screen) when the table is at `rot`. */
export function nearestPlate(rot: number) {
  "worklet";
  // Place 0 starts on top: half a turn brings it to the front.
  const i = Math.round((Math.PI - rot) / STEP) % COUNT;
  return (i + COUNT) % COUNT;
}

function WelcomeScreen() {
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // The copy and the button take what they need; the table fills what's left above them.
  const [copyTop, setCopyTop] = useState(0);
  const top = Math.max(insets.top, 20) + 28;
  const bottom = (copyTop || height * 0.7) - 12;
  const r = Math.max(110, Math.min(width * 0.636, (bottom - top) / 2, 300));
  const camera = useCamera({ x: width / 2, y: bottom - r, r, hub: 0.385, spin: 0.16 });
  const front = useFrontPlate(camera);
  const recipe = recipesById.get(WELCOME_DISHES[front].recipeId);
  const price = recipe ? `aprox. ${formatArs(costPerPortion(recipe))} por porción` : "";

  // Only here: the returning-user redirect above never counts as a welcome.
  useEffect(() => {
    track("Welcome Viewed");
    primeDraft();
  }, []);

  // The words go before the next screen's come: the two would read as one on top of the other. Back again, they return.
  const words = useSharedValue(1);
  const wordsStyle = useAnimatedStyle(() => ({ opacity: words.get() }));
  const going = useRef(false);

  // While it's covered by the questions it holds no plates: seven full-size photos less in memory.
  const focused = useIsFocused();
  useEffect(() => {
    if (!focused) return;
    going.current = false;
    words.set(withTiming(1, { duration: DUR.state, reduceMotion: ReduceMotion.System }));
  }, [focused, words]);
  const start = () => {
    if (going.current) return;
    going.current = true;
    trackOnboardingStarted();
    words.set(withTiming(0, { duration: WORDS_OUT_MS, reduceMotion: ReduceMotion.System }));
    setTimeout(() => {
      // The next screen picks the table up where it is, with a push that carries the plates away.
      handTable(camera, 5);
      router.navigate("/empezar");
    }, WORDS_OUT_MS);
  };
  const pan = useSpin(camera, r);

  return (
    <View style={s.root}>
      {/* Until the copy is measured the table doesn't know its size: nothing to show yet (one frame). */}
      {copyTop > 0 && <Table camera={camera} r={r} welcome dishes={focused ? WELCOME_DISHES : null} middleKey={recipe?.id} middle={recipe && <MiddleFigure figure={recipe.name} caption={price} />} middleLabel={recipe && `${recipe.name}, ${price}`} />}
      {/* Scrolls only when Dynamic Type makes the copy taller than the room under the table. */}
      <ScrollView style={s.fill} contentContainerStyle={[s.column, s.grow]} showsVerticalScrollIndicator={false} bounces={false}>
        <Animated.View style={[{ marginTop: Math.max(insets.top, 20) + 4 }, wordsStyle]}>
          <T v="titleLg" weight="heavy" accessibilityRole="header" style={s.wordmark}>
            Qué Como
          </T>
        </Animated.View>
        <GestureDetector gesture={pan}>
          <View style={s.stage} collapsable={false} />
        </GestureDetector>
        <Animated.View style={[s.copy, wordsStyle]} onLayout={(e) => setCopyTop(e.nativeEvent.layout.y)}>
          <View style={s.headline} accessible accessibilityRole="header" accessibilityLabel="La semana resuelta.">
            <T v="display">La semana </T>
            {/* The word and its full stop go together to the next line when it doesn't fit. */}
            <View style={s.word}>
              <Scribble>resuelta</Scribble>
              <T v="display">.</T>
            </View>
          </View>
          <T v="bodyLg" tone="muted" style={s.lede}>
            Qué cocinar, cuánto sale y en qué súper te sale menos.
          </T>
        </Animated.View>
      </ScrollView>

      <View style={[s.column, s.dock, { paddingBottom: Math.max(insets.bottom, 20) }]}>
        <Button label="Empezar" onPress={start} />
      </View>
    </View>
  );
}

/** Which plate is at the front, as React state; a notch in the hand for each one that passes while a finger moves it. */
function useFrontPlate({ rot, push, held }: Camera) {
  const [front, setFront] = useState(() => nearestPlate(0));
  const [passed] = useState(() => (i: number, byHand: boolean) => {
    setFront(i);
    if (byHand) softHaptic();
  });
  useAnimatedReaction(
    () => nearestPlate(rot.get()),
    (now, before) => {
      if (now !== before) scheduleOnRN(passed, now, before !== null && (held.get() || Math.abs(push.get()) > 0.4));
    },
  );
  return front;
}

/** Turns the table with a finger; let go, it keeps the speed it had. */
function useSpin({ x, y, rot, push, held }: Camera, r: number) {
  return usePanGesture({
    minDistance: 3,
    onActivate: () => {
      "worklet";
      held.set(true);
      push.set(0);
    },
    onUpdate: (e) => {
      "worklet";
      const px = e.absoluteX - x.get();
      const py = e.absoluteY - y.get();
      // Close to the centre a small move would be half a turn: the arm is never shorter than a third of the table.
      const arm = Math.max(px * px + py * py, (r * r) / 9);
      rot.set(rot.get() + (px * e.changeY - py * e.changeX) / arm);
    },
    onDeactivate: (e) => {
      "worklet";
      const px = e.absoluteX - x.get();
      const py = e.absoluteY - y.get();
      const arm = Math.max(px * px + py * py, (r * r) / 9);
      push.set(Math.max(-MAX_PUSH, Math.min(MAX_PUSH, (px * e.velocityY - py * e.velocityX) / arm)));
    },
    onFinalize: () => {
      "worklet";
      held.set(false);
    },
  });
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.enamel },
  column: { width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 20 },
  grow: { flexGrow: 1 },
  wordmark: { fontSize: 22, lineHeight: 26, letterSpacing: -0.4 },
  // The table is drawn under this: it only takes the finger.
  stage: { flexGrow: 1, minHeight: 260, marginHorizontal: -20 },
  // Its own ground: with large text it scrolls up over the table.
  copy: { flexShrink: 0, paddingBottom: 20, backgroundColor: c.enamel, marginHorizontal: -20, paddingHorizontal: 20 },
  headline: { flexDirection: "row", flexWrap: "wrap" },
  word: { flexDirection: "row" },
  lede: { marginTop: 12, maxWidth: 340 },
  dock: { paddingTop: 12, backgroundColor: c.enamel },
  fill: { flex: 1 },
}));
