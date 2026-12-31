// 7 · Súper (and the postal code).

import { Image } from "expo-image";
import { Store } from "@/components/ui/icons";
import { useEffect, useMemo, useRef } from "react";
import { type TextInputInstance, View } from "react-native";
import Animated from "react-native-reanimated";
import { OptionTile, T, TextField } from "@/components/ui";
import { shortStoreName, STORE_LIST } from "@/lib/store-meta";
import { NO_LA_ANONIMA_ONLINE, useLaAnonimaReach } from "@/lib/use-la-anonima";
import { dayRange } from "@/lib/calendar";
import { PROMO_STEP_DAYS, promoSummary } from "@/lib/promos/engine";
import { storePromoLine, storePromoTile } from "@/lib/promos/copy";
import { freshness } from "@/lib/promos/feed-schema";
import { issuerMap, usePromoFeed } from "@/lib/promos/feed";
import { usePromoLocal } from "@/lib/promos/local";
import { PROMO_LOGOS as LOGOS } from "@/lib/promos/logos";
import { hasPicks, walletFromPicks } from "@/lib/promos/wallet";
import type { StoreId } from "@/lib/types";
import { makeStyles, useColors } from "@/theme";
import type { Draft } from "../draft";
import { fadeIn, type StepProps } from "./shared";

export function SuperStep({ d, set, error, attempt, today, now }: StepProps) {
  const s = useStyles();
  const stores = STORE_LIST;
  const input = useRef<TextInputInstance>(null);
  const promoLine = useStorePromoLine(d, today, now);
  const picked = d.storeTouched ? promoLine(d.store) : null;
  // Said over the stores, not beside the postal code: that field has nothing to fix.
  const noStore = !!error && !d.storeTouched;
  const cpError = noStore ? null : error;
  // La Anónima prices by branch: there the postal code isn't optional (step-defs.tsx asks for it).
  const cpHint = d.store === "laanonima" ? "Para los precios de tu sucursal." : "Opcional, para precios de tu zona.";
  // Said as soon as it's known; «Continuar» is held back for it too (step-defs.tsx).
  const laAnonima = d.store === "laanonima";
  const offline = useLaAnonimaReach(d.postalCode, laAnonima) === "no-online" && laAnonima;
  // A blocked "Continuar" takes the person to the field that needs fixing.
  useEffect(() => {
    if (attempt && cpError) input.current?.focus();
  }, [attempt, cpError]);

  return (
    <View>
      {/* The tiles only have room for the discount and its days: that it isn't unconditional is said before them. */}
      {noStore ? (
        <Animated.View key="no-store" entering={fadeIn} accessibilityLiveRegion="assertive" accessibilityRole="alert" style={s.conditions}>
          <T tone="tomate" weight="medium">
            {error}
          </T>
        </Animated.View>
      ) : (
        hasPicks(d.wallet) && (
        <T tone="muted" style={s.conditions}>
          {stores.some((st) => promoLine(st.id)?.rest) ? "Tus promos de esta semana. Algunas piden un mínimo o cierta tarjeta." : "Usamos sus precios y productos."}
        </T>
        )
      )}
      <View accessibilityRole="radiogroup" accessibilityLabel="Supermercado" style={s.grid}>
        {stores.map((st) => {
          const line = promoLine(st.id);
          return (
            <OptionTile
              key={st.id}
              selected={d.storeTouched && d.store === st.id}
              onPress={() => set({ store: st.id, storeTouched: true })}
              label={shortStoreName(st.name)}
              icon={<StoreMark store={st.id} />}
              a11yHelper={line?.text}
              helper={
                line ? (
                  <View style={s.marginTop2}>
                    <T v="meta" weight="semibold" tone="albahaca">
                      {line.benefit}
                    </T>
                    <T v="meta" tone="muted">
                      {line.days}
                    </T>
                  </View>
                ) : undefined
              }
            />
          );
        })}
      </View>
      {/* The tile has no room for a promo's minimum or its conditions: the chosen store's are said in full here. */}
      {picked?.rest ? (
        <T v="label" tone="muted" weight="regular" style={s.detail}>
          {picked.text}
        </T>
      ) : null}

      <View style={s.cpRow}>
        {/* What the field needs goes right beside it, in place of the hint: under the field it fell behind the
            button (or the keyboard), since the field is the last thing on the step. */}
        <View style={s.fillShrink}>
          <T weight="semibold" nativeID="cp-label">
            Código postal
          </T>
          {cpError ? (
            <Animated.View key="error" entering={fadeIn} accessibilityLiveRegion="assertive" accessibilityRole="alert">
              <T v="label" tone="tomate" weight="medium">
                {cpError}
              </T>
            </Animated.View>
          ) : offline ? (
            <Animated.View key="offline" entering={fadeIn} accessibilityLiveRegion="polite">
              <T v="label" tone="tomate" weight="regular">
                {NO_LA_ANONIMA_ONLINE}
              </T>
            </Animated.View>
          ) : (
            <T v="label" tone="muted" weight="regular">
              {cpHint}
            </T>
          )}
        </View>
        <TextField
          variant="code"
          ref={input}
          invalid={!!cpError}
          value={d.postalCode ?? ""}
          onChangeText={(t) => set({ postalCode: t.replace(/\D/g, "").slice(0, 4) })}
          keyboardType="number-pad"
          textContentType="postalCode"
          autoComplete="postal-code"
          maxLength={4}
          placeholder="1414"
          accessibilityLabel="Código postal"
          accessibilityHint={cpError ?? (offline ? NO_LA_ANONIMA_ONLINE : cpHint)}
          maxFontSizeMultiplier={1.4}
        />
      </View>
    </View>
  );
}

