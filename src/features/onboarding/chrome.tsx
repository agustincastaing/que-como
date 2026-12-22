// The frame around each onboarding question: back and progress (or the step's
// name when editing from Vos) on top, the primary action and why it's blocked below.

import { ChevronLeft, TriangleAlert, X } from "@/components/ui/icons";
import { type ReactNode, useEffect } from "react";
import { type StyleProp, View, type ViewStyle } from "react-native";
import Animated, { type AnimatedStyle, FadeIn, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, IconButton, T, tapHaptic } from "@/components/ui";
import { EASE_OUT_EXPO, HIT, makeStyles, radius, useColors } from "@/theme";

const topInset = (inset: number) => Math.max(inset, 12);
const bottomInset = (inset: number) => Math.max(inset, 16);

/** What the header and the footer (without a note) take, for whoever lays something out between them. */
export const headerHeight = (inset: number) => topInset(inset) + HIT + 12;
export const footerHeight = (inset: number) => 1 + 16 + 56 + bottomInset(inset);

interface HeaderProps {
  editing: boolean;
  /** The step's name, shown instead of the progress when editing. */
  title: string;
  index: number;
  total: number;
  onBack: () => void;
}

export function OnboardingHeader({ editing, title, index, total, onBack }: HeaderProps) {
  const s = useStyles();
  const c = useColors();
  const insets = useSafeAreaInsets();
  // Progress fill: a full-width pill slid in from the left (a transform, so no layout pass per frame
  // and the round cap keeps its shape), in step with the question's slide.
  const progress = useSharedValue((index + 1) / total);
  useEffect(() => {
    progress.set(withTiming((index + 1) / total, { duration: 300, easing: EASE_OUT_EXPO, reduceMotion: ReduceMotion.System }));
  }, [index, total, progress]);
  // Reanimated can't animate a percentage translate on the UI thread (it throws and kills the app), so slide by the measured track width.
  const trackW = useSharedValue(0);
  const fillStyle = useAnimatedStyle(() => ({ opacity: trackW.get() ? 1 : 0, transform: [{ translateX: (progress.get() - 1) * trackW.get() }] }));

  return (
    <View style={[s.header, { paddingTop: topInset(insets.top) }]}>
      <IconButton
        label={editing ? "Cancelar" : index === 0 ? "Volver al inicio" : "Volver al paso anterior"}
        onPress={() => {
          tapHaptic();
          onBack();
        }}
      >
        {editing ? <X size={20} color={c.ink} /> : <ChevronLeft size={22} color={c.ink} />}
      </IconButton>
      {editing ? (
        <T v="title" accessibilityRole="header" style={s.title} numberOfLines={2}>
          {title}
        </T>
      ) : (
        <View
          style={s.track}
          onLayout={(e) => trackW.set(e.nativeEvent.layout.width)}
          accessibilityRole="progressbar"
          accessibilityLabel="Progreso"
          accessibilityValue={{ min: 1, max: total, now: index + 1, text: `Paso ${index + 1} de ${total}` }}
        >
          <Animated.View style={[s.fill, fillStyle]} />
        </View>
      )}
    </View>
  );
}

interface FooterProps {
  note?: ReactNode;
  label: string;
  onPress: () => void;
  disabled: boolean;
  /** Why "Continuar" is off. */
  blockedReason: string | null;
  /** Editing with nothing changed yet. */
  unchanged: boolean;
  /** The button's shake (useShake), for a "Continuar" that can't go on yet. */
  shakeStyle?: StyleProp<AnimatedStyle<ViewStyle>>;
}

export function OnboardingFooter({ note, label, onPress, disabled, blockedReason, unchanged, shakeStyle }: FooterProps) {
  const s = useStyles();
  const c = useColors();
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.footer, { paddingBottom: bottomInset(insets.bottom) }]}>
      {note}
      {/* No tick of its own: onPress decides between the tick of going on and the warning of a refusal. */}
      <Animated.View style={shakeStyle}>
        <Button label={label} onPress={onPress} disabled={disabled} haptic={false} accessibilityHint={blockedReason ?? (unchanged ? "Cambiá algo para guardar." : undefined)} />
      </Animated.View>
      {blockedReason && (
        <Animated.View entering={FadeIn.duration(200).reduceMotion(ReduceMotion.System)} style={s.blocked} accessibilityLiveRegion="polite">
          <TriangleAlert size={16} color={c.tomateInk} style={s.blockedIcon} />
          <T v="bodySm" tone="tomate" style={s.blockedText}>
            {blockedReason}
          </T>
        </Animated.View>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  header: { flexDirection: "row", alignItems: "center", gap: 16, paddingHorizontal: 24, paddingBottom: 12, backgroundColor: c.enamel },
  title: { flex: 1 },
  track: { flex: 1, height: 4, borderRadius: radius.pill, overflow: "hidden", backgroundColor: c.enamelSunken },
  fill: { width: "100%", height: "100%", borderRadius: radius.pill, backgroundColor: c.cobalt },
  footer: { borderTopWidth: 1, borderTopColor: c.line, backgroundColor: c.enamel, paddingHorizontal: 24, paddingTop: 16 },
  blocked: { flexDirection: "row", justifyContent: "center", gap: 6, marginTop: 12 },
  blockedIcon: { marginTop: 3 },
  blockedText: { flexShrink: 1 },
}));
