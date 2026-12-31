// A store's own site in the app, to fill its cart from inside: Coto has no anonymous cart and no deep
// link, and Cencosud's chains (Jumbo, Disco, Vea) stopped taking theirs. We open the site in a WebView and
// a native button injects the same add-to-cart calls the site makes (stores/coto.ts, stores/cencosud.ts).
// Where an account is needed the person logs in on the store's page (we never see the password).
//
// ⚠️ UNVERIFIED with a real Coto account.
// To check on a device: success response of addOrRemoveItemToOrderV2, decimal
// kg for weighables, the "not logged in" detection and the /carrito route.
// ⚠️ UNVERIFIED with a real Cencosud account: that the cart survives «Comprar ahora»'s login.

import * as Linking from "expo-linking";
import { ChevronLeft, CircleCheck, LockKeyhole, RotateCw, TriangleAlert, X } from "@/components/ui/icons";
import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from "react";
import { ActivityIndicator, Alert, Modal, Platform, ScrollView, View } from "react-native";
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import type { ShouldStartLoadRequest, WebViewNavigation, WebViewOpenWindowEvent } from "react-native-webview/lib/WebViewTypes";
import { useBottomInset, Button, IconButton, notifyHaptic, T } from "@/components/ui";
import { type StoreSiteStep, track } from "@/lib/analytics";
import { markSentToStore } from "@/lib/analytics/props";
import { cotoPrivate } from "@/lib/coto-session";
import { sentAmounts, setSent } from "@/lib/handoff-followup";
import { holdMidTask } from "@/lib/mid-task";
import { type CartMessage, parseCartMessage, type StoreCartItem, type StoreSite } from "@/lib/stores/site";
import { DUR, EASE_STANDARD, makeStyles, radius, useColors } from "@/theme";
import { warnInDev } from "@/lib/log";
import { openInApp } from "@/lib/open-link";

/** What a visit to the store's site loaded, reported when it closes. */
export interface StoreCartResult {
  added: number;
  /** Names of the products the store didn't take. */
  failed: string[];
  /** Names of the products never tried: the load stopped partway (login, no answer, a reload) or the person left. */
  pending: string[];
  /** Those same products, to resume from them (never the ones already tried: the store could add them twice). */
  remaining: StoreCartItem[];
}

/** What a visit reports, given how many of `items` were tried (added or failed). */
export function storeCartResult(items: readonly StoreCartItem[], tried: number, added: number, failed: string[]): StoreCartResult {
  const remaining = items.slice(Math.min(Math.max(tried, 0), items.length));
  return { added, failed, pending: remaining.map((i) => i.name), remaining };
}

/**
 * What the last finished load put in, for a run that starts at item `base`: the run takes out what it doesn't list,
 * so the items of this same list already tried (before `base`) leave it, or resuming would take them out.
 */
export function sentBefore(sent: Readonly<Record<string, number>>, items: readonly StoreCartItem[], base: number): Record<string, number> {
  const tried = new Set(items.slice(0, Math.max(base, 0)).map((i) => i.skuId));
  return Object.fromEntries(Object.entries(sent).filter(([sku]) => !tried.has(sku)));
}

interface Props {
  open: boolean;
  onClose: (result: StoreCartResult) => void;
  site: StoreSite;
  items: StoreCartItem[];
}

/** The store's site, full screen, with a native "Cargar N productos" bar. Render it inside the handoff sheet so it presents over it. */
export function StoreCartModal({ open, onClose, site, items }: Props) {
  const browser = useRef<{ requestClose: () => void }>(null);
  return (
    <Modal
      visible={open}
      animationType="slide"
      presentationStyle="fullScreen"
      // Android back: the page goes back first, then the modal closes.
      onRequestClose={() => browser.current?.requestClose()}
    >
      {open && <StoreBrowser ref={browser} site={site} items={items} onClose={onClose} />}
    </Modal>
  );
}

// The last list loaded this app session: reopening the same list warns before adding it twice.
let lastLoadedKey: string | null = null;
const listKey = (site: StoreSite, items: StoreCartItem[]) => `${site.id}|` + items.map((i) => `${i.skuId}:${i.qty}`).join(",");