/**
 * Under each store, its best online promo this week for the wallet being
 * answered ("Martes 25 % con MODO · desde $ 100.000 · y 1 más"): the same set
 * the payment step counted. Nothing under a store without one, and nothing at
 * all when the person skipped "¿Con qué pagás?". An old feed adds "a confirmar".
 * `today` and `now` come from the flow, the same the payment step's counter got.
 */
function useStorePromoLine(d: Draft, today: string, now: number) {
  const { feed } = usePromoFeed();
  const { reported } = usePromoLocal();
  const stores = STORE_LIST;
  const issuers = useMemo(() => issuerMap(feed), [feed]);
  const wallet = useMemo(() => walletFromPicks(d.wallet, [...issuers.values()]), [d.wallet, issuers]);
  const stale = freshness(feed, new Date(now)).stale;
  const summary = useMemo(
    () => promoSummary(feed.promos, wallet, issuers, dayRange(today, PROMO_STEP_DAYS), stores.map((st) => st.id), new Set(reported)),
    [feed, wallet, issuers, today, stores, reported],
  );
  return (store: StoreId): { text: string; rest: string; benefit: string; days: string } | null => {
    if (!hasPicks(d.wallet)) return null;
    const sp = summary.stores.find((x) => x.store === store);
    return sp ? { ...storePromoLine(sp, issuers, stale), ...storePromoTile(sp, issuers) } : null;
  };
}

/** The store's logo, when the app has one bundled (no initials: the name is right there). */
function StoreMark({ store }: { store: StoreId }) {
  const s = useStyles();
  const c = useColors();
  const logo = LOGOS[store];
  // No logo bundled: the same tile with a shop in it, so every name starts on the same line.
  if (!logo) {
    return (
      <View style={[s.storeLogo, s.storeLogoBlank]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Store size={18} color={c.inkMuted} />
      </View>
    );
  }
  return <Image source={logo} style={s.storeLogo} contentFit="contain" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;
}

const useStyles = makeStyles((c) => ({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  conditions: { marginTop: -10, marginBottom: 14 },
  detail: { marginTop: 12 },
  cpRow: { flexDirection: "row", alignItems: "center", gap: 16, marginTop: 20 },
  marginTop2: { marginTop: 2 },
  fillShrink: { flex: 1, minWidth: 0 },
  storeLogo: { width: 36, height: 36, borderRadius: 10 },
  storeLogoBlank: { alignItems: "center", justifyContent: "center", backgroundColor: c.enamelSunken },
}));
