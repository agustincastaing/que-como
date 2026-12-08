// Coto in the app. Coto has no anonymous cart and no deep
// link, and its session cookie never leaves www.coto.com.ar, so the cart can
// only be filled from inside the site. So
// we open www.coto.com.ar in a WebView: the person logs in with their own
// account (we never see the password) and a native button injects the same
// add-to-cart calls the site makes (stores/coto.ts).
//
// ⚠️ UNVERIFIED with a real Coto account.
// To check on a device: success response of addOrRemoveItemToOrderV2, decimal
// kg for weighables, the "not logged in" detection and the /carrito route.

import * as Linking from "expo-linking";
import { ChevronLeft, CircleCheck, LockKeyhole, RotateCw, TriangleAlert, X } from "@/components/ui/icons";
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import { ActivityIndicator, Alert, Modal, Platform, ScrollView, View } from "react-native";
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import type { ShouldStartLoadRequest, WebViewNavigation, WebViewOpenWindowEvent } from "react-native-webview/lib/WebViewTypes";
import { Button, IconButton, notifyHaptic, T } from "@/components/ui";
import { markSentToStore } from "@/lib/analytics/props";
import { cotoPrivate } from "@/lib/coto-session";
import { holdMidTask } from "@/lib/mid-task";
import {
  buildCotoInjection,
  buildCotoSessionProbe,
  COTO_CART_PATH,
  COTO_HOME,
  type CotoCartItem,
  cotoNavigation,
  isCotoUrl as isCoto,
  parseCotoMessage,
} from "@/lib/stores/coto";
import { DUR, EASE_STANDARD, makeStyles, radius, useColors } from "@/theme";
import { warnInDev } from "@/lib/log";
import { openInApp } from "@/lib/open-link";

/** What a visit to Coto loaded, reported when it closes. */
export interface CotoResult {
  added: number;
  /** Names of the products Coto didn't take. */
  failed: string[];
  /** Names of the products never tried: the load stopped partway (login, no answer, a reload) or the person left. */
  pending: string[];
  /** Those same products, to resume from them (never the ones already tried: Coto would add them twice). */
  remaining: CotoCartItem[];
}

/** What a visit reports, given how many of `items` were tried (added or failed). */
export function cotoResult(items: readonly CotoCartItem[], tried: number, added: number, failed: string[]): CotoResult {
  const remaining = items.slice(Math.min(Math.max(tried, 0), items.length));
  return { added, failed, pending: remaining.map((i) => i.name), remaining };
}

interface Props {
  open: boolean;
  onClose: (result: CotoResult) => void;
  items: CotoCartItem[];
}

/** Full-screen Coto with a native "Cargar N productos" bar. Render it inside the handoff sheet so it presents over it. */
export function CotoCartModal({ open, onClose, items }: Props) {
  const browser = useRef<{ requestClose: () => void }>(null);
  return (
    <Modal
      visible={open}
      animationType="slide"
      presentationStyle="fullScreen"
      // Android back: the page goes back first, then the modal closes.
      onRequestClose={() => browser.current?.requestClose()}
    >
      {open && <CotoBrowser ref={browser} items={items} onClose={onClose} />}
    </Modal>
  );
}

// The last list loaded this app session: reopening the same list warns before adding it twice.
let lastLoadedKey: string | null = null;
const listKey = (items: CotoCartItem[]) => items.map((i) => `${i.skuId}:${i.qty}`).join(",");

const newId = () => Math.random().toString(36).slice(2, 10);

/** The WebView methods we use. react-native-webview 14's WebView.d.ts types it as a plain FunctionComponent without `ref`, though the native component forwards it. */
interface WebViewHandle {
  injectJavaScript: (script: string) => void;
  goBack: () => void;
  reload: () => void;
}

type Phase =
  | { kind: "idle" }
  | { kind: "running"; done: number }
  /** Stopped before the end (needs login, page reloaded, no answer): resume from the `from` state. */
  | { kind: "paused"; reason: "login" | "interrupted" }
  | { kind: "done" };

