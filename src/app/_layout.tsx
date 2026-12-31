import { DarkTheme, DefaultTheme, type ErrorBoundaryProps, Stack, ThemeProvider, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Toaster } from "@/components/ui";
import { useBoot } from "@/features/app/boot";
import { ComparePrefetch } from "@/features/cart/ComparePrefetch";
import { PromoReminderSync } from "@/features/promos/PromoReminderSync";
import { ErrorFallback } from "@/features/recovery/ErrorFallback";
import { FlightLayer } from "@/features/table/Flight";
import { dark, light, useScheme } from "@/theme";

/** Last resort for a render error anywhere without its own boundary (receta and compras have one). */
export function ErrorBoundary(props: ErrorBoundaryProps) {
  return <ErrorFallback {...props} scope="app" />;
}

export default function RootLayout() {
  const scheme = useScheme();
  const inTabs = useSegments()[0] === "(tabs)";
  const c = scheme === "dark" ? dark : light;
  const { ready, booting, hideSplash } = useBoot(c.enamel);
  if (!ready) return null;

  const navTheme = scheme === "dark" ? DarkTheme : DefaultTheme;
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: c.enamel }} onLayout={hideSplash}>
      <SafeAreaProvider>
        <ThemeProvider value={{ ...navTheme, colors: { ...navTheme.colors, background: c.enamel, card: c.enamelRaised, text: c.ink, border: c.line, primary: c.ink } }}>
          <StatusBar style={scheme === "dark" ? "light" : "dark"} />
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.enamel } }}>
            <Stack.Screen name="index" />
            {/* The table stays where it is from one to the next: a push would slide it away. */}
            <Stack.Screen name="empezar" options={({ route }) => ({ gestureEnabled: true, animation: (route.params as { editar?: string } | undefined)?.editar === "1" ? "default" : "fade" })} />
            <Stack.Screen name="armando" options={{ gestureEnabled: false, animation: "fade" }} />
            {/* After the first run the welcome is still under the tabs: a swipe from the edge must not pull them off it. */}
            <Stack.Screen name="(tabs)" options={{ gestureEnabled: false, animation: booting ? "none" : "fade" }} />
            <Stack.Screen name="receta/[id]" />
          </Stack>
          {/* The plates on their way from the generating screen to Semana, over both. */}
          <FlightLayer />
          <PromoReminderSync />
          <ComparePrefetch />
          {/* Tab screens render their own (Screen), above the tab bar and their dock. */}
          {!inTabs && <Toaster />}
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
