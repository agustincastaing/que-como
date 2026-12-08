// Stepper, Switch and Segmented. Round −/+
// stepper with hold-to-repeat, the custom pill switch with an animated knob,
// and a pill segmented control. All speak their role to VoiceOver/TalkBack.

import { Minus, Plus } from "./icons";
import { type ReactNode, useEffect, useRef } from "react";
import { type AccessibilityActionEvent, type GestureResponderEvent, View } from "react-native";
import Animated, { interpolateColor, useAnimatedStyle } from "react-native-reanimated";
import { formatNumber } from "@/lib/format";
import { EASE_OUT_EXPO, font, makeStyles, radius, type, useColors } from "@/theme";
import { tapHaptic } from "./haptics";
import { APressable, clear, usePress, useSelect } from "./press";
import { RollingNumber } from "./RollingNumber";
import { T } from "./Text";


// --- Stepper -------------------------------------------------------------------

export interface StepperProps {
  label: string;
  description?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  /** Small −/+ with the number inline (recipe portions, secondary counts). */
  compact?: boolean;
  /** The one huge number of a screen, centred, with a unit line under it. */
  big?: boolean;
  /** Unit under the big number ("adultos"). */
  unit?: string;
}

const HOLD_DELAY = 400;
const HOLD_EVERY = 110;

/**
 * Round −/+ stepper with hold-to-repeat after 400ms (then every 110ms).
 * One "adjustable" element for screen readers: swipe up/down to change it.
 */
export function Stepper({ label, description, value, min, max, step = 1, onChange, compact, big, unit }: StepperProps) {
  const s = useStyles();
  const valueRef = useRef(value);
  useEffect(() => {
    valueRef.current = value;
  }, [value]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Set by onPressIn so the onPress that follows a touch doesn't bump twice;
  // a bare onPress (accessibility activation, keyboard) still bumps once.
  // A counter, so a quick second tap isn't cleared by the first one's timeout.
  const touches = useRef(0);
  const touching = useRef(false);

  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);

  const bump = (dir: 1 | -1) => {
    const next = Math.min(max, Math.max(min, Math.round((valueRef.current + dir * step) * 10) / 10));
    if (next !== valueRef.current) {
      valueRef.current = next;
      tapHaptic();
      onChange(next);
    }
    if (next <= min || next >= max) stop();
  };
  const start = (dir: 1 | -1) => {
    stop();
    bump(dir);
    const repeat = (delay: number) => {
      timer.current = setTimeout(() => {
        bump(dir);
        if (timer.current) repeat(HOLD_EVERY);
      }, delay);
    };
    repeat(HOLD_DELAY);
  };

  const onAction = (e: AccessibilityActionEvent) => {
    if (e.nativeEvent.actionName === "increment") bump(1);
    else if (e.nativeEvent.actionName === "decrement") bump(-1);
  };

  const size = big ? 56 : compact ? 40 : 48;
  const btn = (dir: 1 | -1) => (
    <RoundButton
      dir={dir}
      size={size}
      icon={big ? 24 : 20}
      disabled={dir === 1 ? value >= max : value <= min}
      hitSlop={compact ? 4 : undefined}
      onPressIn={() => {
        touches.current += 1;
        touching.current = true;
        start(dir);
      }}
      onPressOut={() => {
        stop();
        // onPress may land just before or after onPressOut; forget the touch
        // a moment later so a press cancelled by a scroll doesn't swallow the next one.
        const touch = touches.current;
        setTimeout(() => {
          if (touches.current === touch) touching.current = false;
        }, 250);
      }}
      onPress={() => {
        if (!touching.current) bump(dir);
        touching.current = false;
      }}
    />
  );

  const a11y = {
    accessible: true,
    accessibilityRole: "adjustable" as const,
    accessibilityLabel: label,
    accessibilityHint: description,
    accessibilityValue: { min, max, now: value, text: unit ? `${formatNumber(value)} ${unit}` : formatNumber(value) },
    accessibilityActions: [{ name: "increment" as const }, { name: "decrement" as const }],
    onAccessibilityAction: onAction,
  };

  if (big) {
    return (
      <View {...a11y} style={s.bigWrap}>
        <View style={s.bigRow}>
          {btn(-1)}
          {/* The number rolls to its new value (hold-to-repeat keeps re-aiming the roll, on the UI thread). */}
          <RollingNumber v="priceXl" weight="bold" text={formatNumber(value)} containerStyle={s.bigValue} />
          {btn(1)}
        </View>
        {unit ? (
          <T tone="muted" style={s.unit}>
            {unit}
          </T>
        ) : null}
      </View>
    );
  }

  return (
    <View {...a11y} style={[s.row, !compact && s.rowFull]}>
      {!compact && (
        <View style={s.labelCol}>
          <T v="title">{label}</T>
          {description ? (
            <T v="meta" tone="muted" style={s.description}>
              {description}
            </T>
          ) : null}
        </View>
      )}
      {btn(-1)}
      <RollingNumber v={compact ? "figure" : "titleLg"} text={formatNumber(value)} containerStyle={compact ? s.valueCompact : s.value} />
      {btn(1)}
    </View>
  );
}

