import type { ReactNode } from "react";
import { ActivityIndicator, type PressableProps, StyleSheet, type StyleProp, View, type ViewStyle } from "react-native";
import { font, HIT, makeStyles, radius, useColors } from "@/theme";
import { APressable, usePress } from "./press";
import { T } from "./Text";
import { tapHaptic } from "./haptics";

export type ButtonVariant = "primary" | "secondary" | "quiet" | "link" | "white" | "iron";

interface ButtonProps extends Omit<PressableProps, "children" | "style"> {
  label: string;
  variant?: ButtonVariant;
  /** Icon before the label (lucide element). */
  icon?: ReactNode;
  /** Icon after the label. */
  iconRight?: ReactNode;
  loading?: boolean;
  /** Primary and white are full width by default. */
  fullWidth?: boolean;
  /** Light tap feedback. Default on for primary. */
  haptic?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Pill buttons. "primary" is the one big near-black
 * action on a screen (56 tall, full width); "secondary" sits on sunken ground;
 * "quiet" and "link" are text-only (link is accent colored).
 */
export function Button({ label, variant = "primary", icon, iconRight, loading, fullWidth, haptic, disabled, style, onPress, onPressIn, onPressOut, ...rest }: ButtonProps) {
  const s = useStyles();
  const c = useColors();
  const full = fullWidth ?? (variant === "primary" || variant === "white");
  const isDisabled = disabled || loading;
  const fg =
    variant === "primary"
      ? isDisabled
        ? c.inkFaint
        : c.onCobalt
      : variant === "link"
        ? c.accent
        : variant === "quiet"
          ? c.inkMuted
          : variant === "iron"
            ? c.enamel
            : variant === "white"
              ? c.onWhite
              : c.ink;
  // Press feedback on the UI thread: scale, plus a background shift on primary/secondary, a fade on the rest.
  const userBg = StyleSheet.flatten(style)?.backgroundColor as string | undefined;
  const restBg = userBg ?? (variant === "primary" ? (isDisabled ? c.enamelSunken : c.cobalt) : variant === "secondary" ? c.enamelSunken : variant === "iron" ? c.ink : variant === "white" ? c.white : "transparent");
  const pressedBg = userBg || isDisabled ? restBg : variant === "primary" ? c.cobaltDeep : variant === "secondary" ? c.line : restBg;
  const press = usePress({ scale: 0.98, opacity: variant === "primary" || variant === "secondary" ? 1 : 0.7, bg: [restBg, pressedBg], disabled: isDisabled });
  return (
    <APressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!isDisabled, busy: !!loading }}
      accessibilityLabel={label}
      disabled={isDisabled}
      onPress={(e) => {
        if (haptic ?? variant === "primary") tapHaptic();
        onPress?.(e);
      }}
      onPressIn={(e) => {
        press.handlers.onPressIn();
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        press.handlers.onPressOut();
        onPressOut?.(e);
      }}
      style={[s.base, s[variant], full && s.full, variant === "primary" && isDisabled && s.primaryDisabled, press.style, style]}
      {...rest}
    >
      {loading ? <ActivityIndicator color={fg} /> : icon}
      {/* Two lines before an ellipsis: at the largest text sizes "Llevar al carrito de ChangoMás" must still read whole. */}
      <T
        numberOfLines={2}
        style={{
          flexShrink: 1,
          textAlign: "center",
          color: fg,
          fontFamily: variant === "white" ? font.bold : font.semibold,
          fontSize: variant === "primary" ? 17 : 16,
          lineHeight: 20,
        }}
      >
        {label}
      </T>
      {iconRight}
    </APressable>
  );
}

interface IconButtonProps extends Omit<PressableProps, "children" | "style"> {
  /** Required: icon-only buttons need a spoken name. */
  label: string;
  children: ReactNode;
  /** Transparent instead of the sunken disc. */
  bare?: boolean;
  size?: number;
  style?: StyleProp<ViewStyle>;
}

/** Round 44pt icon button on sunken ground. */
export function IconButton({ label, children, bare, size = HIT, style, onPressIn, onPressOut, ...rest }: IconButtonProps) {
  const s = useStyles();
  const c = useColors();
  const userBg = StyleSheet.flatten(style)?.backgroundColor as string | undefined;
  const restBg = userBg ?? (bare ? "transparent" : c.enamelSunken);
  const press = usePress({ scale: 0.96, bg: [restBg, bare || userBg ? restBg : c.line], disabled: rest.disabled ?? false });
  return (
    <APressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={size < HIT ? (HIT - size) / 2 : undefined}
      onPressIn={(e) => {
        press.handlers.onPressIn();
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        press.handlers.onPressOut();
        onPressOut?.(e);
      }}
      style={[s.icon, { width: size, height: size }, bare && s.iconBare, press.style, style]}
      {...rest}
    >
      <View pointerEvents="none">{children}</View>
    </APressable>
  );
}

const useStyles = makeStyles((c) => ({
  base: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: HIT,
    paddingHorizontal: 20,
    borderRadius: radius.pill,
    alignSelf: "flex-start",
  },
  full: { alignSelf: "stretch" },
  primary: { minHeight: 56, backgroundColor: c.cobalt },
  primaryDisabled: { backgroundColor: c.enamelSunken },
  secondary: { backgroundColor: c.enamelSunken },
  quiet: { minHeight: 48, backgroundColor: "transparent" },
  link: { backgroundColor: "transparent", paddingHorizontal: 4 },
  white: { minHeight: 52, backgroundColor: c.white },
  iron: { backgroundColor: c.ink },
  icon: { alignItems: "center", justifyContent: "center", borderRadius: radius.pill, backgroundColor: c.enamelSunken },
  iconBare: { backgroundColor: "transparent" },
}));
