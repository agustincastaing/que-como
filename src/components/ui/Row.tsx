// A settings-style row: label, value on the right, chevron. Vos and "Ajustar el plan".

import type { ReactNode } from "react";
import { View } from "react-native";
import { ChevronRight } from "@/components/ui/icons";
import { makeStyles, useColors } from "@/theme";
import { RollingNumber } from "./RollingNumber";
import { Tappable } from "./Tappable";
import { T } from "./Text";

interface RowProps {
  label: string;
  value?: string;
  onPress: () => void;
  /** First of its group: no line above. */
  first?: boolean;
  /** Read after the label and value. */
  hint?: string;
  /** A small line icon before the label (lucide, 20, inkMuted): what the eye finds before it reads. Decorative. */
  icon?: ReactNode;
}

export function Row({ label, value, onPress, first, hint, icon }: RowProps) {
  const s = useStyles();
  const c = useColors();
  return (
    <Tappable
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}: ${value}` : label}
      accessibilityHint={hint}
      onPress={onPress}
      style={[s.row, !first && s.line]}
    >
      {icon ? (
        <View style={s.icon} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          {icon}
        </View>
      ) : null}
      <T weight="medium" style={value ? s.label : s.labelOnly}>
        {label}
      </T>
      {value && FIGURE.test(value) ? (
        // A figure (the budget) rolls to its new value when it's saved: the row itself says "done".
        <RollingNumber v="bodySm" tone="muted" text={value} containerStyle={s.figure} />
      ) : value ? (
        <T v="bodySm" tone="muted" numberOfLines={2} style={s.value}>
          {value}
        </T>
      ) : null}
      <ChevronRight size={20} color={c.inkFaint} />
    </Tappable>
  );
}

/** "$ 45.000": pesos only, nothing after the figure. */
const FIGURE = /^\$\s?[\d.]+$/;

const useStyles = makeStyles((c) => ({
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingVertical: 8 },
  line: { borderTopWidth: 1, borderTopColor: c.line },
  icon: { width: 24, alignItems: "flex-start" },
  label: { flexShrink: 0, maxWidth: "50%" },
  labelOnly: { flex: 1 },
  value: { flex: 1, textAlign: "right" },
  figure: { flex: 1, justifyContent: "flex-end" },
}));
