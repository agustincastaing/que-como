// A figure whose digits roll to their new value, like a price board. For money
// and counts that change under the finger (a total while ticking the list, the
// budget while dragging). It never animates on mount, only when `text` changes.
// Each digit is a clipped column translated on the UI thread; everything that
// isn't a digit ("$", ".", spaces) is plain text. Reduce Motion: the column jumps.

import { useEffect, useRef, useState } from "react";
import { type LayoutChangeEvent, type StyleProp, StyleSheet, type TextStyle, useWindowDimensions, View, type ViewStyle } from "react-native";
import Animated, { FadeIn, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { EASE_OUT_EXPO, type } from "@/theme";
import { MAX_TEXT_SCALE, T, type TProps } from "./Text";

/** 0–9 and 0 again: between 9 and the next 0 the column shows the wheel closing. */
const WHEEL = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];
const ROLL_MS = 420;
const ENTER = FadeIn.duration(180).reduceMotion(ReduceMotion.System);

export interface RollSlot {
  /**
   * Position counted from the decimal comma: "i0" is the units, "i1" the tens (separators included), "d0" the
   * first decimal. A digit keeps its column when the figure gains a thousand ("$ 9.990" → "$ 10.200") or a
   * decimal ("2" → "2,5").
   */
  key: string;
  char: string;
  /** 0–9, or null for anything that isn't a digit. */
  digit: number | null;
}

/** "$ 52.380" → one slot per character. es-AR figures: "." groups thousands, "," starts the decimals. */
export function rollSlots(text: string): RollSlot[] {
  const chars = Array.from(text);
  const comma = chars.lastIndexOf(",");
  const units = comma === -1 ? chars.length : comma;
  return chars.map((char, i) => ({
    key: i === comma ? "c" : i < units ? `i${units - 1 - i}` : `d${i - units - 1}`,
    char,
    digit: char >= "0" && char <= "9" ? Number(char) : null,
  }));
}

export interface RollingNumberProps extends Pick<TProps, "v" | "tone" | "weight"> {
  /** The figure, already formatted (formatArs, formatNumber…). */
  text: string;
  /** Text style for every character (size, colour). Layout goes in `containerStyle`. */
  style?: StyleProp<TextStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  /** Read instead of the figure (VoiceOver never sees the columns). */
  accessibilityLabel?: string;
}

/** Hanken Grotesk's "$" is the tallest of a figure: on a line shorter than this, over its size, its stroke and the round tops don't fit. */
const LEAST_LINE = 1.12;

/**
 * iOS cuts a Text at its own edges, and takes what a tight line lacks from the top. The big figure (72 on a line of
 * 72) is drawn on the least line that holds it; `lift` is how much taller that is, for the row to give back above.
 */
export function headroom(v: TProps["v"] = "body", style?: StyleProp<TextStyle>) {
  const { fontSize, lineHeight } = StyleSheet.flatten([type[v], style]) as { fontSize: number; lineHeight: number };
  const least = Math.ceil(fontSize * LEAST_LINE);
  return lineHeight < fontSize * LEAST_LINE ? { lineHeight: least, lift: least - lineHeight } : null;
}

