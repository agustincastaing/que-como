// Product and handoff sheets for Compras, built from native pieces: page
// sheets, a search field with the keyboard's Buscar key, the system Share
// sheet, haptics and the store's site in the app.

import * as Clipboard from "expo-clipboard";
import { Check, Copy, ExternalLink, ListChecks, Minus, Plus, Search, Share2, ShoppingCart, TriangleAlert } from "@/components/ui/icons";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, Share, View } from "react-native";
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { Button, IconButton, notifyHaptic, RollingNumber, Sheet, T, tapHaptic, Tappable, TextField } from "@/components/ui";
import { track } from "@/lib/analytics";
import { markSentToStore } from "@/lib/analytics/props";
import { getState, markShopped } from "@/lib/app-state";
import type { CartResponse, CartWait } from "@/lib/cart-client";
import { ingredientsById } from "@/lib/catalog";
import { formatArs, formatQty } from "@/lib/format";
import { coversNeed, pantryStep } from "@/lib/pantry";
import { shortStoreName, type StoreMeta } from "@/lib/store-meta";
import { rememberChosenProduct, searchStore, siteFor } from "@/lib/stores";
import type { StoreProduct } from "@/lib/stores/types";
import { StoreWait, storeUrl } from "@/lib/stores/util";
import { showToast } from "@/lib/ui-store";
import { EASE_OUT_EXPO, makeStyles, radius, useColors } from "@/theme";
import { openInApp, openInSystem } from "@/lib/open-link";
import { askAfterCoto, browserClosed, cancelHandoff, laterFollowUp, leftInCart, missingNames, noteSent, startHandoff } from "@/lib/handoff-followup";
import { StoreCartModal, type StoreCartResult } from "./store-cart";
import { productIngredients, useFollowUp } from "./FollowUp";
import { cleanBrand, cleanName, type DisplayLine, discountNote, needsTaccCheck, packLabel, searchWaitText, sentProducts, usedByPhrase } from "./model";
import { saysGluten } from "@/lib/stores/match";
import { ProductTile } from "./ProductTile";
import { useLaAnonimaReach } from "@/lib/use-la-anonima";

// ---------------------------------------------------------------------------
// Cambiar producto

/** Manual search, straight against the store (the search is validated here). */
async function searchProducts(store: StoreMeta, q: string, postalCode?: string): Promise<StoreProduct[]> {
  const query = q.trim().slice(0, 80);
  if (!query) return [];
  const cp = postalCode && /^\d{4}$/.test(postalCode) ? postalCode : undefined;
  const products = await searchStore(store.id, query, { postalCode: cp, limit: 12, side: true });
  return products.filter((p) => p.available && p.price > 0);
}

/** Why a manual search has no answer: the store failed, or we are waiting to ask it (CartWait). */
type SearchFailure = "error" | CartWait;
const failureOf = (err: unknown): SearchFailure => (err instanceof StoreWait ? (err.blocked ? "blocked" : "turn") : "error");

export interface ProductSheetProps {
  line: DisplayLine | null;
  store: StoreMeta;
  postalCode?: string;
  chosenSku?: string;
  /** The product the person picked wasn't usable; we kept the closest one. */
  choiceIgnored?: boolean;
  /** Celiac household: say when we can't confirm the product is Sin TACC. */
  celiac?: boolean;
  /** A manual quantity is set for this line. */
  qtyChanged?: boolean;
  onChoose: (skuId: string | null) => void;
  /** Ask for this much of the ingredient (null = back to what the plan needs). */
  onNeeded: (needed: number | null) => void;
  /** How much is at home (Despensa), in the ingredient's unit (null = none). */
  onAtHome: (qty: number | null) => void;
  /** "Tengo todo": the pantry covers the line (it leaves the list). */
  onHaveAll: () => void;
  onClose: () => void;
}

/** The one place for everything secondary: price, quantity, other products, link to the store. */
export function ProductSheet(props: ProductSheetProps) {
  const { line, onClose } = props;
  return (
    <Sheet open={!!line} onClose={onClose} title={line?.name ?? "Producto"}>
      {line && <ProductBody key={line.ingredientId} {...props} line={line} />}
    </Sheet>
  );
}

