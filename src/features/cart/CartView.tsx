import { Image } from "expo-image";
import { router, useFocusEffect, useIsFocused } from "expo-router";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Linking, RefreshControl, ScrollView, Share, useWindowDimensions, View } from "react-native";
import Animated, { Easing, LinearTransition, ReduceMotion } from "react-native-reanimated";
import { Button, notifyHaptic, Screen, softHaptic, T, tapHaptic } from "@/components/ui";
import { afterSheet } from "@/features/plan/actions";
import { BestDayCard, cardHeadline, storeBestLine } from "@/features/promos/BestDayCard";
import { PromoSheet } from "@/features/promos/PromoSheet";
import { RiskSheet } from "@/features/promos/RiskSheet";
import { useShoppingAdvice } from "@/features/promos/useAdvice";
import { track } from "@/lib/analytics";
import { markSentToStore, overBudget } from "@/lib/analytics/props";
import { noteSeenWeek } from "@/lib/reminder-offer";
import { type AppState, markShopped, setState, useAppState } from "@/lib/app-state";
import { planBudget } from "@/lib/planner";
import { mondayOf, MONTH_SHORT, pad2, promoDay } from "@/lib/calendar";
import { storeHealth } from "@/lib/cart";
import { listAsText, revalidateCarts, useCart } from "@/lib/cart-client";
import { beatenByPriced, cheapestLabel } from "@/lib/cart-compare";
import { choiceKey, tweakAtHome, tweakChoice, tweakHave, tweakNeeded } from "@/lib/cart-tweaks";
import { recipesById } from "@/lib/catalog";
import { editStepHref, pantrySplit, plural, pantryDay } from "@/lib/derive";
import { useLaAnonimaReach } from "@/lib/use-la-anonima";
import type { Extra } from "@/lib/extras";
import { formatArs } from "@/lib/format";
import { cancelHandoff, leftInCart, noteSent, startHandoff } from "@/lib/handoff-followup";
import { warnInDev } from "@/lib/log";
import { scheduleOneOff } from "@/lib/notifications";
import { dayRef, reminderFor } from "@/lib/promos/copy";
import { bestDays, cheaperThanOwn, type Option, pickBest, riskOf } from "@/lib/promos/engine";
import { getPromoLocal, markRiskShown, setPromoReminder } from "@/lib/promos/local";
import { shoppingLines } from "@/lib/shopping-list";
import { shortStoreName, storeMeta } from "@/lib/store-meta";
import type { StoreId } from "@/lib/types";
import { showToast } from "@/lib/ui-store";
import { makeStyles, useColors } from "@/theme";
import { AisleHeader } from "./AisleHeader";
import { CartLine } from "./CartLine";
import { CartNotices } from "./CartNotices";
import { CartSkeleton, EmptyCart } from "./CartStates";
import { CartSummary } from "./CartSummary";
import { ExtrasRow } from "./Extras";
import { completesAisle, useBudgetCrossing } from "./feedback";
import { FollowUpSheet } from "./FollowUp";
import { buildHaveLines, buildLines, type DisplayLine, displayName, groupByAisle, handoffReady, needsTaccCheck, packDetail, sentProducts } from "./model";
import { tileImage } from "./ProductTile";
import { HandoffSheet, ProductSheet, SHOP_LABEL } from "./sheets";
import { StorePickerSheet } from "./StorePickerSheet";
import { useComparison } from "./useComparison";
import { WeekStrip } from "./WeekStrip";

/** «Cart Viewed» waits this long for the prices to settle; then it goes with what is on screen. */
const VIEW_SETTLE_MS = 8000;

/** What sits under the notices glides when one comes or goes (or the total card changes height) instead of jumping. */
const GLIDE = LinearTransition.duration(240).easing(Easing.out(Easing.cubic)).reduceMotion(ReduceMotion.System);

/** The pull's spinner never outlasts the cart's own time limit. */
const PULL_MAX_MS = 25_000;
/** How long the pull's spinner waits for the finger to let go before it may stop anyway. */
const PULL_HOLD_MAX_MS = 3_000;

