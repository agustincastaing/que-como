import { type ReactNode, useState } from "react";
import { View } from "react-native";
import { makeStyles } from "@/theme";
import { T } from "./Text";

/** The gap a row of joined pieces needs (`columnGap`): the «·» sits in the middle of it. */
export const JOIN_GAP = 14;

/**
 * A piece of a wrapping row of facts («23 productos · 2 estimados · te sobran $ 4.000»), with the «·»
 * that joins it to the one before. The dot sits in the row's gap (it takes no room) and goes away when
 * the piece wraps to a line of its own: no dot left hanging at either end of a line.
 */
export function Joined({ children }: { children: ReactNode }) {
  const s = useStyles();
  const [first, setFirst] = useState(false);
  return (
    <View style={s.piece} onLayout={(e) => setFirst(e.nativeEvent.layout.x < 1)}>
      {!first && (
        <T v="bodySm" tone="faint" style={s.dot} accessible={false}>
          ·
        </T>
      )}
      {children}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  piece: { flexShrink: 1 },
  dot: { position: "absolute", left: -10, top: 0 },
}));
