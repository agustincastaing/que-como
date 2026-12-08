// "Privacidad", opened from Vos: the whole policy inside the app (it reads without a connection),
// with the same text published on the web when PRIVACY_URL is set.

import { router } from "expo-router";
import { Linking, View } from "react-native";
import { Button, IconButton, Screen, T } from "@/components/ui";
import { ChevronLeft } from "@/components/ui/icons";
import { LEGAL_UPDATED, PRIVACY, PRIVACY_URL, SUPPORT_EMAIL } from "@/lib/legal";
import { warnInDev } from "@/lib/log";
import { openInApp } from "@/lib/open-link";
import { makeStyles, useColors } from "@/theme";

export function PrivacyScreen() {
  const s = useStyles();
  const c = useColors();
  return (
    <Screen>
      <IconButton label="Volver" onPress={() => (router.canGoBack() ? router.back() : router.replace("/vos"))} style={s.back}>
        <ChevronLeft size={22} color={c.ink} />
      </IconButton>
      <T v="headline" accessibilityRole="header" style={s.title}>
        Privacidad
      </T>
      <T v="meta" tone="faint" style={s.updated}>
        Actualizada el {LEGAL_UPDATED}
      </T>
      {PRIVACY.map((sec) => (
        <View key={sec.title} style={s.section}>
          <T v="title" accessibilityRole="header">
            {sec.title}
          </T>
          {sec.body.map((p) => (
            <T key={p} tone="muted" style={s.paragraph}>
              {p}
            </T>
          ))}
        </View>
      ))}
      {SUPPORT_EMAIL && (
        <T tone="muted" style={s.paragraph}>
          ¿Dudas? Escribinos a{" "}
          <T weight="semibold" accessibilityRole="link" style={s.underline} onPress={() => Linking.openURL(`mailto:${SUPPORT_EMAIL}`).catch(warnInDev("no pudimos abrir el mail"))}>
            {SUPPORT_EMAIL}
          </T>
          .
        </T>
      )}
      {PRIVACY_URL && <Button variant="link" label="Abrir en el navegador" onPress={() => openInApp(PRIVACY_URL!, { tint: c.accent, system: true })} style={s.web} />}
    </Screen>
  );
}

const useStyles = makeStyles(() => ({
  back: { marginLeft: -10 },
  title: { marginTop: 8 },
  updated: { marginTop: 6 },
  section: { marginTop: 28 },
  paragraph: { marginTop: 8 },
  underline: { textDecorationLine: "underline" },
  web: { marginTop: 20, alignSelf: "flex-start" },
}));
