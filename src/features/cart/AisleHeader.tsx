// An aisle's sticky header in Compras: its name and how many of its rows are still to buy. The count
// rolls as rows are ticked; with every row ticked a check sets in beside it (CartLine's check: scale
// 0.6 → 1 and a fade), and goes with a fade when one comes back. Already complete on mount: no animation.

import { Check } from "@/components/ui/icons";
import { View } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { RollingNumber, T, useSelect } from "@/components/ui";
import { plural } from "@/lib/derive";
import { makeStyles, useColors } from "@/theme";

interface Props {
  title: string;
  /** Rows still to buy. */
  count: number;
  /** Rows in the aisle. None yet: no count. */
  total: number;
}

export function AisleHeader({ title, count, total }: Props) {
  const s = useStyles();
  const c = useColors();
  const done = total > 0 && count === 0;
  const on = useSelect(done);
  const check = useAnimatedStyle(() => ({ opacity: on.get(), transform: [{ scale: 0.6 + 0.4 * on.get() }] }));
  // "✓ 0" reads as "none done": with the aisle complete the count steps back and the check stands alone.
  const tally = useAnimatedStyle(() => ({ opacity: 1 - on.get() }));
  return (
    <View style={s.aisle}>
      <T v="caps" accessibilityRole="header" style={s.title}>
        {title}
      </T>
      <View style={s.end}>
        <Animated.View style={[s.check, check]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <Check size={14} strokeWidth={3} color={c.cobalt} />
        </Animated.View>
        {total > 0 && (
          <Animated.View style={tally}>
            <RollingNumber v="meta" tone="faint" text={String(count)} accessibilityLabel={done ? "Todo listo" : plural(count, "producto", "productos")} />
          </Animated.View>
        )}
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  aisle: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, paddingTop: 24, paddingBottom: 6, backgroundColor: c.enamel, borderBottomWidth: 1, borderBottomColor: c.line },
  title: { flexShrink: 1 },
  end: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", minWidth: 20 },
  // Over the count's spot, so it lands on the right edge as the number fades.
  check: { position: "absolute", right: 0 },
}));