function CotoBrowser({ items, onClose: report, ref }: { items: CotoCartItem[]; onClose: (result: CotoResult) => void; ref: React.Ref<{ requestClose: () => void }> }) {
  const s = useStyles();
  const c = useColors();
  const insets = useSafeAreaInsets();
  const web = useRef<WebViewHandle>(null);
  const runId = useRef(newId());
  const probeId = useRef(newId());
  const watchdog = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const [nav, setNav] = useState<{ url: string; canGoBack: boolean; loading: boolean }>({ url: COTO_HOME, canGoBack: false, loading: true });
  const [progress, setProgress] = useState(0);
  // The page didn't load (no connection, Coto down): our own notice instead of WebKit's, and nothing to load into.
  const [loadFailed, setLoadFailed] = useState(false);
  const [loggedIn, setLoggedIn] = useState<boolean | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  // Items already tried (added or failed) across runs, so resuming never adds one twice.
  const [from, setFrom] = useState(0);
  const [added, setAdded] = useState(0);
  const [failed, setFailed] = useState<string[]>([]);
  const [loadedBefore] = useState(() => lastLoadedKey === listKey(items));

  const total = items.length;
  const remaining = total - from;
  const running = phase.kind === "running";
  const onCoto = isCoto(nav.url);

  useEffect(() => () => clearTimeout(watchdog.current), []);
  // An OTA reload would restart the app over a half-loaded cart (and its "already loaded" guard): not while this is open.
  useEffect(() => holdMidTask("coto"), []);
  // After "Borrar mis datos" Coto opens without the saved login (coto-session.ts); the WebView waits to know which.
  const [privateStore, setPrivateStore] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    cotoPrivate().then((p) => live && setPrivateStore(p));
    return () => {
      live = false;
    };
  }, []);

  // The current run: where it started in `items` and what it reported last.
  const run = useRef({ base: 0, done: 0, added: 0, failed: [] as string[] });

  /** Stop listening to the current run and keep what it reported, so resuming never adds an item twice. */
  const interrupt = (reason: "login" | "interrupted", at?: number) => {
    clearTimeout(watchdog.current);
    const r = run.current;
    runId.current = newId();
    setAdded((a) => a + r.added);
    setFailed((f) => [...f, ...r.failed]);
    setFrom(r.base + (at ?? r.done));
    setPhase({ kind: "paused", reason });
  };

  const armWatchdog = () => {
    clearTimeout(watchdog.current);
    // One add takes well under a second; 45 s without news means the page died or hung.
    watchdog.current = setTimeout(() => interrupt("interrupted"), 45_000);
  };

  const probe = () => web.current?.injectJavaScript(buildCotoSessionProbe(probeId.current));

  const start = () => {
    if (!onCoto || nav.loading || running) return;
    runId.current = newId();
    run.current = { base: from, done: 0, added: 0, failed: [] };
    setPhase({ kind: "running", done: 0 });
    armWatchdog();
    web.current?.injectJavaScript(buildCotoInjection(items.slice(from), runId.current));
  };

  const finish = (addedNow: number, failedNow: string[]) => {
    clearTimeout(watchdog.current);
    runId.current = newId();
    const allAdded = added + addedNow;
    const allFailed = [...failed, ...failedNow];
    setAdded(allAdded);
    setFailed(allFailed);
    setFrom(total);
    setPhase({ kind: "done" });
    if (allAdded > 0) {
      lastLoadedKey = listKey(items);
      markSentToStore({ store: "coto", method: "coto_in_app", lines: items.length, added: allAdded, failed: allFailed.length, total: null });
    }
    notifyHaptic(allFailed.length ? "warning" : "success");
    // The result stays in the native bar; the page shows the cart. ⚠️ Route unverified.
    if (allAdded > 0) web.current?.injectJavaScript(`location.href=${JSON.stringify(COTO_CART_PATH)};true;`);
  };

  const onMessage = (e: WebViewMessageEvent) => {
    // Only trust messages from Coto's own page.
    if (!isCoto(e.nativeEvent.url)) return;
    const session = parseCotoMessage(e.nativeEvent.data, probeId.current);
    if (session?.type === "session") {
      setLoggedIn(session.loggedIn);
      return;
    }
    // Counts must fit the items this run injected; anything else (a page script posting with our run id) is dropped.
    const m = parseCotoMessage(e.nativeEvent.data, runId.current, total - run.current.base);
    if (!m) return;
    switch (m.type) {
      case "progress":
        run.current = { ...run.current, done: m.done, added: m.added, failed: m.failed };
        setPhase({ kind: "running", done: m.done });
        armWatchdog();
        break;
      case "done":
        finish(m.added, m.failed);
        break;
      case "login":
        run.current = { ...run.current, added: m.added, failed: m.failed };
        interrupt("login", m.at);
        setLoggedIn(false);
        notifyHaptic("warning");
        break;
      case "busy":
        // A previous run is still going in the page (it outlived our watchdog): wait for it.
        run.current = { ...run.current, done: 0, added: 0, failed: [] };
        interrupt("interrupted");
        break;
      case "wrong-host":
        interrupt("interrupted");
        break;
    }
  };

  const onNav = (n: WebViewNavigation) => {
    const changed = n.url !== nav.url;
    setNav({ url: n.url, canGoBack: n.canGoBack, loading: n.loading });
    // The SPA logs in without a full reload: check the session again when the URL settles.
    if (changed && !n.loading && isCoto(n.url)) probe();
  };

  /** Links off Coto open over the WebView in the in-app browser, so the cart page and its session stay where they are. */
  const openOutside = (url: string) => {
    openInApp(url, { tint: c.accent });
  };

  const onShouldStart = (req: ShouldStartLoadRequest) => {
    const decision = cotoNavigation(req);
    if (decision === "browser") openOutside(req.url);
    else if (decision === "system") Linking.openURL(req.url).catch(warnInDev("no pudimos abrir el enlace"));
    return decision === "load";
  };

  // target=_blank and window.open: never load over the cart page.
  const onOpenWindow = (e: WebViewOpenWindowEvent) => {
    const url = e.nativeEvent.targetUrl;
    const decision = cotoNavigation({ url, popup: true });
    if (decision === "browser") openOutside(url);
    // react-native-webview cancels the popup once onOpenWindow is set; load Coto's own here.
    else if (decision === "load") web.current?.injectJavaScript(`location.href=${JSON.stringify(url)};true;`);
  };

  // What went in, counting a run cut short by «Salir igual», and what was never tried.
  const onClose = () =>
    report(
      running
        ? cotoResult(items, run.current.base + run.current.done, added + run.current.added, [...failed, ...run.current.failed])
        : cotoResult(items, phase.kind === "done" ? total : from, added, failed),
    );

  const close = () => {
    if (!running) return onClose();
    Alert.alert("Estamos cargando tu carrito", "Si salís ahora, quedan productos sin agregar.", [
      { text: "Seguir cargando", style: "cancel" },
      { text: "Salir igual", style: "destructive", onPress: onClose },
    ]);
  };

  // Android back button: page history first.
  const requestClose = () => {
    if (nav.canGoBack && !running) web.current?.goBack();
    else close();
  };
  useImperativeHandle(ref, () => ({ requestClose }));

  // The whole host, cut at the start if it must be: its end is what tells coto.com.ar from coto.com.ar.evil.example.
  const host = (() => {
    try {
      return new URL(nav.url).hostname;
    } catch {
      return "www.coto.com.ar";
    }
  })();

  const label =
    phase.kind === "running"
      ? `Cargando ${Math.min(from + phase.done + 1, total)} de ${total}…`
      : from > 0 && remaining > 0
        ? `Cargar ${remaining === 1 ? "el que falta" : `los ${remaining} que faltan`}`
        : `Cargar ${total} ${total === 1 ? "producto" : "productos"}`;

  return (
    <View style={[s.root, { paddingTop: insets.top }]}>
      <View style={s.bar}>
        <IconButton label="Cerrar Coto" bare onPress={close}>
          <X size={22} color={c.ink} />
        </IconButton>
        <View style={[s.address, !onCoto && s.addressAway]} accessible accessibilityLabel={onCoto ? `Estás en ${host}` : `Saliste de Coto: estás en ${host}`}>
          {onCoto ? <LockKeyhole size={13} color={c.inkFaint} /> : <TriangleAlert size={13} color={c.yemaInk} />}
          <T v="label" tone={onCoto ? "muted" : undefined} numberOfLines={1} ellipsizeMode="head" style={[s.host, !onCoto && s.hostAway]}>
            {onCoto ? host : `Saliste de Coto · ${host}`}
          </T>
        </View>
        <IconButton label="Atrás" bare disabled={!nav.canGoBack} accessibilityState={{ disabled: !nav.canGoBack }} onPress={() => web.current?.goBack()} style={!nav.canGoBack && { opacity: 0.35 }}>
          <ChevronLeft size={22} color={c.ink} />
        </IconButton>
        <IconButton label="Recargar" bare disabled={running} accessibilityState={{ disabled: running }} onPress={() => web.current?.reload()} style={running && { opacity: 0.35 }}>
          <RotateCw size={20} color={c.ink} />
        </IconButton>
      </View>
      <View style={s.track} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {nav.loading && <ProgressBar progress={Math.max(0.08, progress)} />}
      </View>

      {privateStore === null ? (
        <View style={s.page} />
      ) : (
        <WebView
          ref={web as never}
          source={{ uri: COTO_HOME }}
          incognito={privateStore}
          style={s.page}
          // The Coto login survives app restarts because iOS keeps it in WebKit's default persistent
          // WKWebsiteDataStore (cacheEnabled at its default; incognito only after "Borrar mis datos"). No sharedCookiesEnabled:
          // it would copy every Coto cookie, HttpOnly session included, into the native jar that the
          // app's own fetch uses, and nothing outside this WebView needs them.
          domStorageEnabled
          allowsBackForwardNavigationGestures
          setSupportMultipleWindows={false}
          webviewDebuggingEnabled={__DEV__}
          onMessage={onMessage}
          onNavigationStateChange={onNav}
          onLoadProgress={(e) => setProgress(e.nativeEvent.progress)}
          onError={() => setLoadFailed(true)}
          onHttpError={(e) => {
            if (e.nativeEvent.statusCode >= 500 && isCoto(e.nativeEvent.url)) setLoadFailed(true);
          }}
          renderError={() => (
            <View style={s.loadError}>
              <T v="title" center accessibilityRole="header">
                No pudimos abrir Coto
              </T>
              <T tone="muted" center style={s.loadErrorText}>
                Revisá tu conexión y probá de nuevo. Tu lista sigue en Compras.
              </T>
              <Button label="Probar de nuevo" variant="secondary" style={s.loadErrorRetry} onPress={() => web.current?.reload()} />
            </View>
          )}
          onLoadStart={() => {
            setLoadFailed(false);
            // A full page load kills a running script: resume later from the last reported item.
            if (running) interrupt("interrupted");
          }}
          onLoadEnd={(e) => {
            setNav((n) => ({ ...n, loading: false }));
            if (isCoto(e.nativeEvent.url)) probe();
          }}
          onContentProcessDidTerminate={() => web.current?.reload()}
          onRenderProcessGone={() => web.current?.reload()}
          // Every URL reaches our handler: with the default whitelist the library itself hands any
          // non-http(s) URL to Linking.openURL, from any frame and without a tap.
          originWhitelist={["*"]}
          onShouldStartLoadWithRequest={onShouldStart}
          onOpenWindow={onOpenWindow}
        />
      )}

      <View style={[s.dock, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        <DockNote phase={phase} loggedIn={loggedIn} added={added} failed={failed} total={total} loadedBefore={loadedBefore} />
        {phase.kind === "done" ? (
          <View style={s.row}>
            <Button label="Ver el carrito" variant="secondary" style={s.fill} onPress={() => web.current?.injectJavaScript(`location.href=${JSON.stringify(COTO_CART_PATH)};true;`)} />
            <Button label="Listo" style={s.done} onPress={onClose} />
          </View>
        ) : (
          <Button
            label={label}
            loading={running}
            disabled={!total || !onCoto || loadFailed || (nav.loading && !running)}
            onPress={start}
            accessibilityHint="Suma los productos de tu lista al carrito de Coto con tu cuenta."
          />
        )}
      </View>
    </View>
  );
}

/**
 * The page's thin load bar. WebKit reports progress in a few uneven jumps: the bar eases forward
 * between them (scaleX from the left edge; the bar has square ends, so nothing distorts) and
 * snaps back when a new page starts lower.
 */
function ProgressBar({ progress }: { progress: number }) {
  const s = useStyles();
  const v = useSharedValue(progress);
  const target = useRef(progress);
  useEffect(() => {
    if (progress < target.current) v.set(progress);
    else v.set(withTiming(progress, { duration: DUR.state, easing: EASE_STANDARD, reduceMotion: ReduceMotion.System }));
    target.current = progress;
  }, [progress, v]);
  const fill = useAnimatedStyle(() => ({ transform: [{ scaleX: v.get() }] }));
  return <Animated.View style={[s.progress, fill]} />;
}

function DockNote({ phase, loggedIn, added, failed, total, loadedBefore }: { phase: Phase; loggedIn: boolean | null; added: number; failed: string[]; total: number; loadedBefore: boolean }) {
  const s = useStyles();
  const c = useColors();
  if (phase.kind === "done") {
    const all = added === total;
    return (
      <View style={s.result} accessibilityLiveRegion="polite" accessible>
        <View style={s.row}>
          {all ? <CircleCheck size={20} color={c.albahaca} /> : <TriangleAlert size={20} color={c.yemaInk} />}
          <T weight="semibold" style={s.fill}>
            {added === 0 ? "No pudimos agregar ningún producto." : `Agregamos ${added} de ${total} ${total === 1 ? "producto" : "productos"}.`}
          </T>
        </View>
        {failed.length > 0 && (
          <ScrollView style={s.maxHeight110} nestedScrollEnabled>
            <T v="bodySm" tone="muted">
              No pudimos: {failed.join(", ")}. Buscalos en Coto o probá más tarde.
            </T>
          </ScrollView>
        )}
      </View>
    );
  }
  if (phase.kind === "paused" && phase.reason === "login") {
    return (
      <Note tone="tomate">
        Coto nos pidió que inicies sesión. Entrá con tu cuenta en la página y volvé a tocar el botón.{added > 0 ? ` Ya sumamos ${added}.` : ""}
      </Note>
    );
  }
  if (phase.kind === "paused") {
    return <Note tone="yema">Se cortó la carga. Tocá el botón para seguir con los que faltan.</Note>;
  }
  if (phase.kind === "running") {
    return (
      <View style={[s.row, { minHeight: 24 }]}>
        <ActivityIndicator size="small" color={c.inkMuted} />
        <T v="bodySm" tone="muted" style={s.fill}>
          No cierres esta pantalla mientras cargamos.
        </T>
      </View>
    );
  }
  if (loadedBefore) return <Note tone="yema">Ya cargaste esta lista en Coto. Si la cargás de nuevo, los productos se suman otra vez.</Note>;
  if (loggedIn === false) return <Note tone="yema">Primero iniciá sesión con tu cuenta de Coto. Después tocá el botón.</Note>;
  return (
    <T v="meta" tone="muted">
      {loggedIn ? "Listo para cargar en tu cuenta de Coto." : "Iniciá sesión con tu cuenta de Coto y tocá el botón."} Tu contraseña queda en Coto: no la vemos ni la guardamos.
    </T>
  );
}

function Note({ tone, children }: { tone: "yema" | "tomate"; children: React.ReactNode }) {
  const s = useStyles();
  const c = useColors();
  const ink = tone === "yema" ? c.yemaInk : c.tomateInk;
  return (
    <View style={[s.note, { backgroundColor: tone === "yema" ? c.yemaTint : c.tomateTint }]} accessibilityLiveRegion="polite">
      <TriangleAlert size={18} color={ink} style={s.marginTop2} />
      <T v="bodySm" style={{ flex: 1, color: ink }}>
        {children}
      </T>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.enamelRaised },
  bar: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8, gap: 4, minHeight: 52 },
  address: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: c.enamelSunken,
    paddingHorizontal: 12,
  },
  track: { height: 2, backgroundColor: c.line },
  progress: { width: "100%", height: 2, backgroundColor: c.accent, transformOrigin: "left" },
  dock: {
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: c.line,
    backgroundColor: c.enamelRaised,
    ...(Platform.OS === "ios" ? { shadowColor: c.shadow, shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: -4 } } : { elevation: 8 }),
  },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  result: { gap: 6 },
  note: { flexDirection: "row", gap: 8, borderRadius: radius.sm, paddingHorizontal: 12, paddingVertical: 10 },
  fill: { flex: 1 },
  maxHeight110: { maxHeight: 110 },
  marginTop2: { marginTop: 2 },
  page: { flex: 1, backgroundColor: c.white },
  loadError: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32, backgroundColor: c.enamel },
  loadErrorText: { marginTop: 8, marginBottom: 20 },
  // Under the centred title and text (a Button hugs the left edge by default).
  loadErrorRetry: { alignSelf: "center" },
  addressAway: { backgroundColor: c.yemaTint },
  host: { flexShrink: 1 },
  hostAway: { color: c.yemaInk },
  done: { flex: 1, alignSelf: "auto" },
}));