function ProductBody({ line, store, postalCode, chosenSku, choiceIgnored, celiac, qtyChanged, onChoose, onNeeded, onAtHome, onHaveAll, onClose }: ProductSheetProps & { line: DisplayLine }) {
  const s = useStyles();
  const c = useColors();
  const ing = ingredientsById.get(line.ingredientId);
  const initialQuery = ing?.searchTerms[0] ?? line.name;
  const r = line.resolved;
  const current = r?.status === "ok" ? r.product : undefined;
  // Checked again here: a product saved by an older build kept whatever link the store sent.
  const productLink = current ? storeUrl(current.url, store.host) : null;
  // Missing lines open straight into a search with the ingredient's own terms.
  const autoSearch = r?.status !== "ok";
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<StoreProduct[] | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | SearchFailure>(autoSearch ? "loading" : "idle");
  // Quantity taps show at once; the cart catches up when the store answers.
  const [pending, setPending] = useState<{ base: typeof r; qty: number } | null>(null);
  // Only the latest search may write results (typing fast fires several).
  const searchSeq = useRef(0);
  const short = shortStoreName(store.name);

  const search = (q: string) => {
    if (!q.trim()) return;
    const seq = ++searchSeq.current;
    setStatus("loading");
    searchProducts(store, q, postalCode).then(
      (res) => {
        if (seq !== searchSeq.current) return;
        setResults(res);
        setStatus("idle");
      },
      (err: unknown) => seq === searchSeq.current && setStatus(failureOf(err)),
    );
  };

  useEffect(() => {
    if (!autoSearch) return;
    let alive = true;
    searchProducts(store, initialQuery, postalCode).then(
      (res) => {
        if (!alive) return;
        setResults(res);
        setStatus("idle");
      },
      (err: unknown) => alive && setStatus(failureOf(err)),
    );
    return () => {
      alive = false;
    };
  }, [autoSearch, store, initialQuery, postalCode]);

  const qty = pending && pending.base === r ? pending.qty : (r?.qty ?? 1);
  const canStep = !!current && !!r?.qty && !!r.covers;
  const step = (delta: number) => {
    if (!r?.qty || !r.covers) return;
    const next = Math.max(1, qty + delta);
    if (next === qty) return;
    // The tick is the parent's (onNeeded): a step that takes the total over the budget warns instead.
    setPending({ base: r, qty: next });
    onNeeded((r.covers / r.qty) * next);
  };
  const price = current && pending && pending.base === r ? current.price * qty : line.price;
  const discount = current ? discountNote(current, qty, formatArs) : "";
  const tacc = celiac && needsTaccCheck(line, current);
  const qtyText = current?.weighable || !current?.content ? packLabel(line) : String(qty);

  const options: { product: StoreProduct; label: string }[] = [
    ...(current ? [{ product: current, label: r?.qty && r.qty > 1 ? `${r.qty} × ${formatArs(current.price)}` : formatArs(current.price) }] : []),
    ...(r?.alternatives ?? []).map((a) => ({ product: a.product, label: formatArs(a.cost) })),
  ];

  const choose = (p: StoreProduct, isCurrent: boolean) => {
    // The tick is the parent's (onChoose), for the same reason.
    if (isCurrent && !chosenSku) onChoose(null);
    else {
      // Kept on the device so the pick survives an app restart (productBySku falls back to it).
      rememberChosenProduct(p);
      onChoose(p.skuId);
    }
    onClose();
  };

  const row = (p: StoreProduct, label: string, isCurrent: boolean, first: boolean) => {
    // The manual search isn't filtered like our own pick: a name that says "trigo" is said plainly to a celiac household.
    const gluten = celiac && saysGluten(p.name);
    const meta = [brandIfNew(p), p.unitPrice ? `${formatArs(p.unitPrice)}/${p.unit === "un" ? "u" : p.unit}` : null].filter(Boolean).join(" · ");
    return (
      <Tappable
        key={p.skuId}
        accessibilityRole="button"
        accessibilityState={{ selected: isCurrent }}
        accessibilityLabel={`${cleanName(p.name)}${gluten ? ", tiene gluten" : ""}${meta ? `, ${meta}` : ""}, ${label}${isCurrent ? ", el de tu lista" : ""}`}
        onPress={() => choose(p, isCurrent)}
        style={[s.row, !first && s.rowDivider]}
      >
        <ProductTile product={p} category={line.category} />
        <View style={s.fillShrink}>
          <T v="bodySm" weight="semibold" numberOfLines={2} style={s.lineHeight19}>
            {cleanName(p.name)}
          </T>
          {!!meta && (
            <T v="meta" tone="faint" numberOfLines={1} style={s.marginTop2}>
              {meta}
            </T>
          )}
          {gluten && (
            <T v="meta" tone="tomate" weight="semibold" style={s.marginTop2}>
              Tiene gluten
            </T>
          )}
        </View>
        <View style={s.rowEnd}>
          <T v="bodySm" weight="semibold" tabular>
            {label}
          </T>
          {isCurrent && <Check size={18} color={c.ink} />}
        </View>
      </Tappable>
    );
  };

  return (
    <View>
      {current ? (
        <View style={s.current}>
          <ProductTile product={current} category={line.category} size={80} />
          <View style={s.fillShrink}>
            <T weight="semibold" style={s.lineHeight21}>
              {cleanName(current.name)}
            </T>
            <T v="bodySm" tone="muted" style={s.marginTop4}>
              {[brandIfNew(current), packLabel(line), usedByPhrase(line.usedBy)].filter(Boolean).join(" · ")}
            </T>
          </View>
        </View>
      ) : (
        <T tone="muted" style={s.marginTop8}>
          {r?.status === "pending" ? `Todavía no tenemos el precio de ${short}: llega solo, en un rato.` : `${r?.status === "error" ? `${short} no respondió por este producto.` : `No lo encontramos en ${short}.`} Buscá uno parecido abajo.`}
        </T>
      )}

      {/* Follows the quantity stepper: the digits roll to the new price. */}
      <RollingNumber v="titleLg" text={formatArs(price)} style={s.price} containerStyle={s.marginTop20} accessibilityLabel={`${current ? "Precio" : "Precio estimado"}: ${formatArs(price)}`} />
      {!!discount && (
        <T v="bodySm" tone="muted" style={s.marginTop6}>
          {discount}
        </T>
      )}
      {!current && (
        <T v="bodySm" tone="muted" style={s.marginTop6}>
          Precio estimado
        </T>
      )}

      {/* Beside the product it is about, before anything to adjust. */}
      {tacc && <Warn>{current && saysGluten(current.name) ? "El nombre de este producto dice que tiene gluten. Elegí otro." : "No pudimos confirmar que sea sin TACC: fijate el logo en el envase."}</Warn>}

      {canStep && (
        <View style={s.qtyRow}>
          <T weight="semibold" style={s.fill}>
            Cantidad
          </T>
          <View style={s.qtyControls} accessibilityRole="adjustable" accessibilityLabel="Cantidad" accessibilityValue={{ text: qtyText }} accessibilityActions={[{ name: "increment" }, { name: "decrement" }]} onAccessibilityAction={(e) => step(e.nativeEvent.actionName === "increment" ? 1 : -1)}>
            <IconButton label="Menos" disabled={qty <= 1} accessibilityState={{ disabled: qty <= 1 }} onPress={() => step(-1)} style={qty <= 1 && { opacity: 0.4 }}>
              <Minus size={18} color={c.ink} />
            </IconButton>
            {/^\d+$/.test(qtyText) ? (
              <RollingNumber weight="semibold" text={qtyText} containerStyle={s.qtyFigure} />
            ) : (
              <T weight="semibold" tabular center style={s.minWidth64}>
                {qtyText}
              </T>
            )}
            <IconButton label="Más" onPress={() => step(1)}>
              <Plus size={18} color={c.ink} />
            </IconButton>
          </View>
        </View>
      )}
      {canStep && qtyChanged && (
        <Button
          variant="link"
          label="Volver a lo necesario"
          onPress={() => {
            setPending(null);
            onNeeded(null);
          }}
        />
      )}

      <AtHomeRow line={line} joined={canStep && !qtyChanged} onAtHome={onAtHome} onHaveAll={onHaveAll} />

      {choiceIgnored && <Warn>No pudimos usar el que elegiste. Te dejamos el más parecido.</Warn>}

      {options.length > 0 && (
        <View style={s.marginTop24}>
          <T weight="bold" accessibilityRole="header">
            Cambiar por otro producto
          </T>
          <View style={s.marginTop4}>{options.map((o, i) => row(o.product, o.label, i === 0 && !!current, i === 0))}</View>
        </View>
      )}

      <View style={s.marginTop20} accessibilityRole="search">
        <T weight="bold" nativeID="buscar-prod" style={s.marginBottom6}>
          {options.length ? `Buscar en ${short}` : `Buscar otro en ${short}`}
        </T>
        <View style={s.searchRow}>
          <TextField
            variant="pill"
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={() => search(query)}
            enterKeyHint="search"
            maxLength={80}
            accessibilityLabel={options.length ? `Buscar en ${short}` : `Buscar otro en ${short}`}
            accessibilityLabelledBy="buscar-prod"
            placeholder="Ej.: leche entera"
          />
          <IconButton label="Buscar" size={48} onPress={() => search(query)} disabled={status === "loading"} accessibilityState={{ busy: status === "loading" }}>
            {status === "loading" ? <ActivityIndicator color={c.inkMuted} /> : <Search size={20} color={c.ink} />}
          </IconButton>
        </View>
      </View>
      {(status === "turn" || status === "blocked") && (
        <T v="bodySm" tone="muted" style={s.marginTop12} accessibilityLiveRegion="polite">
          {searchWaitText(short, status)}
        </T>
      )}
      {status === "error" && (
        <View style={s.errorRow} accessibilityLiveRegion="polite">
          <TriangleAlert size={16} color={c.tomateInk} />
          <T v="bodySm" tone="tomate" style={s.fill}>
            No pudimos buscar en {short}. Probá de nuevo.
          </T>
        </View>
      )}
      {results && (
        <View style={s.marginTop8}>
          {results.length ? (
            results.slice(0, 10).map((p, i) => row(p, formatArs(p.price), p.skuId === current?.skuId, i === 0))
          ) : (
            <T v="bodySm" tone="muted" style={s.paddingVertical16} accessibilityLiveRegion="polite">
              No encontramos nada con eso. Probá con otra palabra.
            </T>
          )}
        </View>
      )}
      {chosenSku && (
        <Button
          variant="quiet"
          label="Volver al que elegimos nosotros"
          onPress={() => {
            onChoose(null);
            onClose();
          }}
        />
      )}

      {productLink && (
        <Button
          variant="secondary"
          fullWidth
          label={`Ver en ${short}`}
          iconRight={<ExternalLink size={18} color={c.ink} />}
          accessibilityHint={`Abre el producto en ${short}`}
          style={s.marginTop20}
          onPress={() => openInApp(productLink, { tint: c.accent, system: true, onFail: () => showToast(`No pudimos abrir ${short}.`) })}
        />
      )}
    </View>
  );
}

