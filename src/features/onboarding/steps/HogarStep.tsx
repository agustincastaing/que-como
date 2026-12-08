// 1 · Hogar: one big number, kids behind a switch.

import { View } from "react-native";
import Animated from "react-native-reanimated";
import { Stepper, Switch, T } from "@/components/ui";
import { makeStyles } from "@/theme";
import { fadeIn, type StepProps } from "./shared";

export function HogarStep({ d, set }: StepProps) {
  const s = useStyles();
  return (
    <View>
      <Stepper big label="Adultos" unit={d.adults === 1 ? "adulto" : "adultos"} value={d.adults} min={1} max={10} onChange={(adults) => set({ adults })} />
      <View style={s.marginTop56}>
        <Switch checked={d.kids > 0} onChange={(on) => set({ kids: on ? 1 : 0 })} label="Hay chicos" description="Comen porciones más chicas" />
        {/* Reserved room: turning the switch on must not move the controls above it. */}
        <View style={s.minHeight68}>
          {d.kids > 0 && (
            <Animated.View entering={fadeIn} style={s.kidsRow}>
              <T weight="semibold">Chicos</T>
              <Stepper compact label="Chicos" value={d.kids} min={1} max={8} onChange={(kids) => set({ kids })} />
            </Animated.View>
          )}
        </View>
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  kidsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    borderTopWidth: 1,
    borderTopColor: c.line,
    paddingTop: 12,
  },
  marginTop56: { marginTop: 56 },
  minHeight68: { minHeight: 68 },
}));
