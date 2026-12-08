// What a route shows when it throws while rendering (expo-router `ErrorBoundary`
// export): a short message, "Reintentar" and, behind a confirmation, a way out
// that wipes the data. The root one replaces the whole root layout, so this
// screen brings its own safe-area provider and needs nothing else from above.

import { router, type ErrorBoundaryProps } from "expo-router";
import * as Updates from "expo-updates";
import { track } from "@/lib/analytics";
import { useEffect, useState } from "react";
import { Alert, ScrollView, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, T } from "@/components/ui";
import { wipeAll } from "@/lib/wipe";
import { makeStyles } from "@/theme";

export type ErrorScope = "app" | "receta" | "compras";

const MESSAGE: Record<ErrorScope, string> = {
  app: "Tu semana y tu lista siguen guardadas en este teléfono. Probá de nuevo.",
  receta: "No pudimos mostrar esta receta. Tu semana sigue igual.",
  compras: "No pudimos mostrar tu lista de compras. Tu semana sigue igual.",
};

/** A second "Reintentar" within this window reloads the app instead. */
const RETRY_WINDOW_MS = 60_000;
// Module-level: the boundary remounts this screen when the retried route throws again.
let lastRetryAt = 0;

/** reloadAsync rejects in development and when expo-updates is off. */
const canReload = () => !__DEV__ && Updates.isEnabled;

export function ErrorFallback({ error, retry, scope }: ErrorBoundaryProps & { scope: ErrorScope }) {
  useEffect(() => {
    // The hook for crash reporting (Sentry) later.
    console.error(`[ErrorBoundary:${scope}]`, error);
    track("Error Screen Shown", { scope });
  }, [error, scope]);

  return (
    <SafeAreaProvider>
      <Fallback error={error} retry={retry} scope={scope} />
    </SafeAreaProvider>
  );
}

function Fallback({ error, retry, scope }: ErrorBoundaryProps & { scope: ErrorScope }) {
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  // Read once, when this screen appears: the boundary remounts it on every new crash.
  const [retriedRecently] = useState(() => Date.now() - lastRetryAt < RETRY_WINDOW_MS);

  const reloadOrRetry = () => {
    if (!canReload()) return void retry();
    setBusy(true);
    Updates.reloadAsync().catch((e: unknown) => {
      console.error("[ErrorBoundary] reloadAsync", e);
      setBusy(false);
      retry();
    });
  };

  const onRetry = () => {
    const again = Date.now() - lastRetryAt < RETRY_WINDOW_MS;
    lastRetryAt = Date.now();
    if (again) reloadOrRetry();
    else retry();
  };

  const startOver = async () => {
    setBusy(true);
    await wipeAll("error_screen").catch((e: unknown) => console.error("[ErrorBoundary] wipeAll", e));
    if (canReload()) return reloadOrRetry();
    try {
      router.replace("/");
    } catch {}
    setBusy(false);
    retry();
  };

  const confirmStartOver = () =>
    Alert.alert("¿Borramos todo?", "Se borran tus respuestas, la semana armada y tu lista de compras de este teléfono. No se puede deshacer.", [
      { text: "No, dejarlo", style: "cancel" },
      { text: "Sí, borrar todo", style: "destructive", onPress: () => void startOver() },
    ]);

  return (
    <ScrollView style={s.root} contentContainerStyle={[s.content, { paddingTop: insets.top + 72, paddingBottom: insets.bottom + 32 }]}>
      <T v="titleLg" center accessibilityRole="header">
        Algo se trabó
      </T>
      <T tone="muted" center>
        {MESSAGE[scope]}
      </T>
      {retriedRecently && (
        <T v="bodySm" tone="muted" center>
          Si vuelve a fallar, reiniciamos la app.
        </T>
      )}
      {__DEV__ && (
        <T v="meta" tone="faint" center selectable>
          {error.message}
        </T>
      )}
      <View style={s.actions}>
        <Button label="Reintentar" loading={busy} disabled={busy} onPress={onRetry} />
        <Button variant="link" label="Borrar mis datos y empezar de nuevo" disabled={busy} accessibilityHint="Pide confirmación" onPress={confirmStartOver} />
      </View>
    </ScrollView>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.enamel },
  content: { flexGrow: 1, paddingHorizontal: 20, gap: 12 },
  actions: { marginTop: 24, gap: 8, alignItems: "center" },
}));