/**
 * "Ya tenés en casa": how much of the line is at home (Despensa). Up to just
 * under the week's need, so the line stays in the list; "Tengo todo" covers it.
 */
function AtHomeRow({ line, joined, onAtHome, onHaveAll }: { line: DisplayLine; /** Right under «Cantidad»: the two read as one block, with one line between them. */ joined?: boolean; onAtHome: (qty: number | null) => void; onHaveAll: () => void }) {
  const s = useStyles();
  const c = useColors();
  const ing = ingredientsById.get(line.ingredientId);
  if (!ing) return null;
  const unit = ing.pack.unit;
  const have = line.estimate.fromPantry ?? 0;
  const need = line.estimate.needed + have;
  const step = pantryStep(line.ingredientId);
  const canAdd = !coversNeed(line.ingredientId, need, have + step);
  const value = have > 0 ? formatQty(have, unit) : "Nada";
  const bump = (delta: number) => {
    const next = Math.max(0, Math.round((have + delta * step) * 10) / 10);
    if (next === have || (delta > 0 && !canAdd)) return;
    tapHaptic();
    onAtHome(next > 0 ? next : null);
  };
  return (
    <>
      <View style={[s.qtyRow, joined && s.qtyRowJoined]}>
        <View style={s.fill}>
          <T weight="semibold">Ya tenés en casa</T>
          <T v="meta" tone="muted" style={s.marginTop2}>
            Tu semana usa {formatQty(need, unit)}
          </T>
        </View>
        <View
          style={s.qtyControls}
          accessibilityRole="adjustable"
          accessibilityLabel="Ya tenés en casa"
          accessibilityValue={{ text: value }}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={(e) => bump(e.nativeEvent.actionName === "increment" ? 1 : -1)}
        >
          <IconButton label="Menos" disabled={have <= 0} accessibilityState={{ disabled: have <= 0 }} onPress={() => bump(-1)} style={have <= 0 && { opacity: 0.4 }}>
            <Minus size={18} color={c.ink} />
          </IconButton>
          <T weight="semibold" tabular center style={s.minWidth64}>
            {value}
          </T>
          <IconButton label="Más" disabled={!canAdd} accessibilityState={{ disabled: !canAdd }} onPress={() => bump(1)} style={!canAdd && { opacity: 0.4 }}>
            <Plus size={18} color={c.ink} />
          </IconButton>
        </View>
      </View>
      <Button variant="link" label="Tengo todo" onPress={onHaveAll} hitSlop={8} style={s.flush} />
    </>
  );
}

