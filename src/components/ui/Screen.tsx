import { useSegments } from "expo-router";
import { type ReactNode, useState } from "react";
import { Platform, type RefreshControlProps, ScrollView, type ScrollViewProps, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { makeStyles, useColors } from "@/theme";
import { Toaster } from "./Toaster";

interface Props {
  children: ReactNode;
  /** The screen's one pinned action, floating above the tab bar / home indicator. */
  dock?: ReactNode;
  /** Plain View instead of a ScrollView (the screen scrolls a FlatList itself). */
  static?: boolean;
  /** Skip the top safe-area padding (screens under a native header). */
  noTopInset?: boolean;
  refreshControl?: React.ReactElement<RefreshControlProps>;
  scrollProps?: Omit<ScrollViewProps, "children">;
}

/**
 * Page scaffold: enamel ground, 20pt side margins, safe areas. On tab screens
 * the native tab bar sits below; iOS insets the scroll content for it
 * automatically (contentInsetAdjustmentBehavior), and the dock floats above it.
 */
export function Screen({ children, dock, static: isStatic, noTopInset, refreshControl, scrollProps }: Props) {
  const s = useStyles();
  const c = useColors();
  const insets = useSafeAreaInsets();
  const top = noTopInset ? 0 : insets.top + 8;
  // On iOS the scroll view already insets its content below the status bar ("automatic"):
  // padding it by the inset too left a status bar's worth of empty space above the title.
  const systemInset = Platform.OS === "ios" && (scrollProps?.contentInsetAdjustmentBehavior ?? "automatic") !== "never";
  const scrollTop = noTopInset ? 0 : systemInset ? 8 : top;
  // On tab screens the toast lives here, where the bottom inset already includes the native tab bar
  // (the root one can't see the tab bar and would sit on it), and above the dock.
  const inTabs = useSegments()[0] === "(tabs)";
  const [dockH, setDockH] = useState(0);
  return (
    <View style={s.root}>
      {isStatic ? (
        <View style={[s.content, { paddingTop: top, flex: 1 }]}>{children}</View>
      ) : (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          refreshControl={refreshControl}
          {...scrollProps}
          contentContainerStyle={[s.content, { paddingTop: scrollTop, paddingBottom: (dock ? 104 : 32) + (scrollProps?.contentInsetAdjustmentBehavior === "never" ? insets.bottom : 0) }, scrollProps?.contentContainerStyle]}
        >
          {children}
        </ScrollView>
      )}
      {/* The status bar's own ground: content scrolling up passes under it instead of under the clock. */}
      {!isStatic && !noTopInset && <View pointerEvents="none" style={[s.statusBand, { height: insets.top }]} />}
      {dock && dockH > 0 && (
        // The ground rises behind the dock: rows scroll out under a soft edge instead of showing in slices
        // between the button and the tab bar.
        <View pointerEvents="none" style={[s.veil, { height: insets.bottom + 12 + dockH + VEIL_FADE }]}>
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id="dockVeil" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={c.enamel} stopOpacity="0" />
                <Stop offset={VEIL_FADE / (insets.bottom + 12 + dockH + VEIL_FADE)} stopColor={c.enamel} stopOpacity="1" />
                <Stop offset="1" stopColor={c.enamel} stopOpacity="1" />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#dockVeil)" />
          </Svg>
        </View>
      )}
      {dock && (
        // Inside a native tab, the safe-area bottom inset already includes the tab bar.
        <View pointerEvents="box-none" style={[s.dock, { bottom: insets.bottom + 12 }]} onLayout={(e) => setDockH(e.nativeEvent.layout.height)}>
          {dock}
        </View>
      )}
      {inTabs && <Toaster bottomOffset={dock ? 12 + dockH + 8 : 12} />}
    </View>
  );
}

/** How far above the dock the ground starts to fade in. */
const VEIL_FADE = 28;

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.enamel },
  content: { paddingHorizontal: 20, width: "100%", maxWidth: 560, alignSelf: "center" },
  // The same 20 pt margins as the content: the button is as wide as the column it acts on.
  dock: { position: "absolute", left: 20, right: 20, maxWidth: 520, alignSelf: "center" },
  veil: { position: "absolute", left: 0, right: 0, bottom: 0 },
  statusBand: { position: "absolute", top: 0, left: 0, right: 0, backgroundColor: c.enamel },
}));