/** The Compras tab: the week's list at one store, grouped by aisle, and the way to the store's cart. */
export function CartView() {
  const app = useAppState();
  // NativeTabs mounts every tab at launch (no lazy option in SDK 58): the list (≈40 animated rows,
  // sheets, comparisons) is built the first time Compras is opened, not behind Semana.
  const focused = useIsFocused();
  const [visited, setVisited] = useState(focused);
  if (focused && !visited) setVisited(true);
  if (!app || !visited) return <CartSkeleton />;
  if (!app.plan || !app.profile) return <EmptyCart />;
  return <CartScreen app={app} />;
}

const NO_EXTRAS: Extra[] = [];

/** Clear of the dock: its first button, and what the second adds. */
const SCROLL_END = 112;
const SHOP_ROOM = 48;

/** What opens the list to buy in person: how it's going, once it's started. */
export function shopLabel(picked: number, total: number) {
  if (!picked) return SHOP_LABEL;
  return picked < total ? `Seguir con la lista: ${total - picked === 1 ? "falta 1" : `faltan ${total - picked}`}` : "Ver la lista: tenés todo";
}

/** One navigation per time the screen is in front: a double tap doesn't open it twice. */
function useOncePerFocus<A extends unknown[]>(go: (...args: A) => void) {
  const gone = useRef(false);
  useFocusEffect(
    useCallback(() => {
      gone.current = false;
    }, []),
  );
  return (...args: A) => {
    if (gone.current) return;
    gone.current = true;
    go(...args);
  };
}

