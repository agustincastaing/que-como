import { X } from "./icons";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Modal, Platform, ScrollView, View } from "react-native";
import Animated, { LayoutAnimationConfig, useAnimatedKeyboard, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { makeStyles, useColors } from "@/theme";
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
}

type Content = Pick<Props, "title" | "children" | "footer" | "noScroll">;

const isIos = Platform.OS === "ios";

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
export function Sheet({ open, onClose, title, children, footer, noScroll }: Props) {
  // The content of the last render while open. Updated during render (React re-runs only this
  // function before going on), so the frame that closes the sheet still has it.
  const [last, setLast] = useState<Content>({ title, children, footer, noScroll });
  if (open && (last.title !== title || last.children !== children || last.footer !== footer || last.noScroll !== noScroll)) setLast({ title, children, footer, noScroll });
  const shown: Content = open ? { title, children, footer, noScroll } : last;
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
  const kb = useKeyboardHeight();
  // Sheet bottom = screen bottom, so the keyboard height is the padding. With the
  // keyboard up the home-indicator gap under the action isn't needed.
  const rootPad = useAnimatedStyle(() => ({ paddingBottom: kb.get() }));
  const footPad = useAnimatedStyle(() => ({ paddingBottom: Math.max(isIos ? 12 : 16, Math.max(insets.bottom, 16) - kb.get()) }));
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
  marginRightNeg8: { marginRight: -8 },
}));
