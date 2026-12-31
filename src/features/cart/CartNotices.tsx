// What Compras says about the prices it shows: the store failed or is down,
// we're offline, or some products are missing, unconfirmed sin TACC or
// couldn't be asked for. A notice that comes or goes while Compras is open fades (what's there when it
// opens just shows); what sits under it glides (CartView).

import { Clock, TriangleAlert, WifiOff } from "@/components/ui/icons";
import type { ReactNode } from "react";
import { View } from "react-native";
import Animated, { FadeIn, FadeOut, LayoutAnimationConfig, ReduceMotion } from "react-native-reanimated";
import { T } from "@/components/ui";
import type { StoreHealth } from "@/lib/cart";
import type { CartWait } from "@/lib/cart-client";
import { DUR, EASE_STANDARD, makeStyles, radius, useColors } from "@/theme";
import { waitText } from "./model";

const SHOW = FadeIn.duration(DUR.state).easing(EASE_STANDARD).reduceMotion(ReduceMotion.System);
const HIDE = FadeOut.duration(DUR.press).easing(EASE_STANDARD).reduceMotion(ReduceMotion.System);

interface Props {
  short: string;
  /** No answer from the store at all (prices are our estimates). */
  failed: boolean;
  offline: boolean;
  health: StoreHealth;
  /** Prices we are waiting to ask for: they come on their own. */
  wait: CartWait | null;
  taccCount: number;
  /** Asks again for the prices that failed only (CartView.retryFailed). */
  onRetry: () => void;
  /** Asks for the whole list again: what failed offline was a refresh of all of it. */
  onRefresh: () => void;
}

export function CartNotices({ short, failed, offline, health, wait, taccCount, onRetry, onRefresh }: Props) {
  const s = useStyles();
  const c = useColors();
  // What the store doesn't have is not a warning: it qualifies the total (CartSummary says «2 estimados»).
  const partial = !health.down && health.errored > 0;
  return (
    <LayoutAnimationConfig skipEntering>
      {failed && (
        <ErrorNotice>
          No pudimos traer los precios de {short}: son estimados. <RetryLink tone="tomate" onPress={onRetry} />
        </ErrorNotice>
      )}
      {offline && (
        <Animated.View entering={SHOW} exiting={HIDE} style={s.offline}>
          <WifiOff size={16} color={c.inkFaint} />
          <T v="bodySm" tone="muted" style={s.fill}>
            Sin conexión: mostramos la última lista. <RetryLink tone="ink" onPress={onRefresh} />
          </T>
        </Animated.View>
      )}
      {health.down && !offline && (
        <ErrorNotice>
          {short} no responde: los precios son estimados. <RetryLink tone="tomate" onPress={onRetry} />
        </ErrorNotice>
      )}
      {wait && !offline && !health.down && (
        <Animated.View entering={SHOW} exiting={HIDE} style={s.offline} accessibilityLiveRegion="polite">
          <Clock size={16} color={c.inkFaint} style={s.icon} />
          <T v="bodySm" tone="muted" style={s.fill}>
            {waitText(short, wait)}
            {wait === "blocked" && (
              <>
                {" "}
                <RetryLink tone="ink" onPress={onRetry} />
              </>
            )}
          </T>
        </Animated.View>
      )}
      {(partial || taccCount > 0) && (
        <Animated.View entering={SHOW} exiting={HIDE} style={[s.notice, s.warn]}>
          {/* The legend of the mark on each row; what to do about it is in the product's sheet. */}
          {taccCount > 0 && <WarnLine>{taccCount === 1 ? "1 producto sin confirmar como sin TACC" : `${taccCount} productos sin confirmar como sin TACC`}</WarnLine>}
          {!health.down && health.errored > 0 && (
            <WarnLine>
              {health.errored === 1 ? "1 precio no llegó. " : `${health.errored} precios no llegaron. `}
              <RetryLink tone="yema" onPress={onRetry} />
            </WarnLine>
          )}
        </Animated.View>
      )}
    </LayoutAnimationConfig>
  );
}

function ErrorNotice({ children }: { children: ReactNode }) {
  const s = useStyles();
  return (
    <Animated.View entering={SHOW} exiting={HIDE} style={[s.notice, s.error]} accessibilityRole="alert">
      <T v="bodySm" tone="tomate">
        {children}
      </T>
    </Animated.View>
  );
}

function WarnLine({ children }: { children: ReactNode }) {
  const s = useStyles();
  const c = useColors();
  return (
    <View style={s.line}>
      <TriangleAlert size={16} color={c.yemaInk} style={s.icon} />
      <T v="bodySm" tone="yema" style={s.fill}>
        {children}
      </T>
    </View>
  );
}

/** "Probá de nuevo", inside the notice's sentence. */
function RetryLink({ tone, onPress }: { tone: "tomate" | "ink" | "yema"; onPress: () => void }) {
  const s = useStyles();
  return (
    <T v="bodySm" tone={tone} weight="semibold" style={s.underline} accessibilityRole="link" onPress={onPress}>
      Probá de nuevo
    </T>
  );
}

const useStyles = makeStyles((c) => ({
  notice: { marginTop: 12, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 12, gap: 6 },
  error: { backgroundColor: c.tomateTint },
  warn: { backgroundColor: c.yemaTint },
  line: { flexDirection: "row", gap: 8 },
  icon: { marginTop: 3 },
  offline: { marginTop: 12, flexDirection: "row", alignItems: "flex-start", gap: 8, paddingVertical: 4 },
  underline: { textDecorationLine: "underline" },
  fill: { flex: 1 },
}));