/** The product's brand, unless its name already says it. */
function brandIfNew(p: StoreProduct) {
  const brand = cleanBrand(p.brand);
  return brand && !cleanName(p.name).toLowerCase().includes(brand.toLowerCase()) ? brand : null;
}

// ---------------------------------------------------------------------------
// Handoff

export const SHOP_LABEL = "Ir al súper con la lista";

export interface HandoffProps {
  open: boolean;
  onClose: () => void;
  store: StoreMeta;
  handoff: CartResponse["handoff"] | null;
  /** Products that go into the store's cart. */
  added: number;
  /** Names we couldn't find at this store. */
  missing: string[];
  /** The cart's lines: which ingredients those (and what Coto couldn't add) are. */
  lines: readonly DisplayLine[];
  /** Plain-text list for copy/share. */
  listText: string;
  /** The cart's total at this store (analytics). */
  total?: number | null;
  /** The person's postal code: La Anónima's site is set to its branch. */
  postalCode?: string;
  /** «Ir al súper con la lista»: the way out for who won't buy online (or has no account at the store). */
  onShop?: () => void;
}

/** Taking the list to the store: deep link (VTEX) or its site in-app (Coto, Jumbo, Disco, Vea), plus copy/share. */
export function HandoffSheet(props: HandoffProps) {
  const { open, onClose, store, postalCode, onShop } = props;
  // What was taken to the store's site, until the sheet closes: the cart behind keeps changing (prices that arrive, a
  // refresh), and neither the visit nor «¿Llegó todo?» may follow it.
  const [taken, setTaken] = useState<HandoffProps | null>(null);
  const { handoff, added, missing, lines, listText, total = null } = taken ?? props;
  const s = useStyles();
  const c = useColors();
  const short = shortStoreName(store.name);
  // Asked as state, so the site follows a postal code changed in Vos and opens on its branch once that is known.
  const laAnonimaSells = useLaAnonimaReach(postalCode, store.id === "laanonima") === "sells";
  const site = siteFor(store.id, { postalCode, laAnonimaSells });
  // A link can't take anything out of the store's cart.
  const stale = handoff?.kind === "link" ? leftInCart(store.id, sentProducts(lines)) : [];
  const [copied, setCopied] = useState(false);
  const [cotoOpen, setCotoOpen] = useState(false);
  // Carts saved by an older build may lack the item list.
  const cotoItems = handoff?.kind === "list" && Array.isArray(handoff.items) ? handoff.items : [];

  // Not found at this store: they never reach the cart (nor, as leftovers, the pantry).
  const missingIds = lines.filter((l) => l.resolved && l.resolved.status !== "ok").map((l) => l.ingredientId);

  // Coto's WebView closed after loading something: this sheet asks «¿Llegó todo?» (FollowUp.tsx),
  // or, if the load stopped partway, shows what's left and loads it from there.
  const [cotoAsk, setCotoAsk] = useState<{ id: number; result: StoreCartResult; planId?: string } | null>(null);
  const cotoResult = cotoAsk?.result;
  const cotoHandoff = {
    short,
    missing: missingNames(missing, cotoResult?.failed ?? [], cotoResult?.pending ?? []),
    missingIds: [...new Set([...missingIds, ...productIngredients(lines, [...(cotoResult?.failed ?? []), ...(cotoResult?.pending ?? [])])])],
    left: cotoResult?.pending ?? [],
    listText,
    planId: cotoAsk?.planId,
  };
  const followUp = useFollowUp({
    id: cotoAsk?.id ?? 0,
    handoff: cotoHandoff,
    onDone: onClose,
    // Asked again the next time the person comes back to the app (Compras).
    onLater: () => {
      if (cotoAsk) laterFollowUp({ ...cotoHandoff, at: cotoAsk.id });
      onClose();
    },
    onResume: cotoResult?.remaining.length ? () => setCotoOpen(true) : undefined,
    active: !!cotoAsk && !cotoOpen,
  });
  const closeCoto = (result: StoreCartResult) => {
    setCotoOpen(false);
    // Another visit to load what was left: together with the first.
    const prev = cotoAsk?.result;
    const all: StoreCartResult = prev ? { ...result, added: prev.added + result.added, failed: missingNames(prev.failed, result.failed) } : result;
    // Nothing went in: the sheet goes back to the cart as it is now.
    if (!askAfterCoto(all)) setTaken(null);
    else setCotoAsk({ id: Date.now(), result: all, planId: cotoAsk?.planId ?? getState().plan?.id });
  };
  // A second visit loads only what the first never tried (Coto would add the rest twice).
  const cotoLoad = cotoResult?.remaining.length ? cotoResult.remaining : cotoItems;

  // Each opening starts clean ("Copiada", the Coto browser and its question belong to one visit).
  if (!open && (copied || cotoOpen || cotoAsk || taken)) {
    setCopied(false);
    setCotoOpen(false);
    setCotoAsk(null);
    setTaken(null);
  }

  const copy = async () => {
    try {
      await Clipboard.setStringAsync(listText);
      markShopped();
      track("List Shared", { method: "copy", store: store.id });
      setCopied(true);
      notifyHaptic("success");
      // The button itself turns to «Copiada»; said aloud for who can't see it.
      AccessibilityInfo.announceForAccessibility("Copiamos la lista.");
    } catch {
      showToast("No pudimos copiar. Probá con Compartir.");
    }
  };
  const share = async () => {
    try {
      const r = await Share.share({ message: listText, title: "Lista de compras" });
      if (r.action === Share.sharedAction) {
        markShopped();
        track("List Shared", { method: "share", store: store.id });
      }
    } catch {}
  };

  const openStoreCart = async (url: string) => {
    tapHaptic();
    // The system takes the link: the store's app if it claims it, else Safari,
    // where the person's session (and later the cart) lives. An in-app browser
    // would keep the cart in a cookie jar that dies when it closes.
    // Coming back, Compras asks «¿Llegó todo?» (FollowUp.tsx).
    const planId = getState().plan?.id;
    startHandoff({ short, missing, missingIds, listText, planId });
    const opened = await openInSystem(url, { onFail: () => showToast(`No pudimos abrir ${short}.`) });
    if (opened) noteSent(store.id, sentProducts(lines));
    if (opened) markSentToStore({ store: store.id, method: opened === "inApp" ? "vtex_in_app" : "vtex_link", lines: lines.length, added, failed: missing.length, total }, { planId, notBought: missingIds });
    else cancelHandoff();
    onClose();
    // The in-app browser (the system couldn't take the link) is already closed: the app never left, so ask now.
    if (opened === "inApp") browserClosed();
  };

  // Not at this store, or only not asked for yet (La Anónima gives its prices little by little).
  const waiting = lines.some((l) => l.resolved?.status === "pending");
  const missingNote = missing.length > 0 && (
    <Warn>
      {missing.length === 1 ? "No va 1 producto" : `No van ${missing.length} productos`}: {missing.join(", ")}.{waiting ? " Hay precios que todavía no llegaron: si esperás un rato, van más." : ""}
    </Warn>
  );

  const footer =
    handoff?.kind === "link" ? (
      <Button label="Abrir el carrito" accessibilityLabel={`Abrir el carrito de ${short}`} iconRight={<ExternalLink size={18} color={c.onCobalt} />} onPress={() => openStoreCart(handoff.url)} />
    ) : handoff?.kind === "list" ? (
      <Button
        label={`Abrir ${short} y cargar el carrito`}
        icon={<ShoppingCart size={18} color={cotoItems.length ? c.onCobalt : c.inkFaint} />}
        disabled={!cotoItems.length}
        onPress={() => {
          setTaken(taken ?? props);
          setCotoOpen(true);
        }}
      />
    ) : undefined;

  return (
    <Sheet fit noDrag={cotoOpen && handoff?.kind === "list" && !!site} open={open} onClose={cotoAsk ? followUp.dismiss : onClose} title={cotoAsk ? followUp.title : `Llevá tu lista a ${short}`} footer={cotoAsk ? followUp.footer : footer}>
      {/* Inside the sheet so iOS presents it over the sheet, not behind it. */}
      {handoff?.kind === "list" && site && <StoreCartModal site={site} open={cotoOpen} onClose={closeCoto} items={cotoLoad} />}
      {cotoAsk ? (
        <View style={s.marginTop4}>{followUp.body}</View>
      ) : handoff?.kind === "link" ? (
        <>
          <T tone="muted" style={s.marginTop4}>
            {added === 1 ? "Va 1 producto" : `Van ${added} productos`}. Allá elegís envío o retiro y pagás.
          </T>
          {missingNote}
          {stale.length > 0 && (
            <Warn>
              En el carrito de {short} puede seguir lo de la vez anterior: {stale.join(", ")}. Corregilo ahí: desde acá no lo podemos sacar.
            </Warn>
          )}
        </>
      ) : handoff?.kind === "list" ? (
        <>
          {missingNote}
          <View style={s.steps}>
            {site?.needsLogin && <StepRow n={1} title={`Iniciá sesión en ${short}`} detail={`Tu contraseña queda en ${short}: no la vemos.`} />}
            <StepRow n={site?.needsLogin ? 2 : 1} title={`Tocá «Cargar ${cotoItems.length || added} ${(cotoItems.length || added) === 1 ? "producto" : "productos"}»`} />
            {!site?.needsLogin && <StepRow n={2} title="Pagá ahí mismo" detail={`${short} te pide tu cuenta recién ahí: no vemos tu contraseña.`} />}
          </View>
        </>
      ) : (
        <T tone="muted" style={s.marginTop4}>
          Estamos buscando los precios en {short}. En un momento vas a poder cargar el carrito.
        </T>
      )}

      {!cotoAsk && (
        <View style={s.listBox}>
          <View style={s.listButtons}>
            <Button
              variant="secondary"
              label={copied ? "Copiada" : "Copiar lista"}
              icon={copied ? <CopiedCheck /> : <Copy size={18} color={c.ink} />}
              onPress={copy}
              style={s.fill}
            />
            <Button variant="secondary" haptic label="Compartir" icon={<Share2 size={18} color={c.ink} />} onPress={share} style={s.fill} />
          </View>
          {onShop && <Button variant="secondary" haptic fullWidth label={SHOP_LABEL} icon={<ListChecks size={18} color={c.ink} />} onPress={onShop} style={s.marginTop8} />}
        </View>
      )}
    </Sheet>
  );
}

