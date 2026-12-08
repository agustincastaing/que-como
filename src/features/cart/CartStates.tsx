// Compras before there's a list: loading, and no plan yet.

import { router } from "expo-router";
import { View } from "react-native";
import { Button, Doodle, Screen, Skeleton, T } from "@/components/ui";
import { makeStyles, radius } from "@/theme";
import { CartRowSkeleton } from "./CartLine";

export function EmptyCart() {
  const s = useStyles();
  return (
    <Screen static>
      <View style={s.empty}>
        <Doodle name="changuito" size={144} draw />
        <T v="headline" center accessibilityRole="header" style={s.emptyTitle}>
          Tu lista está vacía
        </T>
        <T v="bodyLg" tone="muted" center style={s.emptyBody}>
          Cuando tengas un plan, la armamos sola.
        </T>
        <Button label="Armar mi semana" onPress={() => router.push("/empezar")} style={s.emptyAction} />
      </View>
    </Screen>
  );
}

export function CartSkeleton() {
  const s = useStyles();
  return (
    <Screen>
      <View accessible accessibilityLabel="Cargando compras" accessibilityState={{ busy: true }}>
        <Skeleton width={160} height={36} />
        <Skeleton width={192} height={16} style={s.subtitle} />
        <Skeleton width="100%" height={148} radius={radius.lg} style={s.card} />
        <Skeleton width={96} height={12} style={s.aisle} />
        <View style={s.rows}>
          {[0, 1, 2, 3, 4].map((i) => (
            <CartRowSkeleton key={i} />
          ))}
        </View>
      </View>
    </Screen>
  );
}

const useStyles = makeStyles(() => ({
  empty: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 4, paddingBottom: 48 },
  emptyTitle: { marginTop: 24 },
  emptyBody: { marginTop: 8 },
  emptyAction: { marginTop: 32 },
  subtitle: { marginTop: 10 },
  card: { marginTop: 20 },
  aisle: { marginTop: 28 },
  rows: { marginTop: 8 },
}));