export function RollingNumber({ text, v, tone, weight, style, containerStyle, accessibilityLabel }: RollingNumberProps) {
  // One line's height and one digit's width at the user's text size, measured from a hidden "0".
  const [box, setBox] = useState({ line: 0, digit: 0 });
  // Columns that mount with the first measured render are already the figure: only later ones (the figure grew) fade in.
  const [armed, setArmed] = useState(false);
  const measured = (e: LayoutChangeEvent) => {
    setBox({ line: e.nativeEvent.layout.height, digit: e.nativeEvent.layout.width });
    // A frame later: by then the first columns are mounted, without their fade.
    requestAnimationFrame(() => setArmed(true));
  };
  const { fontScale } = useWindowDimensions();
  const room = headroom(v, style);
  // On top of the margin the caller gave the row.
  const marginTop = room && Number(StyleSheet.flatten(containerStyle)?.marginTop ?? 0) - room.lift * Math.min(fontScale, MAX_TEXT_SCALE);
  const lined = room ? [style, { lineHeight: room.lineHeight }] : style;
  const textProps = { v, tone, weight, tabular: true, style: [lined, s.bleed] } as const;
  const slots = rollSlots(text);
  const digitCount = slots.filter((x) => x.digit !== null).length;

  return (
    <View style={[s.row, containerStyle, marginTop !== null && { marginTop }]} accessible accessibilityRole="text" accessibilityLabel={accessibilityLabel ?? text}>
      <T
        {...textProps}
        style={[lined, s.sizer]}
        onLayout={measured}
        importantForAccessibility="no"
        accessibilityElementsHidden
      >
        0
      </T>
      {box.line === 0 ? (
        <T {...textProps}>{text}</T>
      ) : (
        slots.map((slot) =>
          slot.digit !== null ? (
            <Digit key={slot.key} digit={slot.digit} count={digitCount} line={box.line} fade={armed} textProps={textProps} />
          ) : SPACE.test(slot.char) ? (
            // A box, not a Text: a Text that is only a space measures as nothing on iOS.
            <View key={slot.key} style={{ width: box.digit * SPACE_OF_DIGIT }} />
          ) : (
            <T key={`${slot.key}:${slot.char}`} {...textProps}>
              {slot.char}
            </T>
          ),
        )
      )}
    </View>
  );
}

/** Regular, non-breaking and narrow non-breaking spaces (Intl puts U+00A0 after "$"). */
const SPACE = /^[ \u00a0\u202f]$/;
/** A word space next to a tabular digit, in this family. */
const SPACE_OF_DIGIT = 0.42;

/** How far to roll from one digit to another, the short way round the wheel: 9 → 0 is one step forward, 0 → 9 one back. */
export function rollStep(from: number, to: number): number {
  return ((((to - from + 5) % 10) + 10) % 10) - 5;
}

function Digit({ digit, count, line, fade, textProps }: { digit: number; count: number; line: number; fade: boolean; textProps: TProps }) {
  // A wheel, not a strip: its position keeps counting (…9, 10, 11…) and the column shows it modulo ten, so the
  // figure never reads as a number it isn't on the way (102.000 → 98.000 used to pass through "12.000").
  // Starts on its digit: a column that appears (the figure grew) fades in, it doesn't spin up from zero.
  const at = useSharedValue(digit);
  const target = useRef(digit);
  const columns = useRef(count);
  useEffect(() => {
    // Before the early return: a column whose digit didn't change must still learn the figure's new size.
    const resized = columns.current !== count;
    columns.current = count;
    const shown = ((target.current % 10) + 10) % 10;
    if (shown === digit) return;
    target.current += rollStep(shown, digit);
    // The figure gained or lost a column in this same change ($ 101.000 → $ 99.000): the columns that stay
    // jump to their digit. Rolling them next to a column that just vanished reads as "$ 01.000" for a moment.
    at.set(resized ? target.current : withTiming(target.current, { duration: ROLL_MS, easing: EASE_OUT_EXPO, reduceMotion: ReduceMotion.System }));
  }, [digit, count, at]);
  const column = useAnimatedStyle(() => {
    const p = at.get();
    return { transform: [{ translateY: -(p - Math.floor(p / 10) * 10) * line }] };
  });
  return (
    <Animated.View entering={fade ? ENTER : undefined} style={[s.clip, { height: line }]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Animated.View style={column}>
        {WHEEL.map((d, i) => (
          <T key={i} {...textProps} style={[textProps.style, { height: line }]}>
            {d}
          </T>
        ))}
      </Animated.View>
    </Animated.View>
  );
}

/** Heavy digits with negative tracking overhang their advance: the clip is this much wider on each side, and each Text on its right. */
const BLEED = 5;

const s = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-start" },
  clip: { overflow: "hidden", paddingHorizontal: BLEED, marginHorizontal: -BLEED },
  bleed: { paddingRight: BLEED, marginRight: -BLEED },
  sizer: { position: "absolute", opacity: 0 },
});
