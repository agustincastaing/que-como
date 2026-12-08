// Text inputs, in the three shapes the app uses:
// - "search": a box with a leading icon (sunken pill, or outlined card with `outlined`);
// - "pill": a bare sunken pill (the product search in Compras);
// - "code": a short centered code (the postal code), red border with `invalid`.
// Colors, font and the search keyboard settings are the same everywhere; any prop overrides them.

import type { ReactNode, Ref } from "react";
import { type StyleProp, TextInput, type TextInputInstance, type TextInputProps, View, type ViewStyle } from "react-native";
import { HIT, makeStyles, radius, type, useColors } from "@/theme";

export interface TextFieldProps extends Omit<TextInputProps, "ref"> {
  variant?: "search" | "pill" | "code";
  /** Leading icon of a "search" box. */
  icon?: ReactNode;
  /** "search": a card with a border on plain ground instead of a sunken pill. */
  outlined?: boolean;
  /** "code": shows the error border. */
  invalid?: boolean;
  /** Style of the "search" box around the input. */
  boxStyle?: StyleProp<ViewStyle>;
  ref?: Ref<TextInputInstance>;
}

const SEARCH_KEYBOARD = { autoCorrect: false, autoCapitalize: "none", returnKeyType: "search", clearButtonMode: "while-editing" } as const;

export function TextField({ variant = "search", icon, outlined, invalid, boxStyle, style, ...rest }: TextFieldProps) {
  const s = useStyles();
  const c = useColors();
  const common = { placeholderTextColor: c.inkFaint, selectionColor: c.accent };
  if (variant === "code") return <TextInput {...common} {...rest} style={[s.code, invalid && s.codeInvalid, style]} />;
  if (variant === "pill") return <TextInput {...common} {...SEARCH_KEYBOARD} {...rest} style={[s.pill, style]} />;
  return (
    <View style={[s.box, outlined ? s.boxOutlined : s.boxSunken, boxStyle]}>
      {icon}
      <TextInput {...common} {...SEARCH_KEYBOARD} autoComplete="off" {...rest} style={[s.boxInput, outlined && s.boxInputOutlined, style]} />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  box: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16 },
  boxSunken: { minHeight: 52, borderRadius: radius.pill, backgroundColor: c.enamelSunken },
  boxOutlined: { minHeight: 56, borderRadius: radius.md, borderWidth: 1.5, borderColor: c.line, backgroundColor: c.enamel },
  boxInput: { flex: 1, minHeight: 48, color: c.ink, fontFamily: type.body.fontFamily, fontSize: type.body.fontSize, letterSpacing: 0 },
  boxInputOutlined: { minHeight: 52 },
  pill: {
    flex: 1,
    minWidth: 0,
    height: 48,
    minHeight: HIT,
    borderRadius: radius.pill,
    backgroundColor: c.enamelSunken,
    paddingHorizontal: 20,
    color: c.ink,
    fontFamily: type.body.fontFamily,
    fontSize: type.body.fontSize,
  },
  code: {
    width: 112,
    minHeight: 56,
    paddingHorizontal: 16,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: c.line,
    backgroundColor: c.enamel,
    color: c.ink,
    textAlign: "center",
    fontFamily: type.title.fontFamily,
    fontSize: type.title.fontSize,
    letterSpacing: 1.7,
    fontVariant: ["tabular-nums"],
  },
  codeInvalid: { borderColor: c.tomate },
}));