interface RoundButtonProps {
  dir: 1 | -1;
  size: number;
  icon: number;
  disabled: boolean;
  hitSlop?: number;
  onPressIn: (e: GestureResponderEvent) => void;
  onPressOut: (e: GestureResponderEvent) => void;
  onPress: (e: GestureResponderEvent) => void;
}

function RoundButton({ dir, size, icon, disabled, hitSlop, onPressIn, onPressOut, onPress }: RoundButtonProps) {
  const s = useStyles();
  const c = useColors();
  const press = usePress({ scale: 0.95, bg: [c.enamelSunken, c.line], disabled });
  const Icon = dir === 1 ? Plus : Minus;
  return (
    <APressable
      // The whole stepper is one adjustable element; the buttons are for touch.
      accessible={false}
      importantForAccessibility="no"
      disabled={disabled}
      hitSlop={hitSlop}
      onPressIn={(e) => {
        press.handlers.onPressIn();
        onPressIn(e);
      }}
      onPressOut={(e) => {
        press.handlers.onPressOut();
        onPressOut(e);
      }}
      onPress={onPress}
      style={[s.round, { width: size, height: size }, disabled && s.disabled, press.style]}
    >
      <Icon size={icon} strokeWidth={2.4} color={c.ink} />
    </APressable>
  );
}

// --- Switch --------------------------------------------------------------------

export interface SwitchProps {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  description?: string;
  /** Bordered row (an ink outline when on), for a choice that stands on its own. */
  outlined?: boolean;
  /** A mark before the label (a bank or wallet logo). Decorative: the label says it. */
  icon?: ReactNode;
}

const TRACK_W = 52;
const TRACK_H = 32;
const KNOB = 26;
const KNOB_TRAVEL = TRACK_W - KNOB - 6;

/** A pill switch: the whole row toggles, the knob slides. */
export function Switch({ checked, onChange, label, description, outlined, icon }: SwitchProps) {
  const s = useStyles();
  const c = useColors();
  const on = useSelect(checked, EASE_OUT_EXPO);
  const press = usePress({ opacity: 0.85 });

  const off = c.lineStrong;
  const onColor = c.cobalt;
  // The knob is white on the ink track in light mode; in dark mode the "ink"
  // track is near-white, so the knob turns dark there to stay visible.
  const knobOn = c.onCobalt;
  const knobOff = c.white;
  const track = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(on.get(), [0, 1], [off, onColor]) }));
  const knob = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(on.get(), [0, 1], [knobOff, knobOn]),
    transform: [{ translateX: on.get() * KNOB_TRAVEL }],
  }));

  const outline = useAnimatedStyle(() => (outlined ? { borderColor: interpolateColor(on.get(), [0, 1], [c.line, c.ink]) } : {}));

  return (
    <APressable
      accessibilityRole="switch"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      accessibilityHint={description}
      {...press.handlers}
      onPress={() => {
        tapHaptic();
        onChange(!checked);
      }}
      style={[s.switchRow, outlined ? s.outlined : s.plainRow, outline, press.style]}
    >
      {icon}
      <View style={s.switchText}>
        <T weight="semibold" style={s.switchLabel}>
          {label}
        </T>
        {description ? (
          <T v="label" tone="muted" weight="regular" style={s.description}>
            {description}
          </T>
        ) : null}
      </View>
      <Animated.View style={[s.track, track]}>
        <Animated.View style={[s.knob, knob]} />
      </Animated.View>
    </APressable>
  );
}