/** «Copiada»: the check sets in (scale 0.6 → 1 and a fade, 180 ms). It only mounts when the copy just worked. */
function CopiedCheck() {
  const c = useColors();
  const t = useSharedValue(0);
  useEffect(() => {
    t.set(withTiming(1, { duration: 180, easing: EASE_OUT_EXPO, reduceMotion: ReduceMotion.System }));
  }, [t]);
  const pop = useAnimatedStyle(() => ({ opacity: t.get(), transform: [{ scale: 0.6 + 0.4 * t.get() }] }));
  return (
    <Animated.View style={pop}>
      <Check size={18} color={c.ink} />
    </Animated.View>
  );
}

function StepRow({ n, title, detail }: { n: number; title: string; detail?: string }) {
  const s = useStyles();
  return (
    <View style={s.step} accessible accessibilityLabel={`Paso ${n}: ${title}${detail ? `. ${detail}` : ""}`}>
      <View style={s.stepDot}>
        <T v="label" weight="bold" tone="onCobalt" tabular>
          {n}
        </T>
      </View>
      <View style={s.flex1PaddingTop3}>
        <T weight="semibold">{title}</T>
        {detail && (
          <T v="bodySm" tone="muted" style={s.marginTop2}>
            {detail}
          </T>
        )}
      </View>
    </View>
  );
}

