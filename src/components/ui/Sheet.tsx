import { X } from "./icons";
import { type ReactNode, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { Modal, PanResponder, Platform, Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import Animated, { type SharedValue, Easing, LayoutAnimationConfig, ReduceMotion, SlideInDown, useAnimatedKeyboard, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { initialWindowMetrics, useSafeAreaInsets } from "react-native-safe-area-context";
import { dropReview } from "@/lib/store-review";
import { DUR, makeStyles, radius, useColors } from "@/theme";
import { IconButton } from "./Button";
import { T } from "./Text";
import { Toaster } from "./Toaster";

interface Props {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** Pinned under the scroll area (the sheet's one action). */
  footer?: ReactNode;
  /** Content manages its own scrolling (a FlatList). */
  noScroll?: boolean;
  /**
   * A short sheet: as tall as its content (up to most of the screen), over a dimmed page that stays in
   * sight, instead of the full page sheet. For a question, a few rows or one action; not for a sheet with a text field.
   */
  fit?: boolean;
  /**
   * The short sheet doesn't take drags: while it presents another modal from inside (the store's web view), whose
   * touches bubble to this card as its React parent — a scroll in that page would pull the sheet shut under it.
   */
  noDrag?: boolean;
}

type Content = Pick<Props, "title" | "children" | "footer" | "noScroll" | "fit" | "noDrag">;

const isIos = Platform.OS === "ios";

/**
 * The home-indicator gap under a sheet. A sheet opened from a tab reads that screen's insets, whose bottom
 * also counts the tab bar; the sheet covers the bar, so it takes the window's own inset.
 */
export function useBottomInset() {
  const insets = useSafeAreaInsets();
  return Math.min(insets.bottom, initialWindowMetrics?.insets.bottom ?? insets.bottom);
}

// iOS: the keyboard height as a UI-thread value that follows the keyboard's own
// animation. KeyboardAvoidingView can't be used in a page sheet: it measures
// from the screen's top edge but the sheet starts lower, so it under-pads by
// the sheet's top offset and the pinned action ends up behind the keyboard.
function useIosKeyboard() {
  return useAnimatedKeyboard().height;
}
function useNoKeyboard() {
  return useSharedValue(0);
}
const useKeyboardHeight = isIos ? useIosKeyboard : useNoKeyboard;

/**
 * Native modal sheet: UIKit page sheet on iOS (swipe down to dismiss, the page
 * behind scales back), a slide-up modal on Android. Title row with a close
 * button, scrolling body, optional pinned footer above the home indicator.
 *
 * While the sheet slides out, the content it showed stays on screen even if the
 * caller already cleared it (`open={!!line}` with `line` now null).
 */
export function Sheet({ open, onClose, title, children, footer, noScroll, fit, noDrag }: Props) {
  // The content of the last render while open. Updated during render (React re-runs only this
  // function before going on), so the frame that closes the sheet still has it.
  const [last, setLast] = useState<Content>({ title, children, footer, noScroll, fit, noDrag });
  if (open && (last.title !== title || last.children !== children || last.footer !== footer || last.noScroll !== noScroll || last.fit !== fit || last.noDrag !== noDrag)) setLast({ title, children, footer, noScroll, fit, noDrag });
  useEffect(() => {
    if (open) dropReview();
  }, [open]);
  const shown: Content = open ? { title, children, footer, noScroll, fit, noDrag } : last;
  if (shown.fit) {
    return (
      // The page fades under a scrim and the card slides up over it (FitBody); closing fades both out.
      <Modal visible={open} onRequestClose={onClose} animationType="fade" transparent statusBarTranslucent>
        <FitBody onClose={onClose} {...shown} />
      </Modal>
    );
  }
  return (
    <Modal
      visible={open}
      onRequestClose={onClose}
      animationType="slide"
      presentationStyle={isIos ? "pageSheet" : "fullScreen"}
      statusBarTranslucent={!isIos}
    >
      <SheetBody onClose={onClose} {...shown} />
    </Modal>
  );
}

function SheetBody({ onClose, title, children, footer, noScroll }: Content & { onClose: () => void }) {
  const s = useStyles();
  const c = useColors();
  const insets = useSafeAreaInsets();
  const bottom = useBottomInset();
  const kb = useKeyboardHeight();
  // Sheet bottom = screen bottom, so the keyboard height is the padding. With the
  // keyboard up the home-indicator gap under the action isn't needed.
  const rootPad = useAnimatedStyle(() => ({ paddingBottom: kb.get() }));
  const footPad = useAnimatedStyle(() => ({ paddingBottom: Math.max(isIos ? 12 : 16, Math.max(bottom, 16) - kb.get()) }));
  return (
    <Animated.View style={[s.root, rootPad]}>
      {isIos && <View style={s.grabber} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />}
      <View style={[s.head, !isIos && { paddingTop: insets.top + 8 }]}>
        <T v="titleLg" accessibilityRole="header" style={s.fill}>
          {title}
        </T>
        <IconButton label="Cerrar" bare onPress={onClose} style={s.marginRightNeg8}>
          <X size={22} color={c.inkMuted} />
        </IconButton>
      </View>
      {noScroll ? (
        <View style={[s.body, { flex: 1 }]}>{children}</View>
      ) : (
        <ScrollView style={s.fill} contentContainerStyle={s.body} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          {children}
        </ScrollView>
      )}
      {footer && <Animated.View style={[s.footer, footPad]}>{footer}</Animated.View>}
      {/* Toasts raised from inside the sheet show over it, not behind the modal. A toast already up when the sheet opens doesn't replay its entrance. */}
      <LayoutAnimationConfig skipEntering>
        <Toaster bottomOffset={footer ? 96 : 16} />
      </LayoutAnimationConfig>
    </Animated.View>
  );
}

const RISE = SlideInDown.duration(DUR.setDown).easing(Easing.out(Easing.cubic)).reduceMotion(ReduceMotion.System);
/** Dragged down past this (or flicked), the short sheet closes. */
const DRAG_CLOSE = 72;

/** The pan that pulls the short sheet down: it follows the finger, and past DRAG_CLOSE (or flicked) it closes. */
function dragToClose(drag: SharedValue<number>, close: () => void) {
  // 12pt before the card takes a touch from a button: a tap that slides a little is still a tap.
  const wants = (_: unknown, g: { dx: number; dy: number }) => g.dy > 12 && Math.abs(g.dy) > Math.abs(g.dx);
  const back = () => drag.set(withTiming(0, { duration: DUR.press }));
  const release = (_: unknown, g: { dy: number; vy: number }) => {
    if (g.dy > DRAG_CLOSE || g.vy > 0.9) close();
    else back();
  };
  // Capture: a downward drag that starts on a button or a row is still the card's.
  return PanResponder.create({
    // A touch that starts on the title, on text or on empty space has no other taker: the card takes it from the start
    // (a button or a row under the finger still gets its tap first).
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: wants,
    onMoveShouldSetPanResponderCapture: wants,
    onPanResponderMove: (_, g) => drag.set(Math.max(0, g.dy)),
    onPanResponderRelease: release,
    onPanResponderTerminate: back,
  }).panHandlers;
}

/** The short sheet: a card on the bottom edge, as tall as its content, the page dimmed behind it. */
function FitBody({ onClose, title, children, footer, noDrag }: Content & { onClose: () => void }) {
  const s = useStyles();
  const c = useColors();
  const insets = useSafeAreaInsets();
  const bottom = useBottomInset();
  const { height } = useWindowDimensions();
  const drag = useSharedValue(0);
  const dragStyle = useAnimatedStyle(() => ({ transform: [{ translateY: drag.get() }] }));
  // Content taller than the card scrolls; then only the title pulls the card down. Otherwise the whole card does,
  // like the page sheet (nothing in it scrolls, so a swipe down anywhere can only mean "close").
  const [box, setBox] = useState(0);
  const [content, setContent] = useState(0);
  const scrolls = content > box + 1;
  // Made once per opening, so a re-render mid-drag (prices arriving) can't reset the gesture. Pulled far enough,
  // it asks to close; the effect closes with the latest onClose.
  const [pulled, setPulled] = useState(false);
  const [handlers] = useState(() => dragToClose(drag, () => setPulled(true)));
  const closeNow = useEffectEvent(onClose);
  useEffect(() => {
    // Once per pull: a caller's onClose changing while the sheet fades out must not close (and report) twice.
    if (pulled) closeNow();
  }, [pulled]);
  const pan = { panHandlers: noDrag ? null : handlers };
  const head = (
    <View {...(scrolls ? pan.panHandlers : null)}>
      <View style={s.grabber} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
      <View style={s.head}>
        <T v="titleLg" accessibilityRole="header" style={s.fill}>
          {title}
        </T>
        <IconButton label="Cerrar" bare onPress={onClose} style={s.marginRightNeg8}>
          <X size={22} color={c.inkMuted} />
        </IconButton>
      </View>
    </View>
  );
  return (
    <View style={s.fitRoot}>
      <Pressable style={[s.scrim, { backgroundColor: c.scrim }]} onPress={onClose} accessibilityRole="button" accessibilityLabel="Cerrar" />
      <Animated.View entering={RISE} style={[s.fitCard, { maxHeight: height - insets.top - 24 }, dragStyle]} onAccessibilityEscape={onClose} {...(scrolls ? null : pan.panHandlers)}>
        {head}
        {/* Shrinks to its content; scrolls only when that is taller than the screen allows. */}
        <ScrollView
          style={s.fitScroll}
          contentContainerStyle={footer ? s.body : [s.body, { paddingBottom: Math.max(bottom, 16) + 8 }]}
          keyboardShouldPersistTaps="handled"
          scrollEnabled={scrolls}
          alwaysBounceVertical={false}
          onLayout={(e) => setBox(e.nativeEvent.layout.height)}
          onContentSizeChange={(_, h) => setContent(h)}
        >
          {children}
        </ScrollView>
        {footer && <View style={[s.footer, { paddingBottom: Math.max(bottom, 16) }]}>{footer}</View>}
      </Animated.View>
      {/* Over the card's action when it has one, as in the page sheet. */}
      <LayoutAnimationConfig skipEntering>
        <Toaster bottomOffset={footer ? 96 : 16} />
      </LayoutAnimationConfig>
    </View>
  );
}

/**
 * One action per opening: a sheet takes a moment to slide away, and a second tap in that
 * window must not act twice. `take()` is true the first time after each opening.
 */
export function useOncePerOpen(open: boolean) {
  const used = useRef(false);
  useEffect(() => {
    if (open) used.current = false;
  }, [open]);
  return useCallback(() => {
    if (used.current) return false;
    used.current = true;
    return true;
  }, []);
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.enamelRaised },
  grabber: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: c.lineStrong, opacity: 0.4, marginTop: 8 },
  head: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 4 },
  body: { paddingHorizontal: 20, paddingBottom: 20 },
  footer: { borderTopWidth: 1, borderTopColor: c.line, paddingHorizontal: 20, paddingTop: 12, backgroundColor: c.enamelRaised },
  fill: { flex: 1 },
  fitRoot: { flex: 1, justifyContent: "flex-end" },
  scrim: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
  fitCard: { backgroundColor: c.enamelRaised, borderTopLeftRadius: radius.plate, borderTopRightRadius: radius.plate, overflow: "hidden" },
  fitScroll: { flexGrow: 0 },
  marginRightNeg8: { marginRight: -8 },
}));
