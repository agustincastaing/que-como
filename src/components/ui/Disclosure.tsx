// Something worth having but not worth reading every time (a promo's fine print, how the app works):
// one quiet line that opens in place. The chevron turns over, what's under it eases down (softLayout).

import { type ReactNode, useState } from "react";
import { type StyleProp, View, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { HIT, makeStyles, softLayout, useColors } from "@/theme";
import { tapHaptic } from "./haptics";
import { ChevronDown } from "./icons";
import { useSelect } from "./press";
import { Tappable } from "./Tappable";
import { T } from "./Text";

interface Props {
  label: string;
  /** Before the label (lucide element). */
  icon?: ReactNode;
  /** "row": a settings row (medium ink label). "quiet": a muted line inside a block of text. */
  variant?: "row" | "quiet";
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function Disclosure({ label, icon, variant = "quiet", children, style }: Props) {
  const s = useStyles();
  const c = useColors();
  // Closed every time it mounts: what's folded stays out of the way until asked for.
  const [open, setOpen] = useState(false);
  const turn = useSelect(open);
  const chevron = useAnimatedStyle(() => ({ transform: [{ rotate: `${180 * turn.get()}deg` }] }));
  const row = variant === "row";
  return (
    <View style={style}>
      <Tappable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={label}
        onPress={() => {
          tapHaptic();
          softLayout();
          setOpen((o) => !o);
        }}
        style={[s.head, row && s.headRow]}
      >
        {icon}
        {row ? (
          <T weight="medium" style={s.fill}>
            {label}
          </T>
        ) : (
          <T v="bodySm" weight="semibold" tone="muted" style={s.fill}>
            {label}
          </T>
        )}
        <Animated.View style={chevron}>
          <ChevronDown size={row ? 20 : 18} color={c.inkFaint} />
        </Animated.View>
      </Tappable>
      {open && <View style={s.body}>{children}</View>}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  head: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: HIT },
  headRow: { minHeight: 56, paddingVertical: 8 },
  fill: { flex: 1 },
  body: { paddingBottom: 12 },
}));