function Warn({ children }: { children: ReactNode }) {
  const s = useStyles();
  const c = useColors();
  return (
    <View style={s.warn}>
      <TriangleAlert size={18} color={c.yemaInk} style={s.marginTop2} />
      <T v="bodySm" tone="yema" style={s.fill}>
        {children}
      </T>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  current: { flexDirection: "row", alignItems: "center", gap: 16, marginTop: 8 },
  price: { fontSize: 28, lineHeight: 30, letterSpacing: -0.84 },
  // As wide as «Ya tenés en casa»'s value under it: the two steppers share their columns.
  qtyFigure: { minWidth: 64, justifyContent: "center" },
  qtyRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 20,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: c.line,
  },
  // On the column's edge, under «Ya tenés en casa»; the touch area keeps its size (hitSlop).
  flush: { paddingHorizontal: 0 },
  qtyRowJoined: { marginTop: 0, borderTopWidth: 0 },
  qtyControls: { flexDirection: "row", alignItems: "center", gap: 4 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64, paddingVertical: 8 },
  rowDivider: { borderTopWidth: 1, borderTopColor: c.line },
  rowEnd: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 0 },
  searchRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  errorRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 12 },
  warn: { flexDirection: "row", gap: 8, marginTop: 16, borderRadius: radius.sm, backgroundColor: c.yemaTint, paddingHorizontal: 12, paddingVertical: 10 },
  steps: { gap: 20, marginTop: 20 },
  step: { flexDirection: "row", gap: 12 },
  stepDot: { width: 28, height: 28, borderRadius: 14, backgroundColor: c.cobalt, alignItems: "center", justifyContent: "center" },
  listBox: { marginTop: 24, paddingTop: 16, borderTopWidth: 1, borderTopColor: c.line },
  listButtons: { flexDirection: "row", gap: 8 },
  fillShrink: { flex: 1, minWidth: 0 },
  lineHeight19: { lineHeight: 19 },
  marginTop2: { marginTop: 2 },
  lineHeight21: { lineHeight: 21 },
  marginTop4: { marginTop: 4 },
  marginTop8: { marginTop: 8 },
  marginTop6: { marginTop: 6 },
  marginTop12: { marginTop: 12 },
  fill: { flex: 1 },
  marginTop24: { marginTop: 24 },
  marginTop20: { marginTop: 20 },
  marginBottom6: { marginBottom: 6 },
  paddingVertical16: { paddingVertical: 16 },
  minWidth64: { minWidth: 64 },
  flex1PaddingTop3: { flex: 1, paddingTop: 3 },
}));
