import { router } from "expo-router";
import { View } from "react-native";
import { Button, Doodle, Screen, T } from "@/components/ui";
import { makeStyles } from "@/theme";

/** A link that leads nowhere (quecomo://algo): our own screen, with a way home, instead of the router's default. */
export default function NotFound() {
  const s = useStyles();
  return (
    <Screen>
      <View style={s.root}>
        <Doodle name="plato" size={128} draw />
        <T v="titleLg" center accessibilityRole="header">
          No encontramos esa pantalla
        </T>
        <T tone="muted" center>
          El enlace que abriste ya no existe.
        </T>
        <Button label="Ir al inicio" style={s.action} onPress={() => router.replace("/")} />
      </View>
    </Screen>
  );
}

const useStyles = makeStyles(() => ({
  root: { alignItems: "center", paddingTop: 72, gap: 16 },
  action: { marginTop: 16 },
}));
