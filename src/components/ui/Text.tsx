import { Text as RNText, type TextProps } from "react-native";
import { type Palette, type TypeRole, type, useColors } from "@/theme";

type Tone = "ink" | "muted" | "faint" | "accent" | "onCobalt" | "onCobaltMuted" | "albahaca" | "tomate" | "yema";

const TONE: Record<Tone, keyof Palette> = {
  ink: "ink",
  muted: "inkMuted",
  faint: "inkFaint",
  accent: "accent",
  onCobalt: "onCobalt",
  onCobaltMuted: "onCobaltMuted",
  albahaca: "albahacaInk",
  tomate: "tomateInk",
  yema: "yemaInk",
};

export interface TProps extends TextProps {
  /** Type role from the scale (theme/tokens.ts). Default "body". */
  v?: TypeRole;
  tone?: Tone;
  /** Tabular figures for prices, quantities and totals. */
  tabular?: boolean;
  /** Override the role's family with a weight. */
  weight?: "regular" | "medium" | "semibold" | "bold" | "heavy";
  center?: boolean;
}

const WEIGHT = {
  regular: "HankenGrotesk_400Regular",
  medium: "HankenGrotesk_500Medium",
  semibold: "HankenGrotesk_600SemiBold",
  bold: "HankenGrotesk_700Bold",
  heavy: "HankenGrotesk_800ExtraBold",
} as const;

/** Text grows with the system setting up to this. */
export const MAX_TEXT_SCALE = 1.6;

/** Every piece of text in the app. Defaults: body role, ink tone. Caps role defaults to accent. */
export function T({ v = "body", tone, tabular, weight, center, style, ...rest }: TProps) {
  const c = useColors();
  const color = c[TONE[tone ?? (v === "caps" ? "accent" : "ink")]];
  return (
    <RNText
      {...rest}
      maxFontSizeMultiplier={rest.maxFontSizeMultiplier ?? MAX_TEXT_SCALE}
      style={[
        type[v],
        { color },
        weight && { fontFamily: WEIGHT[weight] },
        tabular && { fontVariant: ["tabular-nums", "lining-nums"] },
        center && { textAlign: "center" },
        style,
      ]}
    />
  );
}