/** "29 oct, 18:40" */
function stamp(iso: string) {
  const d = new Date(iso);
  return `${d.getDate()} ${MONTH_SHORT[d.getMonth()]}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function CartScreen({ app }: { app: AppState }) {
  const s = useStyles();
  const c = useColors();
  const store = storeMeta(app.store);
  const short = shortStoreName(store.name);
  const cart = useCart(app);
  // The other stores, once this one's list is in. The two defaults usually come warm from
  // ComparePrefetch (root layout); the rest are compared when asked for in «Cambiar de súper».
  const cmp = useComparison(app, cart);
  const { a: cmpA, b: cmpB, cartA, cartB } = cmp;
  // La Anónima only sells online in some cities: elsewhere, or without a postal code, «Cambiar de súper» sends
  // the person to the Súper step (which asks for it) instead of pricing another city's branch.
  const laAnonimaReach = useLaAnonimaReach(app.profile?.postalCode, app.store !== "laanonima");
  const laAnonimaBlocked = laAnonimaReach === "no-postal-code" ? "Necesita tu código postal" : laAnonimaReach === "no-online" ? "No vende online en tu código postal" : null;
  // Bank and wallet promos: the best day to buy, over the carts resolved here (lib/promos/engine.ts).
  const sa = useShoppingAdvice(app, [
    { store: app.store, cart },
    { store: cmpA, cart: cartA },
    { store: cmpB, cart: cartB },
  ]);
  const promoWindow = useMemo(() => new Set(sa.win.window), [sa.win.window]);
  const [detail, setDetail] = useState<{ day: string; option: Option | null } | null>(null);
  const [riskOpen, setRiskOpen] = useState(false);
  const risk = sa.advice.status === "ok" && !sa.pending ? riskOf(sa.advice.days, promoWindow, app.store, sa.win.today, cart.total) : null;

  const [openId, setOpenId] = useState<string | null>(null);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [focusRecipe, setFocusRecipe] = useState<string | null>(null);
  const [storesOpen, setStoresOpen] = useState(false);
  const [pulled, setPulled] = useState(false);
  // The finger that pulled is still down. iOS drops an end of refreshing that comes before it lets go (a refresh
  // that answers at once, the second pull in a row): the spinner would then turn for good.
  const [holding, setHolding] = useState(false);
  // Bumped when a refresh the person pulled comes back with the prices: one soft tick (background refreshes say nothing).
  const [landed, setLanded] = useState(0);

  // Coming back to Compras asks the store again for lines it failed on a while ago. Each visit is one «Cart Viewed».
  const [visit, setVisit] = useState(0);
  useFocusEffect(
    useCallback(() => {
      setVisit((v) => v + 1);
      revalidateCarts();
    }, []),
  );

  // Something is being fetched (a re-added line's price, a new quantity...) vs. the whole list being (re)loaded.
  const busy = cart.status === "loading";
  const loading = busy && (!cart.data || cart.refreshing);
  // The pull-to-refresh spinner stays until the store answers (or fails) and the finger lets go.
  if (!busy && pulled && !holding) {
    setPulled(false);
    if (cart.status === "ok") setLanded((n) => n + 1);
  }
  useEffect(() => {
    if (landed) softHaptic();
  }, [landed]);
  // The spinner never outlasts the cart's own time limit: a line the store keeps failing on is retried in the
  // background (and said in its notice), not with the pull's spinner turning for minutes.
  useEffect(() => {
    if (!pulled) return;
    const t = setTimeout(() => setPulled(false), PULL_MAX_MS);
    return () => clearTimeout(t);
  }, [pulled]);
  useEffect(() => {
    if (!holding) return;
    const t = setTimeout(() => setHolding(false), PULL_HOLD_MAX_MS);
    return () => clearTimeout(t);
  }, [holding]);

  // Packshots land in the image cache as soon as their products are known, so rows never wait on them.
  useEffect(() => {
    const urls = cart.data?.lines.flatMap((l) => tileImage(l.product) ?? []) ?? [];
    if (urls.length) Image.prefetch(urls, "memory-disk").catch(() => {});
  }, [cart.data]);

  const lines = useMemo(() => buildLines(cart.estimate, cart.data), [cart.estimate, cart.data]);
  const haveLines = useMemo(() => buildHaveLines(pantrySplit(app.plan!, app.tweaks.pantry).covered, cart.known), [app.plan, app.tweaks.pantry, cart.known]);
  const groups = useMemo(() => groupByAisle([...lines, ...haveLines]), [lines, haveLines]);

  // «Ir al súper con la lista» (/lista): its own ticks, over the same week.
  const { fontScale } = useWindowDimensions();
  const toShop = useMemo(() => shoppingLines(app.plan!, app.tweaks), [app.plan, app.tweaks]);
  const picked = toShop.filter((l) => l.picked).length;
  // What was added by hand is on that list too: in how it's going, never in what the events count.
  const extras = app.tweaks.extras ?? NO_EXTRAS;
  const shopTotal = toShop.length + extras.length;
  const shopPicked = picked + extras.filter((e) => e.picked).length;
  const shop = useOncePerFocus((to: "/lista" | "/lista?desde=llevar" | "/lista?sumar=1") => router.push(to));

  const priced = !!cart.data && !cart.stale && cart.status === "ok";
  const canHandoff = handoffReady(cart);
  const missing = lines.filter((l) => l.resolved && l.resolved.status !== "ok");
  // "Coto no tiene" only for what the store answered without; when most lines failed, the store is down.
  const health = storeHealth(lines.flatMap((l) => (l.resolved ? [l.resolved] : [])));
  // A refresh that failed while the last real answers stay on screen. Lines the store failed on (a timeout too) are said as such, with their own retry.
  const offline = cart.status === "error" && cart.stale && health.errored === 0;
  const celiac = app.profile!.avoidAllergens.includes("gluten");
  const taccCount = celiac ? lines.filter((l) => l.resolved?.status === "ok" && needsTaccCheck(l, l.resolved.product)).length : 0;
  // "Lo más barato posible" has no cap: there is nothing to be over or under.
  const budget = app.profile!.cheapest || app.profile!.noCap ? null : planBudget(app.profile!);

  // Crossing the budget is felt once, when something the person did (a row back on the list, a quantity, another
  // product or store) takes the total over it; never on load or when prices merely arrive (feedback.ts).
  const crossing = useBudgetCrossing({ total: cart.total, budget, settled: !busy, store: app.store });
  // The rows' callbacks stay stable (memo(CartLine)): they read the latest groups and crossing from here.
  const latest = useRef({ groups, crossing });
  useEffect(() => {
    latest.current = { groups, crossing };
  });
  // Once per visit, when the prices settle (or after VIEW_SETTLE_MS with what is there).
  const viewProps = { store: app.store, lines: lines.length, not_found: health.notFound, total: cart.total, budget_weekly: budget, over_budget: overBudget(cart.total, budget), estimated: cart.estimated, picked };
  const viewLatest = useRef(viewProps);
  useEffect(() => {
    viewLatest.current = viewProps;
  });
  const viewed = useRef(0);
  useEffect(() => {
    if (!visit || viewed.current === visit) return;
    const fire = () => {
      viewed.current = visit;
      track("Cart Viewed", viewLatest.current);
      noteSeenWeek();
    };
    if (!busy) return fire();
    const t = setTimeout(fire, VIEW_SETTLE_MS);
    return () => clearTimeout(t);
  }, [visit, busy]);
  const setHave = (id: string, have: boolean) => {
    if (have) track("Item Marked At Home", { ingredient_id: id });
    setState((st) => ({ tweaks: tweakHave(st.tweaks, id, have, new Date(), st.plan ? pantryDay(st.plan) : undefined) }));
  };

  // A row's checkbox (or «Volver a sumar»): one haptic per tap. The tap that leaves its aisle all ticked is a
  // success; a row back on the list may take the total over the budget, and then the warning replaces the tick.
  const tickRow = useCallback((id: string, have: boolean) => {
    const { groups: gs, crossing: cr } = latest.current;
    if (have) {
      track("Item Marked At Home", { ingredient_id: id });
      if (completesAisle(gs, id)) notifyHaptic("success");
      else tapHaptic();
    } else cr.arm({ tap: true });
    setState((st) => ({ tweaks: tweakHave(st.tweaks, id, have, new Date(), st.plan ? pantryDay(st.plan) : undefined) }));
  }, []);
  const setAtHome = (id: string, qty: number | null) => setState((st) => ({ tweaks: tweakAtHome(st.tweaks, id, qty, new Date(), st.plan ? pantryDay(st.plan) : undefined) }));
  const setChoice = (id: string, sku: string | null) => {
    crossing.arm({ tap: true });
    if (sku) track("Product Chosen", { ingredient_id: id, store: app.store });
    setState((st) => ({ tweaks: tweakChoice(st.tweaks, app.store, id, sku) }));
  };
  const setNeeded = (id: string, needed: number | null) => {
    crossing.arm({ tap: true });
    setState((st) => ({ tweaks: tweakNeeded(st.tweaks, id, needed) }));
  };

  const listText = listAsText(
    store.name,
    // Same cleaned names as the rows ("Tomate Perita", not "Tomate Perit . Xkg").
    groups.map((g) => ({ label: g.label, items: g.lines.filter((l) => !l.have).map((l) => ({ name: displayName(l), detail: packDetail(l), price: l.price })) })),
    cart.total,
    formatArs,
    extras.map((e) => e.name),
  );

  const openHandoff = () => {
    if (!canHandoff) {
      track("Handoff Tapped", { store: app.store, outcome: "blocked_pending" });
      // Never a tap that does nothing: say what is missing, and offer the retry when nothing is on its way.
      if (busy) showToast(cart.pending.size ? `Esperá un toque: faltan ${plural(cart.pending.size, "precio", "precios")} de ${short}.` : "Esperá un toque: estamos actualizando los precios.");
      else showToast(`No pudimos traer todos los precios de ${short}.`, { label: "Probá de nuevo", onClick: cart.retryFailed });
      return;
    }
    if (health.down) {
      track("Handoff Tapped", { store: app.store, outcome: "blocked_store_down" });
      showToast(`${short} no responde en este momento. Probá de nuevo en un rato.`);
      return;
    }
    // A worse day than the best one this week: say it once a week per store, then let them go.
    const shownKey = `${app.store}:${mondayOf(sa.win.today)}`;
    if (risk && !getPromoLocal().riskShown.includes(shownKey)) {
      markRiskShown(shownKey);
      setRiskOpen(true);
      track("Handoff Tapped", { store: app.store, outcome: "risk_sheet" });
      return;
    }
    track("Handoff Tapped", { store: app.store, outcome: "proceeded" });
    handOff();
  };

  const remind = () => {
    if (!risk) return;
    const { at, reminder } = reminderFor(risk);
    setRiskOpen(false);
    scheduleOneOff({ date: at, title: reminder.title, body: reminder.body, url: reminder.url })
      .then((perm) => {
        if (perm === "granted") {
          setPromoReminder(reminder);
          showToast(`Te avisamos ${dayRef(promoDay(at), sa.win.today)} a las ${at.getHours()}:00.`);
        } else showToast("Para avisarte, activá las notificaciones de Qué Como en Ajustes.");
      })
      .catch(() => showToast("No pudimos agendar el aviso."));
  };

  const handOff = () => {
    const handoff = cart.data!.handoff;
    // With something to say first (not found, or still in the store's cart from last time) the sheet opens.
    if (handoff.kind === "link" && !missing.length && !leftInCart(app.store, sentProducts(lines)).length) {
      // Coming back, «¿Llegó todo?» (FollowUpSheet).
      startHandoff({ short, missing: [], listText, planId: app.plan?.id });
      Linking.openURL(handoff.url)
        .then(() => {
          noteSent(app.store, sentProducts(lines));
          markSentToStore({ store: app.store, method: "vtex_link", lines: lines.length, added: lines.length, failed: 0, total: cart.total });
          showToast(`Abrimos ${short} con ${lines.length} productos.`);
        })
        .catch(() => {
          cancelHandoff();
          setHandoffOpen(true);
        });
      return;
    }
    setHandoffOpen(true);
  };

  const share = () => {
    tapHaptic();
    Share.share({ title: "Lista de compras", message: listText })
      .then((r) => {
        if (r.action !== Share.sharedAction) return;
        markShopped();
        track("List Shared", { method: "share", store: app.store });
      })
      .catch(warnInDev("no pudimos compartir la lista"));
  };

  const refresh = () => {
    setPulled(true);
    setHolding(true);
    cart.retry();
  };

  const focusSet = focusRecipe ? new Set(recipesById.get(focusRecipe)?.ingredients.map((i) => i.ingredientId)) : null;
  const openLine = lines.find((l) => l.ingredientId === openId) ?? null;

  // Like for like, over the products every priced store found (no estimates): the cheapest, or what another one saves.
  // Never next to a total marked «estimado» (part of the list still at our estimate, or failed).
  const summary = priced && !cart.estimated ? cmp.summary : null;
  // With the best-day card leading at another store, its figure is the saving on screen: this link doesn't add a second one.
  // How much of the list each compared store doesn't have: a verdict that sends the list to one says so, or isn't given.
  const missingAt = (id: StoreId) => cmp.rows.find((r) => r.meta.id === id)?.notFound ?? 0;
  const verdict = sa.pending ? null : cardHeadline(sa, app.store, missingAt, lines.length);
  // One saving on screen, the bigger one, both measured from this store's total: what another store saves at shelf prices
  // (the link in the total card) against what the card's promo comes to. A store that is cheap without a promo never
  // competes in the promo engine, so the card alone could send the list somewhere dearer than a store already priced.
  const shelf = summary?.kind === "saving" ? summary : null;
  // The same holds against any store already priced in the picker: one with at least as much of the list that comes
  // to no more than the card's store with its promo (the like-for-like summary goes quiet when the stores compared share
  // too little of the list, and comparing more stores must not switch this off).
  const elsewhere = verdict?.cheaperThan ? verdict.option : null;
  const dearer = !!elsewhere && beatenByPriced(cmp.rows.map((r) => ({ id: r.meta.id, state: r.state, notFound: r.notFound })), app.store, { store: elsewhere.store, net: elsewhere.net, missing: missingAt(elsewhere.store) });
  // A promo for the next purchase doesn't compete with what another store saves on this one: both show.
  const outdone = dearer || (!!shelf && !!verdict && !verdict.later && shelf.saving >= (sa.advice.own?.total ?? 0) - verdict.option.net);
  const verdictElsewhere = !!verdict?.cheaperThan && !outdone;
  // (So the link shows when there is no card, or when it beats the card; never next to a card worth more.)
  const storeLink = shelf && (!verdict || verdict.later || outdone) ? shelf.text : null;
  // Nor «El más barato» (true of the shelf prices) right above a card that says another store comes out cheaper with the promo.
  // (While the others are still being compared, nothing: a line that comes and goes says little.)
  const compareLine = summary?.kind === "cheapest" && !verdictElsewhere ? summary.text : null;

  const sections = groups.map((g) => ({ key: g.id, title: g.label, count: g.lines.filter((l) => !l.have).length, data: g.lines }));
  // In the store picker: each compared store's best promo day this week.
  // The day the card would name (a tie goes to today, as there): a store's row never says «mañana» where its card says «hoy».
  const earliest = (o: Option | null) => (o ? bestDays(sa.advice.days, promoWindow, o, sa.win.today)[0] : null);
  const promoLine = (id: StoreId) =>
    verdictElsewhere && verdict && id === verdict.option.store
      ? storeBestLine(earliest(verdict.option), sa.issuers, sa.win.today, true)
      : sa.advice.status === "ok"
        ? storeBestLine(earliest(pickBest(sa.advice.days, promoWindow, { store: id })), sa.issuers, sa.win.today)
        : null;
  const dimmedFor = (id: string) => !!focusSet && !focusSet.has(id);

  const header = (
    <View>
      <CartSummary
        startDate={app.plan!.startDate}
        storeName={store.name}
        short={short}
        total={cart.total}
        isLive={cart.isLive && !cart.estimated}
        loading={loading}
        stale={cart.stale}
        products={lines.length}
        estimated={health.down ? 0 : health.notFound + health.errored}
        budget={budget}
        storeLink={storeLink}
        compareLine={compareLine}
        onShare={share}
        onStores={() => {
          setStoresOpen(true);
          track("Stores Compared", { stores_ok: cmp.compared, stores_loading: cmp.loading, cheapest: cmp.cheapest, savings_vs_current: cmp.summary?.kind === "saving" ? cmp.summary.saving : null });
        }}
      />
      <CartNotices short={short} failed={cart.status === "error" && !cart.data} offline={offline} health={health} taccCount={taccCount} onRetry={cart.retryFailed} onRefresh={cart.retry} />

      <Animated.View layout={GLIDE}>
        {/* With the link above already saying another store saves as much or more, the card isn't shown against it. */}
        {!outdone && <BestDayCard sa={sa} stores={[app.store, cmpA, cmpB]} missingAt={missingAt} lines={lines.length} onOpen={(day, option) => setDetail({ day, option: option ?? null })} />}

        <WeekStrip plan={app.plan!} focus={focusRecipe} onFocus={setFocusRecipe} />
      </Animated.View>
    </View>
  );

  const footer = (
    <T v="meta" tone="faint" style={s.footer}>
      {cart.data ? `Precios de ${short} del ${stamp(cart.data.fetchedAt)}. ` : ""}
      Sal, aceite y especias no están en la lista: sumalos acá si te faltan.
    </T>
  );

  const body: ReactNode[] = [<View key="header">{header}</View>];
  const stickyIndices: number[] = [];
  for (const section of sections) {
    stickyIndices.push(body.length);
    body.push(
      <AisleHeader key={`aisle-${section.key}`} title={section.title} count={section.count} total={section.data.length} />,
      // Rows keep their key (the ingredient) when ticked, so they move inside this box instead of remounting.
      <View key={`rows-${section.key}`}>
        {section.data.map((item) => (
          <CartLine
            key={item.ingredientId}
            line={item}
            loading={cart.pending.has(item.ingredientId)}
            dimmed={dimmedFor(item.ingredientId)}
            celiac={celiac}
            onHave={tickRow}
            onOpen={setOpenId}
          />
        ))}
      </View>,
    );
  }
  body.push(<ExtrasRow key="extras" extras={extras} short={short} onPress={() => shop("/lista?sumar=1")} />);
  body.push(<View key="footer">{footer}</View>);

  return (
    <Screen
      static
      dock={
        <View style={s.dock}>
          <Button label={`Llevar al carrito de ${short}`} onPress={openHandoff} accessibilityHint={canHandoff ? undefined : "Los precios todavía se están actualizando"} />
          {shopTotal > 0 && <Button variant="link" haptic fullWidth label={shopLabel(shopPicked, shopTotal)} onPress={() => shop("/lista")} />}
        </View>
      }
    >
      {/* A plain ScrollView (a week's list is a few dozen rows): rows are animated views in normal flow, so a ticked row can glide to its new spot. */}
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        // The list sits inside the screen's 20pt margins; only the meal strip bleeds to the edges (its own -20 margin).
        contentContainerStyle={{ paddingBottom: SCROLL_END + (shopTotal ? SHOP_ROOM * Math.max(1, fontScale) : 0) }}
        stickyHeaderIndices={stickyIndices}
        onScrollEndDrag={() => setHolding(false)}
        refreshControl={<RefreshControl refreshing={pulled} onRefresh={refresh} tintColor={c.inkFaint} />}
      >
        {body}
      </ScrollView>

      <ProductSheet
        line={openLine}
        store={store}
        postalCode={app.profile!.postalCode}
        chosenSku={openId ? app.tweaks.productChoice[choiceKey(app.store, openId)] : undefined}
        choiceIgnored={!!openLine && choiceIgnored(app, openLine)}
        celiac={celiac}
        qtyChanged={!!openId && app.tweaks.qtyOverride[openId] !== undefined}
        onChoose={(sku) => openId && setChoice(openId, sku)}
        onNeeded={(n) => openId && setNeeded(openId, n)}
        onAtHome={(qty) => openId && setAtHome(openId, qty)}
        onHaveAll={() => {
          if (!openId) return;
          setHave(openId, true);
          setOpenId(null);
        }}
        onClose={() => setOpenId(null)}
      />
      <StorePickerSheet
        open={storesOpen}
        onClose={() => setStoresOpen(false)}
        onPick={() => crossing.arm({ tap: true })}
        rows={cmp.rows}
        current={app.store}
        cheapest={cmp.cheapest}
        cheapestLabel={cheapestLabel(cmp.compared, cmp.rows.length, verdictElsewhere)}
        promoLine={promoLine}
        onCompare={cmp.compare}
        onRetry={cmp.retry}
        unavailable={(id) => (id === "laanonima" ? laAnonimaBlocked : null)}
        onUnavailable={() => afterSheet(() => router.push(editStepHref("super")))}
      />
      <PromoSheet plan={detail ? (sa.advice.days.find((d) => d.day === detail.day) ?? null) : null} option={detail?.option ?? null} versus={detail?.option ? (cheaperThanOwn(sa.advice, detail.option) ?? null) : null} issuers={sa.issuers} ownStore={app.store} onClose={() => setDetail(null)} />
      <RiskSheet
        risk={riskOpen ? risk : null}
        issuers={sa.issuers}
        start={sa.win.start}
        today={sa.win.today}
        onRemind={remind}
        onProceed={() => {
          setRiskOpen(false);
          afterSheet(handOff);
        }}
        onExplain={() => {
          const best = risk?.best ?? null;
          setRiskOpen(false);
          if (best) afterSheet(() => setDetail({ day: best.day, option: best }));
        }}
        onClose={() => setRiskOpen(false)}
      />
      <HandoffSheet
        postalCode={app.profile!.postalCode}
        open={handoffOpen}
        onClose={() => setHandoffOpen(false)}
        store={store}
        handoff={canHandoff ? cart.data!.handoff : null}
        added={lines.length - missing.length}
        missing={missing.map((m) => m.name)}
        lines={lines}
        listText={listText}
        total={cart.total}
        onShop={
          shopTotal
            ? () => {
                setHandoffOpen(false);
                afterSheet(() => shop("/lista?desde=llevar"));
              }
            : undefined
        }
      />
      <FollowUpSheet />
    </Screen>
  );
}

function choiceIgnored(app: AppState, l: DisplayLine) {
  const sku = app.tweaks.productChoice[choiceKey(app.store, l.ingredientId)];
  return !!sku && l.resolved?.status === "ok" && l.resolved.product?.skuId !== sku;
}

const useStyles = makeStyles((c) => ({
  footer: { marginTop: 32 },
  dock: { gap: 4 },
}));
