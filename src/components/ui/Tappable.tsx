// A Pressable with the app's press feedback (usePress: on the UI thread,
// eased) instead of a `({ pressed }) => …` style, which re-renders on every
// touch and snaps. Rows, links and cards dim to PRESS_OPACITY by default.

import type { ReactNode } from "react";
import type { GestureResponderEvent, PressableProps, StyleProp, ViewStyle } from "react-native";
import { PRESS_OPACITY } from "@/theme";
import { APressable, type PressOptions, usePress } from "./press";

export interface TappableProps extends Omit<PressableProps, "style" | "children" | "ref"> {
  style?: StyleProp<ViewStyle>;
  /** How it answers a press. Default: dims to PRESS_OPACITY. */
  feedback?: Omit<PressOptions, "disabled">;
  children?: ReactNode;
}

const DIM: TappableProps["feedback"] = { opacity: PRESS_OPACITY };

export function Tappable({ style, feedback = DIM, disabled, onPressIn, onPressOut, ...rest }: TappableProps) {
  const press = usePress({ ...feedback, disabled: !!disabled });
  return (
    <APressable
      {...rest}
      disabled={disabled}
      onPressIn={(e: GestureResponderEvent) => {
        press.handlers.onPressIn();
        onPressIn?.(e);
      }}
      onPressOut={(e: GestureResponderEvent) => {
        press.handlers.onPressOut();
        onPressOut?.(e);
      }}
      style={[style, press.style]}
    />
  );
}