// --- Segmented control -------------------------------------------------------------

export interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
}

/** A few short mutually exclusive options on one line. */
export function Segmented<V extends string>({ label, value, options, onChange }: SegmentedProps<V>) {
  const s = useStyles();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={s.segmented}>
      {options.map((o, i) => (
        <Segment
          key={o.id}
          label={o.label}
          on={o.id === value}
          hint={options.length > 1 ? `${i + 1} de ${options.length}` : undefined}
          onPress={() => {
            if (o.id === value) return;
            tapHaptic();
            onChange(o.id);
          }}
        />
      ))}
    </View>
  );
}

function Segment({ label, on, hint, onPress }: { label: string; on: boolean; hint?: string; onPress: () => void }) {
  const s = useStyles();
  const c = useColors();
  const sel = useSelect(on);
  const press = usePress({ scale: 0.97 });
  // The selected pill fades in as the previous one fades out; the label color follows.
  const fill = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(sel.get(), [0, 1], [clear(c.cobalt), c.cobalt]) }));
  const text = useAnimatedStyle(() => ({ color: interpolateColor(sel.get(), [0, 1], [c.inkMuted, c.onCobalt]) }));
  return (
    <APressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on, selected: on }}
      accessibilityLabel={label}
      accessibilityHint={hint}
      {...press.handlers}
      onPress={onPress}
      style={[s.segment, fill, press.style]}
    >
      <Animated.Text numberOfLines={1} maxFontSizeMultiplier={1.6} style={[type.bodySm, { fontFamily: font.semibold }, text]}>
        {label}
      </Animated.Text>
    </APressable>
  );
}

const useStyles = makeStyles((c) => ({
  // Stepper
  round: { alignItems: "center", justifyContent: "center", borderRadius: radius.pill, backgroundColor: c.enamelSunken, flexShrink: 0 },
  disabled: { opacity: 0.35 },
  bigWrap: { alignItems: "center" },
  bigRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 20 },
  bigValue: { minWidth: 88, justifyContent: "center" },
  unit: { marginTop: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  rowFull: { minHeight: 64, paddingVertical: 8 },
  labelCol: { flex: 1, minWidth: 0 },
  description: { marginTop: 2 },
  value: { minWidth: 40, justifyContent: "center" },
  valueCompact: { minWidth: 32, justifyContent: "center" },
  // Switch
  switchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16, alignSelf: "stretch" },
  plainRow: { minHeight: 56, paddingVertical: 12 },
  outlined: { minHeight: 64, borderRadius: radius.md, borderWidth: 1.5, paddingHorizontal: 16, paddingVertical: 12 },
  switchText: { flex: 1, minWidth: 0 },
  switchLabel: { lineHeight: 20 },
  track: { width: TRACK_W, height: TRACK_H, borderRadius: radius.pill, flexShrink: 0 },
  knob: {
    position: "absolute",
    top: 3,
    left: 3,
    width: KNOB,
    height: KNOB,
    borderRadius: radius.pill,
    shadowColor: c.shadow,
    shadowOpacity: 0.15,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  // Segmented
  segmented: { flexDirection: "row", gap: 4, borderRadius: radius.pill, backgroundColor: c.enamelSunken, padding: 4 },
  segment: { flex: 1, minHeight: 44, paddingHorizontal: 12, alignItems: "center", justifyContent: "center", borderRadius: radius.pill },
}));
