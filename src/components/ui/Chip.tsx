import { Check } from "./icons";
import { type ReactNode, useState } from "react";
import { View } from "react-native";
import Animated, { type EntryAnimationsValues, interpolateColor, ReduceMotion, useAnimatedStyle, withTiming } from "react-native-reanimated";
import { DUR, EASE_STANDARD, font, HIT, makeStyles, radius, type, useColors } from "@/theme";
import { tapHaptic } from "./haptics";
import { APressable, clear, useSelect, usePress } from "./press";
import { T } from "./Text";

/**
 * Outlined pill. Selected = filled ink. role=checkbox (multi) or radio. With `action`, what a tap does said in words
 * ("Sumar yerba"): it isn't a choice but a button, and that is its spoken name.
 */
export function Chip({ label, selected = false, onPress, multi = true, disabled, icon, action }: { label: string; selected?: boolean; onPress: () => void; multi?: boolean; disabled?: boolean; icon?: ReactNode; action?: string }) {
  const s = useStyles();
  const c = useColors();
  const sel = useSelect(selected);
  const press = usePress({ scale: 0.97, disabled });
  // Selection eases (220 ms) instead of snapping: fill, outline and label together.
  const box = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(sel.get(), [0, 1], [c.enamelRaised, c.cobalt]),
    borderColor: interpolateColor(sel.get(), [0, 1], [c.line, c.cobalt]),
  }));
  const text = useAnimatedStyle(() => ({ color: interpolateColor(sel.get(), [0, 1], [c.ink, c.onCobalt]) }));
  // An icon that comes with the selection (a check) grows in like OptionCard's mark, but only when it
  // arrives after the chip is on screen: chips already ticked as the step opens show it still.
  const [firstIcon] = useState(!!icon);
  const [iconChanged, setIconChanged] = useState(false);
  if (!iconChanged && !!icon !== firstIcon) setIconChanged(true);
  return (
    <APressable
      accessibilityRole={action ? "button" : multi ? "checkbox" : "radio"}
      accessibilityState={action ? { disabled } : { checked: selected, disabled }}
      accessibilityLabel={action}
      disabled={disabled}
      {...press.handlers}
      onPress={() => {
        tapHaptic();
        onPress();
      }}
      style={[s.chip, box, press.style, disabled && { opacity: 0.55 }]}
    >
      {icon ? (
        <Animated.View entering={iconChanged ? iconPop : undefined} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          {icon}
        </Animated.View>
      ) : null}
      <Animated.Text maxFontSizeMultiplier={1.6} style={[type.bodySm, { fontFamily: font.semibold }, text]}>
        {label}
      </Animated.Text>
    </APressable>
  );
}

/**
 * OptionCard's pop for a chip's icon: from 40 % and transparent to full, with the chip's colour ease.
 * Only on the way in: on the way out the label takes the icon's place at once, and a fading ghost
 * would sit on top of it.
 */
function iconPop(_: EntryAnimationsValues) {
  "worklet"; // a layout animation runs on the UI thread
  const config = { duration: DUR.state, easing: EASE_STANDARD, reduceMotion: ReduceMotion.System };
  return {
    initialValues: { opacity: 0, transform: [{ scale: 0.4 }] },
    animations: { opacity: withTiming(1, config), transform: [{ scale: withTiming(1, config) }] },
  };
}

interface OptionCardProps {
  selected: boolean;
  onPress: () => void;
  label: string;
  helper?: ReactNode;
  icon?: ReactNode;
  multi?: boolean;
  disabled?: boolean;
  children?: ReactNode;
  /** What a non-text `helper` says, for screen readers. */
  a11yHelper?: string;
}

/** Choice row: hairline card; selected = ink outline plus a filled mark (radio dot or check). */
export function OptionCard({ selected, onPress, label, helper, icon, multi, disabled, children, a11yHelper }: OptionCardProps) {
  const s = useStyles();
  const c = useColors();
  const sel = useSelect(selected);
  const press = usePress({ bg: [c.enamelRaised, c.enamelSunken], disabled });
  const card = useAnimatedStyle(() => ({ borderColor: interpolateColor(sel.get(), [0, 1], [c.line, c.ink]) }));
  const mark = useAnimatedStyle(() =>
    multi
      ? { backgroundColor: interpolateColor(sel.get(), [0, 1], [clear(c.cobalt), c.cobalt]), borderColor: interpolateColor(sel.get(), [0, 1], [c.lineStrong, c.cobalt]) }
      : { borderColor: interpolateColor(sel.get(), [0, 1], [c.lineStrong, c.ink]) },
  );
  // The check / dot grows in from the middle of the mark.
  const pop = useAnimatedStyle(() => ({ opacity: sel.get(), transform: [{ scale: 0.4 + 0.6 * sel.get() }] }));
  return (
    <APressable
      accessibilityRole={multi ? "checkbox" : "radio"}
      accessibilityState={{ checked: selected, disabled }}
      accessibilityLabel={typeof helper === "string" ? `${label}. ${helper}` : a11yHelper ? `${label}. ${a11yHelper}` : label}
      disabled={disabled}
      {...press.handlers}
      onPress={() => {
        tapHaptic();
        onPress();
      }}
      style={[s.option, selected && s.optionOn, card, press.style, disabled && { opacity: 0.5 }]}
    >
      {icon}
      <View style={s.fillShrink}>
        <T v="title">{label}</T>
        {helper ? typeof helper === "string" ? <T v="label" tone="muted" weight="regular" style={s.marginTop2}>{helper}</T> : helper : null}
        {children}
      </View>
      <Animated.View style={[s.mark, mark]}>
        <Animated.View style={pop}>{multi ? <Check size={14} strokeWidth={3} color={c.onCobalt} /> : <View style={s.dot} />}</Animated.View>
      </Animated.View>
    </APressable>
  );
}

type TagTone = "now" | "new" | "ok" | "warn" | "danger" | "quiet";

/** Small rounded label. Color only where it carries meaning, always with words. */
export function Tag({ label, tone = "quiet", icon }: { label: string; tone?: TagTone; icon?: ReactNode }) {
  const s = useStyles();
  const c = useColors();
  const [bg, fg] = {
    now: [c.accentTint, c.accent],
    new: [c.accentTint, c.accent],
    ok: [c.albahacaTint, c.albahacaInk],
    warn: [c.yemaTint, c.yemaInk],
    danger: [c.tomateTint, c.tomateInk],
    quiet: [c.enamelSunken, c.inkMuted],
  }[tone];
  return (
    <View style={[s.tag, { backgroundColor: bg }]}>
      {icon}
      <T style={[s.tagLabel, { color: fg }]} weight="bold">
        {label}
      </T>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: HIT,
    paddingHorizontal: 16,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: c.line,
    backgroundColor: c.enamelRaised,
  },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 64,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: c.line,
    backgroundColor: c.enamelRaised,
  },
  optionOn: { borderWidth: 2, paddingHorizontal: 15.5, paddingVertical: 13.5 },
  mark: { width: 24, height: 24, borderRadius: 12, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: c.ink },
  fillShrink: { flex: 1, minWidth: 0 },
  marginTop2: { marginTop: 2 },
  tag: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.xs, alignSelf: "flex-start" },
  tagLabel: { fontSize: 12, lineHeight: 18, letterSpacing: 0.24 },
}));
