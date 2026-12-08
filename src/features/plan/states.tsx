// Week states without a plan to show: no week yet, no recipes left, loading.

import { router } from "expo-router";
import type { ReactNode } from "react";
import { View } from "react-native";
import { Button, Doodle, type DoodleName, Screen, Skeleton, T } from "@/components/ui";
import { makeStyles } from "@/theme";

function Centered({ doodle, size, title, body, children }: { doodle: DoodleName; size: number; title: string; body: string; children: ReactNode }) {
  const s = useStyles();
  return (
    <Screen scrollProps={{ contentContainerStyle: { flexGrow: 1 } }}>
      <View style={s.centered}>
        <Doodle name={doodle} size={size} draw />
        <T v="headline" center accessibilityRole="header" style={s.marginTop24}>
          {title}
        </T>
        <T v="bodyLg" tone="muted" center style={s.marginTop8MaxWidth340}>
          {body}
        </T>
        <View style={s.actions}>{children}</View>
      </View>
    </Screen>
  );
}

export function EmptyPlan() {
  return (
    <Centered doodle="sarten" size={144} title="Todavía no armamos tu semana" body="Te lleva dos minutos.">
      <Button label="Armar mi semana" onPress={() => router.push("/empezar")} />
    </Centered>
  );
}

export function NoRecipesPlan() {
  return (
    <Centered
      doodle="espiga"
      size={128}
      title="No encontramos recetas para tu casa"
      body="Con las restricciones, la dieta y lo que no comen no nos queda ninguna. Sacá algo y la armamos."
    >
      <Button label="Revisar lo que no comen" onPress={() => router.push("/empezar?paso=no-comen&editar=1")} />
      <Button label="Revisar restricciones" variant="quiet" fullWidth onPress={() => router.push("/empezar?paso=alergias&editar=1")} />
    </Centered>
  );
}

export function PlanSkeleton() {
  const s = useStyles();
  return (
    <Screen>
      <View accessible accessibilityLabel="Cargando tu semana" accessibilityState={{ busy: true }}>
        <Skeleton width={176} height={36} radius={10} />
        <Skeleton width={256} height={16} style={s.marginTop10} />
        <Skeleton width={224} height={16} style={s.marginTop20} />
        <View style={s.marginTop24}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={s.skeletonRow}>
              <Skeleton width={84} height={84} radius={16} />
              <View style={s.fill}>
                <Skeleton width={80} height={12} />
                <Skeleton width="80%" height={20} style={s.marginTop8} />
                <Skeleton width="50%" height={14} style={s.marginTop8} />
              </View>
            </View>
          ))}
        </View>
      </View>
    </Screen>
  );
}

const useStyles = makeStyles(() => ({
  centered: { flex: 1, paddingVertical: 24, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  marginTop24: { marginTop: 24 },
  marginTop8MaxWidth340: { marginTop: 8, maxWidth: 340 },
  actions: { marginTop: 32, alignSelf: "stretch", alignItems: "center", gap: 8 },
  marginTop10: { marginTop: 10 },
  marginTop20: { marginTop: 20 },
  skeletonRow: { flexDirection: "row", gap: 16, paddingVertical: 16 },
  fill: { flex: 1 },
  marginTop8: { marginTop: 8 },
}));
