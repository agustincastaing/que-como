import type { ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { useAnimatedStyle, interpolateColor } from "react-native-reanimated";
import { makeStyles, radius, useColors } from "@/theme";
import { tapHaptic } from "./haptics";
import { APressable, usePress, useSelect } from "./press";
import { T } from "./Text";

/** From this text size on, two tiles no longer fit side by side. */
const ONE_COLUMN = 1.35;

interface Props {
  selected: boolean;
  onPress: () => void;
  label: string;
  helper?: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
  /** What a non-text `helper` says, for screen readers. */
  a11yHelper?: string;
}

/**
 * A choice in a grid of two columns, for a question whose options should all be in sight at once. Same states as
 * OptionCard (ink outline when selected). The parent wraps: `flexDirection: "row", flexWrap: "wrap", gap: 10`.
 */
export function OptionTile({ selected, onPress, label, helper, icon, disabled, a11yHelper }: Props) {
  const s = useStyles();
  const c = useColors();
  const wide = useWindowDimensions().fontScale >= ONE_COLUMN;
  const sel = useSelect(selected);
  const press = usePress({ bg: [c.enamelRaised, c.enamelSunken], scale: 0.98, disabled });
  const outline = useAnimatedStyle(() => ({ borderColor: interpolateColor(sel.get(), [0, 1], [c.line, c.ink]) }));
  return (
    <APressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled }}
      accessibilityLabel={typeof helper === "string" ? `${label}. ${helper}` : a11yHelper ? `${label}. ${a11yHelper}` : label}
      disabled={disabled}
      {...press.handlers}
      onPress={() => {
        tapHaptic();
        onPress();
      }}
      style={[s.tile, wide && s.wide, icon ? s.withIcon : null, selected && s.on, outline, press.style, disabled && s.disabled]}
    >
      {icon}
      <View style={s.text}>
        <T v="title">{label}</T>
        {typeof helper === "string" ? (
          <T v="label" tone="muted" weight="regular" style={s.helper}>
            {helper}
          </T>
        ) : (
          helper
        )}
      </View>
    </APressable>
  );
}

const useStyles = makeStyles((c) => ({
  tile: { flexBasis: "47%", flexGrow: 1, minHeight: 84, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderRadius: radius.md, borderWidth: 1.5, borderColor: c.line, backgroundColor: c.enamelRaised },
  withIcon: { minHeight: 66 },
  wide: { flexBasis: "100%" },
  // The outline grows inwards, so the tile keeps its size.
  on: { borderWidth: 2.5, paddingHorizontal: 11, paddingVertical: 9 },
  disabled: { opacity: 0.5 },
  text: { flex: 1, minWidth: 0 },
  helper: { marginTop: 2 },
}));
