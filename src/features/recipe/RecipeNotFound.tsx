import { router } from "expo-router";
import { View } from "react-native";
import { Button, Doodle, Screen, T } from "@/components/ui";
import { makeStyles } from "@/theme";

/** Unknown recipe id (an old link, a recipe we took out of the catalog). */
export function RecipeNotFound() {
  const s = useStyles();
  return (
    <Screen>
      <View style={s.root}>
        <Doodle name="plato" size={128} draw />
        <T v="titleLg" center accessibilityRole="header">
          No encontramos esta receta
        </T>
        <T tone="muted" center>
          Puede que la hayamos sacado del recetario. Tu semana sigue igual.
        </T>
        <Button
          label="Volver a la semana"
          style={s.marginTop16}
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/semana"))}
        />
      </View>
    </Screen>
  );
}

const useStyles = makeStyles(() => ({
  root: { alignItems: "center", paddingTop: 72, gap: 16 },
  marginTop16: { marginTop: 16 },
}));
