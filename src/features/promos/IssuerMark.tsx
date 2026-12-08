// The mark of a bank, wallet or store: its logo bundled with the app
// (src/lib/promos/logos.ts), else the one published next to the feed, else a
// chip with its initials on its brand color. Always decorative to screen
// readers unless asked otherwise: the name is written next to it.

import { Image } from "expo-image";
import { useState } from "react";
import { View } from "react-native";
import { T } from "@/components/ui";
import { logoUrl } from "@/lib/promos/feed";
import { PROMO_LOGOS as LOGOS } from "@/lib/promos/logos";
import type { Issuer } from "@/lib/promos/types";
import { makeStyles, useColors } from "@/theme";

interface Props {
  issuer: Pick<Issuer, "id" | "name" | "short" | "logo" | "color">;
  size?: number;
  /** Announce the name (when the mark stands alone). */
  labelled?: boolean;
}

export function IssuerMark({ issuer, size = 32, labelled }: Props) {
  const s = useStyles();
  const c = useColors();
  const bundled = LOGOS[issuer.id];
  const remote = logoUrl(issuer);
  const [failed, setFailed] = useState(false);
  const radius = Math.round(size * 0.28);
  const a11y = labelled ? { accessible: true, accessibilityRole: "image" as const, accessibilityLabel: issuer.name } : { accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" as const };

  if (bundled || (remote && !failed)) {
    return (
      <View {...a11y} style={{ width: size, height: size, borderRadius: radius, overflow: "hidden", backgroundColor: c.white, borderWidth: 1, borderColor: c.line }}>
        <Image source={bundled ?? { uri: remote! }} style={s.logo} contentFit="contain" cachePolicy="disk" onError={() => setFailed(true)} transition={120} />
      </View>
    );
  }
  return (
    <View {...a11y} style={{ width: size, height: size, borderRadius: radius, backgroundColor: issuer.color ?? c.inkMuted, alignItems: "center", justifyContent: "center" }}>
      <T weight="bold" maxFontSizeMultiplier={1} style={{ color: c.white, fontSize: Math.round(size * (issuer.short.length > 2 ? 0.3 : 0.36)), lineHeight: Math.round(size * 0.44), letterSpacing: 0.2 }}>
        {issuer.short}
      </T>
    </View>
  );
}

const useStyles = makeStyles(() => ({
  logo: { width: "100%", height: "100%" },
}));