/** Our bar is laid out small, and the page with its new height. */
const BAR_SHRUNK_MS = 400;
/** Longer than any page here takes to load. */
const LOAD_MAX_MS = 10_000;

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

function StoreBrowser({ site, items, onClose: report, ref }: { site: StoreSite; items: StoreCartItem[]; onClose: (result: StoreCartResult) => void; ref: React.Ref<{ requestClose: () => void }> }) {
  const s = useStyles();
  const c = useColors();
  const { short } = site;
  const insets = useSafeAreaInsets();
  // The window's own home-indicator gap: opened from a tab, the screen's inset also counts the tab bar this screen covers.
  const bottom = useBottomInset();
  const web = useRef<WebViewHandle>(null);
  const runId = useRef(newId());
  const probeId = useRef(newId());
  const watchdog = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const [nav, setNav] = useState<{ url: string; canGoBack: boolean; loading: boolean }>({ url: site.home, canGoBack: false, loading: true });
  const [progress, setProgress] = useState(0);
  // The page didn't load (no connection, the store down): our own notice instead of WebKit's, and nothing to load into.
  const [loadFailed, setLoadFailed] = useState(false);
  const [loggedIn, setLoggedIn] = useState<boolean | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  // Items already tried (added or failed) across runs, so resuming never adds one twice.
  const [from, setFrom] = useState(0);
  const [added, setAdded] = useState(0);
  const [failed, setFailed] = useState<string[]>([]);
  // Products in the store's cart that aren't on this list (the person's own, or an older list's).
  const [extra, setExtra] = useState(0);
  // «Ver el carrito» on a store whose cart is a panel of its site: our bar shrinks, or it hides the products.
  const [browsing, setBrowsing] = useState(false);
  const [loadedBefore] = useState(() => site.repeatAdds && lastLoadedKey === listKey(site, items));

  const total = items.length;
  const remaining = total - from;
  const running = phase.kind === "running";
  const onSite = site.isOwn(nav.url);
  // The whole host, cut at the start if it must be: its end is what tells coto.com.ar from coto.com.ar.evil.example.
  const host = (() => {
    try {
      return new URL(nav.url).hostname;
    } catch {
      return site.host;
    }
  })();

  useEffect(() => () => clearTimeout(watchdog.current), []);
  // Where a visit stops, each step as it happens: a phone that kills the app with the site open still says how far it got.
  const [openedAt] = useState(() => Date.now());
  const told = useRef(new Set<StoreSiteStep>());
  const tell = (step: StoreSiteStep) => {
    if (told.current.has(step)) return;
    told.current.add(step);
    track("Store Site Step", { store: site.id, step, seconds: Math.round((Date.now() - openedAt) / 1000) });
  };
  const tellOpened = useEffectEvent(() => tell("opened"));
  useEffect(() => tellOpened(), []);
  // An OTA reload would restart the app over a half-loaded cart (and its "already loaded" guard): not while this is open.
  useEffect(() => holdMidTask("coto"), []);
  // A page whose load never reports its end (one the site cancels) doesn't keep the button off. One that hasn't begun to
  // arrive does: there is no page to load into.
  const started = progress > 0.1; // WebKit says 0.1 as soon as it asks, before anything arrives.
  useEffect(() => {
    if (!nav.loading || !started) return;
    const t = setTimeout(() => setNav((n) => ({ ...n, loading: false })), LOAD_MAX_MS);
    return () => clearTimeout(t);
  }, [nav.loading, nav.url, started]);
  // After "Borrar mis datos" the store opens without the saved login (coto-session.ts); the WebView waits to know which.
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
    tell(reason === "login" ? "login_required" : "interrupted");
    const r = run.current;
    runId.current = newId();
    // A whole list loaded again («Cargar de nuevo») and cut short takes nothing away from what had gone in.
    setAdded((a) => (r.base ? a + r.added : Math.max(a, r.added)));
    setFailed((f) => (r.base ? [...f, ...r.failed] : r.failed.length ? r.failed : f));
    setFrom((f) => Math.max(f, r.base + (at ?? r.done)));
    setPhase({ kind: "paused", reason });
  };

  const armWatchdog = () => {
    clearTimeout(watchdog.current);
    // One add takes well under a second; 45 s without news means the page died or hung.
    watchdog.current = setTimeout(() => interrupt("interrupted"), 45_000);
  };

  // This load came back wrong: its end isn't the page being there.
  const pageBroke = useRef(false);
  const pageFailed = (show = true) => {
    pageBroke.current = true;
    if (show) setLoadFailed(true);
    tell("page_failed");
  };

  const probe = () => site.probe && web.current?.injectJavaScript(site.probe(probeId.current));

  const start = (base = from < total ? from : 0) => {
    if (!onSite || nav.loading || running) return;
    if (host !== site.host) {
      // On the store's checkout: the list loads from its main site, so go back there first.
      setPhase({ kind: "idle" });
      web.current?.injectJavaScript(`location.href=${JSON.stringify(site.home)};true;`);
      return;
    }
    runId.current = newId();
    run.current = { base, done: 0, added: 0, failed: [] };
    setPhase({ kind: "running", done: 0 });
    tell(told.current.has("load_tapped") ? "load_resumed" : "load_tapped");
    armWatchdog();
    web.current?.injectJavaScript(site.load(items.slice(base), runId.current, sentBefore(sentAmounts(site.id), items, base)));
  };

  /** The whole list once more, for a store where that only sets the amounts again (the login may have left the cart empty). */
  const again = () => {
    setBrowsing(false);
    start(0);
  };

  const showCart = () => {
    const open = () => web.current?.injectJavaScript(site.showCart);
    if (site.needsLogin) return open();
    // The site sizes its cart panel as it opens, once: not before our bar has shrunk.
    setBrowsing(true);
    setTimeout(open, BAR_SHRUNK_MS);
  };

  const finish = ({ added: addedNow, failed: failedNow, loaded, extra: others = 0 }: Extract<CartMessage, { type: "done" }>) => {
    clearTimeout(watchdog.current);
    runId.current = newId();
    // A load from the top («Cargar de nuevo») says it all; one that resumed adds to what had gone in.
    const resumed = run.current.base > 0;
    const allAdded = resumed ? added + addedNow : addedNow;
    const allFailed = resumed ? [...failed, ...failedNow] : failedNow;
    setAdded(allAdded);
    setFailed(allFailed);
    setFrom(total);
    setExtra(others);
    setPhase({ kind: "done" });
    tell(allAdded > 0 ? "loaded" : "nothing_added");
    if (allAdded > 0) {
      if (loaded) setSent(site.id, items.flatMap((i) => (loaded[i.skuId] ? [{ sku: i.skuId, name: i.name, qty: loaded[i.skuId] }] : [])));
      lastLoadedKey = listKey(site, items);
      markSentToStore({ store: site.id, method: site.id === "coto" ? "coto_in_app" : site.id === "laanonima" ? "laanonima_in_app" : "cencosud_in_app", lines: items.length, added: allAdded, failed: allFailed.length, total: null });
    }
    notifyHaptic(allFailed.length ? "warning" : "success");
    // The result stays in the native bar; the page shows the cart.
    if (allAdded > 0) web.current?.injectJavaScript(site.afterLoad);
  };

  const onMessage = (e: WebViewMessageEvent) => {
    // Only trust messages from the store's own page.
    if (!site.isOwn(e.nativeEvent.url)) return;
    const session = parseCartMessage(e.nativeEvent.data, probeId.current);
    if (session?.type === "session") {
      setLoggedIn(session.loggedIn);
      if (session.loggedIn !== null) tell(session.loggedIn ? "signed_in" : "signed_out");
      return;
    }
    // Counts must fit the items this run injected; anything else (a page script posting with our run id) is dropped.
    const m = parseCartMessage(e.nativeEvent.data, runId.current, total - run.current.base);
    if (!m) return;
    switch (m.type) {
      case "progress":
        run.current = { ...run.current, done: m.done, added: m.added, failed: m.failed };
        setPhase({ kind: "running", done: m.done });
        armWatchdog();
        break;
      case "done":
        finish(m);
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
      case "error":
        interrupt("interrupted");
        break;
    }
  };

  const onNav = (n: WebViewNavigation) => {
    const changed = n.url !== nav.url;
    // Loading starts and ends with onLoadStart and onLoadEnd. `n.loading` may still be true in the event that ends
    // a load (iOS, going back), after onLoadEnd: taken at its word, it left the button off until a reload.
    setNav((p) => ({ url: n.url, canGoBack: n.canGoBack, loading: p.loading && n.loading }));
    // The SPA logs in without a full reload: check the session again when the URL settles.
    if (changed && !n.loading && site.isOwn(n.url)) probe();
  };

  /** Links off the store's site open over the WebView in the in-app browser, so the cart page and its session stay where they are. */
  const openOutside = (url: string) => {
    openInApp(url, { tint: c.accent });
  };

  const onShouldStart = (req: ShouldStartLoadRequest) => {
    const decision = site.navigation(req);
    if (decision === "browser") openOutside(req.url);
    else if (decision === "system") Linking.openURL(req.url).catch(warnInDev("no pudimos abrir el enlace"));
    return decision === "load";
  };

  // target=_blank and window.open: never load over the cart page.
  const onOpenWindow = (e: WebViewOpenWindowEvent) => {
    const url = e.nativeEvent.targetUrl;
    const decision = site.navigation({ url, popup: true });
    if (decision === "browser") openOutside(url);
    // react-native-webview cancels the popup once onOpenWindow is set; load the store's own here.
    else if (decision === "load") web.current?.injectJavaScript(`location.href=${JSON.stringify(url)};true;`);
  };

  // What went in, counting a run cut short by «Salir igual», and what was never tried.
  const onClose = () => {
    tell("closed");
    report(
      running
        ? storeCartResult(items, Math.max(from, run.current.base + run.current.done), added + run.current.added, [...failed, ...run.current.failed])
        : storeCartResult(items, phase.kind === "done" ? total : from, added, failed),
    );
  };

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

  const compact = browsing && phase.kind === "done";
  const label =
    phase.kind === "running"
      ? `Cargando ${Math.min(from + phase.done + 1, total)} de ${total}…`
      : from > 0 && remaining > 0
        ? `Cargar ${remaining === 1 ? "el que falta" : `los ${remaining} que faltan`}`
        : `Cargar ${total} ${total === 1 ? "producto" : "productos"}`;

  return (
    <View style={[s.root, { paddingTop: insets.top }]}>
      <View style={s.bar}>
        <IconButton label={`Cerrar ${short}`} bare onPress={close}>
          <X size={22} color={c.ink} />
        </IconButton>
        <View style={[s.address, !onSite && s.addressAway]} accessible accessibilityLabel={onSite ? `Estás en ${host}` : `Saliste de ${short}: estás en ${host}`}>
          {onSite ? <LockKeyhole size={13} color={c.inkFaint} /> : <TriangleAlert size={13} color={c.yemaInk} />}
          <T v="label" tone={onSite ? "muted" : undefined} numberOfLines={1} ellipsizeMode="head" style={[s.host, !onSite && s.hostAway]}>
            {onSite ? host : `Saliste de ${short} · ${host}`}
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
          source={{ uri: site.home }}
          incognito={privateStore}
          style={s.page}
          // The login survives app restarts because iOS keeps it in WebKit's default persistent
          // WKWebsiteDataStore (cacheEnabled at its default; incognito only after "Borrar mis datos"). No sharedCookiesEnabled:
          // it would copy every store cookie, HttpOnly session included, into the native jar that the
          // app's own fetch uses, and nothing outside this WebView needs them.
          domStorageEnabled
          allowsBackForwardNavigationGestures
          setSupportMultipleWindows={false}
          webviewDebuggingEnabled={__DEV__}
          onMessage={onMessage}
          onNavigationStateChange={onNav}
          onLoadProgress={(e) => {
            setProgress(e.nativeEvent.progress);
            if (e.nativeEvent.progress >= 1) setNav((n) => ({ ...n, loading: false }));
          }}
          onError={() => pageFailed()}
          onHttpError={(e) => {
            // A 4xx (the store turning us away) is told, and its own page left on screen.
            if (site.isOwn(e.nativeEvent.url)) pageFailed(e.nativeEvent.statusCode >= 500);
          }}
          renderError={() => (
            <View style={s.loadError}>
              <T v="title" center accessibilityRole="header">
                No pudimos abrir {short}
              </T>
              <T tone="muted" center style={s.loadErrorText}>
                Revisá tu conexión y probá de nuevo. Tu lista sigue en Compras.
              </T>
              <Button label="Probar de nuevo" variant="secondary" style={s.loadErrorRetry} onPress={() => web.current?.reload()} />
            </View>
          )}
          onLoadStart={() => {
            setLoadFailed(false);
            pageBroke.current = false;
            setNav((n) => ({ ...n, loading: true }));
            // A full page load kills a running script: resume later from the last reported item.
            if (running) interrupt("interrupted");
          }}
          onLoadEnd={(e) => {
            setNav((n) => ({ ...n, loading: false }));
            if (!site.isOwn(e.nativeEvent.url)) return;
            if (!pageBroke.current) tell("page_loaded");
            probe();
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

      <View style={[s.dock, { paddingBottom: Math.max(bottom, 16) }]}>
        {!compact && <DockNote site={site} closingEmpties={privateStore === true} extra={extra} phase={phase} loggedIn={loggedIn} added={added} failed={failed} total={total} loadedBefore={loadedBefore} />}
        {compact ? (
          <View style={s.row}>
            <Button variant="link" label="Más opciones" onPress={() => setBrowsing(false)} />
            <View style={s.fill} />
            <Button variant="secondary" label="Listo" onPress={onClose} />
          </View>
        ) : phase.kind === "done" ? (
          <>
            <View style={s.row}>
              <Button label="Ver el carrito" variant={site.needsLogin ? "secondary" : undefined} style={s.done} disabled={nav.loading} onPress={showCart} />
              <Button label="Listo" variant={site.needsLogin ? undefined : "secondary"} style={s.done} onPress={onClose} />
            </View>
            {!site.repeatAdds && <Button variant="link" label="Cargar de nuevo" onPress={again} style={s.again} />}
          </>
        ) : (
          <Button
            label={label}
            loading={running}
            disabled={!total || !onSite || loadFailed || (nav.loading && !running)}
            onPress={() => start()}
            accessibilityHint={`Suma los productos de tu lista al carrito de ${short}.`}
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

function DockNote({ site, closingEmpties, extra, phase, loggedIn, added, failed, total, loadedBefore }: { site: StoreSite; /** The private session holds the cart, and ends with this screen. */ closingEmpties: boolean; extra: number; phase: Phase; loggedIn: boolean | null; added: number; failed: string[]; total: number; loadedBefore: boolean }) {
  const s = useStyles();
  const c = useColors();
  const { short } = site;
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
              No pudimos: {failed.join(", ")}. Buscalos en {short} o probá más tarde.
            </T>
          </ScrollView>
        )}
        {extra > 0 && (
          <T v="bodySm" tone="muted">
            {extra === 1 ? "Tu carrito tiene además 1 producto que no es" : `Tu carrito tiene además ${extra} productos que no son`} de esta lista.
          </T>
        )}
        {added > 0 && !site.needsLogin && (
          <T v="bodySm" tone="muted">
            Pagá acá mismo{site.payHint ? `: ${site.payHint}` : "."} Este carrito no se ve en Safari ni en la app de {short}
            {closingEmpties ? ", y se pierde si cerrás esta pantalla" : ""}.
          </T>
        )}
      </View>
    );
  }
  if (phase.kind === "paused" && phase.reason === "login") {
    return (
      <Note tone="tomate">
        {short} pide que inicies sesión. Entrá y volvé a tocar el botón.{added > 0 ? ` Ya sumamos ${added}.` : ""}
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
  if (loadedBefore) return <Note tone="yema">Ya cargaste esta lista en {short}. Si la cargás de nuevo, los productos se suman otra vez.</Note>;
  if (!site.needsLogin) {
    return (
      <T v="meta" tone="muted">
        {short} te pide tu cuenta recién para pagar. No vemos tu contraseña.
      </T>
    );
  }
  // Logged in: the button is the whole instruction. Before that, one quiet line where the password gets typed.
  if (loggedIn) return null;
  return (
    <View style={s.row} accessibilityLiveRegion="polite">
      <LockKeyhole size={16} color={c.inkMuted} />
      <T v="bodySm" tone="muted" style={s.fill}>
        Iniciá sesión en {short}. No vemos tu contraseña.
      </T>
    </View>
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
  again: { alignSelf: "center" },
}));
