// Recetas: every dish of the catalog in two columns, photo first, with a search that stays in reach. The ones the
// planner can't propose to this household go last, with the photo turned down and the reason in words.

import { Link, useIsFocused, useScrollToTop } from "expo-router";
import { useDeferredValue, useEffect, useEffectEvent, useImperativeHandle, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, FlatList, Platform, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { DishPhoto, Doodle, Screen, T, Tappable, TextField } from "@/components/ui";
import { Info, Search } from "@/components/ui/icons";
import { track } from "@/lib/analytics";
import { useAppState } from "@/lib/app-state";
import { recipes } from "@/lib/catalog";
import { plural } from "@/lib/derive";
import { formatMinutes } from "@/lib/format";
import { MAX_TEXT_SCALE } from "@/components/ui/Text";
import { makeStyles, radius, useColors } from "@/theme";
import { type Card, libraryCards, searchCards } from "./library";

/** From this text size on, one column: half the screen would cut «Hamburguesas» (as OptionTile). */
const ONE_COLUMN = 1.35;
/** The search has settled: what it found is counted and read aloud. */
const SETTLED_MS = 1000;

type Row = { key: string; kind: "search" } | { key: string; kind: "cards"; cards: Card[] } | { key: string; kind: "outTitle"; count: number } | { key: string; kind: "empty" };

/** The list's rows. Two cards a row by hand: FlatList's numColumns has no room for a full-width title in the middle. */
function toRows(fits: Card[], out: Card[], columns: number): Row[] {
  const inRows = (cards: Card[]): Row[] =>
    Array.from({ length: Math.ceil(cards.length / columns) }, (_, i) => cards.slice(i * columns, (i + 1) * columns)).map((row) => ({ key: row.map((c) => c.recipe.id).join(), kind: "cards", cards: row }));
  return [
    { key: "search", kind: "search" },
    ...inRows(fits),
    ...(out.length ? [{ key: "out", kind: "outTitle", count: out.length } as const, ...inRows(out)] : []),
    ...(fits.length + out.length ? [] : [{ key: "empty", kind: "empty" } as const]),
  ];
}

/** What a search found, read aloud: the dishes that aren't for this household are said there and then, not only on their card. */
export function foundAloud(found: number, out: number) {
  if (!found) return "Ningún plato";
  const dishes = plural(found, "plato", "platos");
  if (!out) return dishes;
  if (out === found) return `${dishes}. ${found === 1 ? "No te lo proponemos" : "No te los proponemos"}`;
  return `${dishes}. ${out === 1 ? "1 no te lo proponemos" : `${out} no te los proponemos`}`;
}

export function LibraryScreen() {
  const s = useStyles();
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { height, fontScale } = useWindowDimensions();
  const columns = fontScale >= ONE_COLUMN ? 1 : 2;
  const profile = useAppState()?.profile;
  const focused = useIsFocused();
  const [seen, setSeen] = useState(focused);
  if (focused && !seen) setSeen(true);
  useEffect(() => {
    if (focused) track("Recipe Library Viewed", {});
  }, [focused]);

  const [query, setQuery] = useState("");
  // The box answers every key at once; the grid follows as soon as it can.
  const asked = useDeferredValue(query.trim());
  const all = useMemo(() => libraryCards(recipes, profile), [profile]);
  const { rows, found, foundOut } = useMemo(() => {
    const fits = searchCards(all.fits, asked);
    const out = searchCards(all.out, asked);
    return { rows: toRows(fits, out, columns), found: fits.length + out.length, foundOut: out.length };
  }, [all, asked, columns]);

  const settled = useEffectEvent(() => {
    // Never what was typed: only how many dishes it found (docs/ANALITICA.md › Privacidad).
    track("Recipe Library Searched", { results: found });
    AccessibilityInfo.announceForAccessibility(foundAloud(found, foundOut));
  });
  // Only a new search: adding a dish back from its recipe changes `foundOut` with this screen still underneath.
  useEffect(() => {
    if (!asked) return;
    const t = setTimeout(() => settled(), SETTLED_MS);
    return () => clearTimeout(t);
  }, [asked]);

  // Searching takes the title away and leaves the box at the top, with the results from the first one.
  const list = useRef<FlatList<Row>>(null);
  const [titleH, setTitleH] = useState(0);
  const pinnedAt = Math.max(0, titleH - insets.top);
  // Tapping the open tab goes back up. The native tab bar does it by itself only when it finds the list, and here it doesn't.
  const toTop = useRef<{ scrollToTop: () => void }>(null);
  useImperativeHandle(toTop, () => ({ scrollToTop: () => list.current?.scrollToOffset({ offset: Platform.OS === "ios" ? -insets.top : 0, animated: true }) }), [insets.top]);
  useScrollToTop(toTop);
  const pinSearch = (animated: boolean) => list.current?.scrollToOffset({ offset: pinnedAt, animated });

  return (
    <Screen static noTopInset>
      <FlatList
        ref={list}
        data={rows}
        keyExtractor={(r) => r.key}
        // The title is 0; the search sticks under the status bar.
        stickyHeaderIndices={STICKY}
        ListHeaderComponent={
          <View
            onLayout={(e) => setTitleH(e.nativeEvent.layout.height)}
            // At least a status bar tall (a Dynamic Island is taller than the title): the search row, pulled up by it, can't start above 0.
            style={{ minHeight: insets.top, paddingTop: Platform.OS === "ios" ? 8 : insets.top + 8, paddingBottom: 12 }}
          >
            <T v="headline" accessibilityRole="header">
              Recetas
            </T>
          </View>
        }
        // The search row starts a status bar higher, over the title's space: stuck to the top of the screen, its box ends up right below the clock.
        ListHeaderComponentStyle={{ marginBottom: -insets.top }}
        renderItem={({ item }) => {
          switch (item.kind) {
            case "search":
              return (
                <View pointerEvents="box-none" style={{ paddingTop: insets.top }}>
                  <View style={s.search}>
                    <TextField
                      icon={<Search size={18} color={c.inkMuted} />}
                      value={query}
                      onChangeText={(t) => {
                        setQuery(t);
                        pinSearch(false);
                      }}
                      onFocus={() => pinSearch(true)}
                      placeholder="Buscá un plato o ingrediente"
                      placeholderTextColor={c.inkMuted}
                      accessibilityLabel="Buscar un plato o ingrediente"
                      // Scrolling the results closes the keyboard: the way to clear the search stays.
                      clearButtonMode="always"
                    />
                  </View>
                  <SoftEdge />
                </View>
              );
            case "cards":
              return (
                <View style={s.row}>
                  {item.cards.map((card) => (
                    <DishCard key={card.recipe.id} card={card} wide={columns === 1} source={asked ? "search" : "library"} />
                  ))}
                  {item.cards.length < columns && <View style={s.card} />}
                </View>
              );
            case "outTitle":
              return (
                <View style={s.outTitle}>
                  <T v="day" accessibilityRole="header">
                    {item.count === 1 ? "No te lo proponemos" : "No te los proponemos"}
                  </T>
                  <T v="bodySm" tone="muted">
                    {item.count === 1 ? "1 plato. Abajo dice por qué." : `${item.count} platos. Cada uno dice por qué.`}
                  </T>
                </View>
              );
            case "empty":
              return (
                <View style={s.empty}>
                  <Doodle name="plato" size={112} />
                  <T v="body" tone="muted" center>
                    No encontramos «{asked}». Buscá por plato o por ingrediente, como arroz o papa.
                  </T>
                </View>
              );
          }
        }}
        // Only the first screen until the tab is opened: it mounts hidden after launch, and photos nobody asked for would be decoded.
        initialNumToRender={5}
        windowSize={seen ? 7 : 1}
        contentInsetAdjustmentBehavior="automatic"
        // Without it iOS stops a scrollTo at 0, a status bar short of the top: the title would stay hidden.
        scrollToOverflowEnabled
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        style={s.list}
        // Room to keep the box at the top with two results as with fifty.
        contentContainerStyle={[s.content, { minHeight: height + pinnedAt - insets.bottom }]}
      />
      <View pointerEvents="none" style={[s.statusBand, { height: insets.top }]} />
    </Screen>
  );
}

const STICKY = [1];
/** Android before 10 has no blend modes: the layer that takes the colour out would cover the photo. */
const CAN_BLEND = Platform.OS !== "android" || Number(Platform.Version) >= 29;

/** Under the stuck search: the dishes scroll out under a soft edge instead of in slices (as Screen's dock). At rest it falls on the gap. */
function SoftEdge() {
  const s = useStyles();
  const c = useColors();
  return (
    <View pointerEvents="none" style={s.softEdge}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id="searchEdge" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={c.enamel} stopOpacity="1" />
            <Stop offset="1" stopColor={c.enamel} stopOpacity="0" />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#searchEdge)" />
      </Svg>
    </View>
  );
}

function DishCard({ card: { recipe, out }, wide, source }: { card: Card; wide: boolean; source: "library" | "search" }) {
  const s = useStyles();
  const c = useColors();
  const { fontScale } = useWindowDimensions();
  const meta = out?.text ?? formatMinutes(recipe.timeMinutes);
  return (
    <Link href={`/receta/${recipe.id}?desde=${source}`} asChild>
      <Tappable
        // Link sets role "link" on its child; it's a button, as the dishes of the week.
        role="button"
        accessibilityRole="button"
        accessibilityLabel={out ? `${recipe.name}. ${out.text}. No te lo proponemos` : `${recipe.name}, ${meta}`}
        accessibilityHint="Abre la receta"
        style={s.card}
      >
        <Link.AppleZoom>
          <View style={out && s.dim}>
            <DishPhoto recipe={recipe} decorative fast transition={0} style={wide ? s.photoWide : s.photo} />
            {out && CAN_BLEND && <View pointerEvents="none" style={s.gray} />}
          </View>
        </Link.AppleZoom>
        <T v="title" tone={out ? "muted" : "ink"} style={s.name}>
          {recipe.name}
        </T>
        <View style={s.meta}>
          {out?.kind === "allergy" && <Info size={Math.round(14 * Math.min(fontScale, MAX_TEXT_SCALE))} color={c.inkMuted} />}
          <T v="meta" tone="muted" style={s.metaText}>
            {meta}
          </T>
        </View>
      </Tappable>
    </Link>
  );
}

const useStyles = makeStyles((c) => ({
  // Edge to edge, so the scroll indicator runs along the screen's side; the content keeps the 20 pt margins.
  list: { flex: 1, marginHorizontal: -20 },
  content: { paddingHorizontal: 20, paddingBottom: 32 },
  search: { backgroundColor: c.enamel, paddingBottom: 4 },
  // Hung from the bottom: a percentage `top` has no height to measure here and lands on the box itself.
  softEdge: { position: "absolute", bottom: -12, left: 0, right: 0, height: 12 },
  row: { flexDirection: "row", gap: 12, paddingVertical: 12 },
  card: { flex: 1, minWidth: 0 },
  photo: { width: "100%", aspectRatio: 1, borderRadius: radius.md },
  photoWide: { width: "100%", aspectRatio: 4 / 3, borderRadius: radius.md },
  // Only the photo: the name and the reason stay at full contrast. In grey as well as lighter: on the dark ground, lighter alone still reads as a dish on the table.
  dim: { opacity: 0.5, isolation: "isolate", borderRadius: radius.md, overflow: "hidden" },
  gray: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: c.shadow, mixBlendMode: "saturation" },
  name: { marginTop: 8 },
  meta: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 3 },
  metaText: { flexShrink: 1 },
  outTitle: { paddingTop: 20, paddingBottom: 4, gap: 2 },
  empty: { alignItems: "center", gap: 16, paddingTop: 32, paddingHorizontal: 20 },
  statusBand: { position: "absolute", top: 0, left: -20, right: -20, backgroundColor: c.enamel },
}));
