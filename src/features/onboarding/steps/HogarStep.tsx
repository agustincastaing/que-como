// 1 · Hogar: one big number, and the kids under it.

import { View } from "react-native";
import { Stepper } from "@/components/ui";
import { makeStyles } from "@/theme";
import type { StepProps } from "./shared";

export function HogarStep({ d, set, table }: StepProps) {
  const s = useStyles();
  return (
    <View>
      <Stepper big label="Adultos" unit={d.adults === 1 ? "adulto" : "adultos"} value={d.adults} min={1} max={10} onChange={(adults) => set({ adults })} />
      <View style={[s.kids, table ? s.marginTop20 : s.marginTop56]}>
        <Stepper label="Chicos" description="Comen porciones más chicas" value={d.kids} min={0} max={8} onChange={(kids) => set({ kids })} />
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  kids: { borderTopWidth: 1, borderTopColor: c.line, paddingTop: 8 },
  marginTop20: { marginTop: 20 },
  marginTop56: { marginTop: 56 },
}));
