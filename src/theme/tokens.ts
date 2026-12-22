// Qué Como "Mesa" tokens (DESIGN.md). White ground,
// near-black ink, one burnt-orange accent for small labels and links, food
// photography as the only color. `cobalt` keeps its legacy name: it is the
// primary action/selection color, which is ink.

export interface Palette {
  enamel: string;
  enamelRaised: string;
  enamelSunken: string;
  line: string;
  lineStrong: string;
  ink: string;
  inkMuted: string;
  inkFaint: string;
  cobalt: string;
  cobaltDeep: string;
  cobaltTint: string;
  onCobalt: string;
  onCobaltMuted: string;
  accent: string;
  accentTint: string;
  yema: string;
  yemaTint: string;
  yemaInk: string;
  albahaca: string;
  albahacaTint: string;
  albahacaInk: string;
  tomate: string;
  tomateTint: string;
  tomateInk: string;
  scrim: string;
  doodleInk: string;
  doodleAccent: string;
  doodleYolk: string;
  doodleHerb: string;
  /** accent mixed 16% into the ground. */
  doodleBlob: string;
  /** The onboarding's tablecloth: its ground, the check over it and the hem's stitches (DESIGN.md › The table). */
  cloth: string;
  clothCheck: string;
  clothStitch: string;
  /** Always white, in both themes: logo tiles, the "white" button, the Coto page, the switch knob. */
  white: string;
  /** Ink on an always-white surface. */
  onWhite: string;
  /** Shadows and the photo scrim: always black. */
  shadow: string;
}

export const light: Palette = {
  enamel: "#ffffff",
  enamelRaised: "#ffffff",
  enamelSunken: "#f5f4f2",
  line: "#e8e6e2",
  lineStrong: "#8d8a85",
  ink: "#15171b",
  inkMuted: "#565a62",
  inkFaint: "#6e717a",
  cobalt: "#15171b",
  cobaltDeep: "#000000",
  cobaltTint: "#f5f4f2",
  onCobalt: "#ffffff",
  onCobaltMuted: "#c9cbd0",
  accent: "#c2511d",
  accentTint: "#fcefe6",
  yema: "#e5a019",
  yemaTint: "#fdf2da",
  yemaInk: "#7a5200",
  albahaca: "#2f7a4c",
  albahacaTint: "#e3f2e8",
  albahacaInk: "#1f5a36",
  tomate: "#c8392b",
  tomateTint: "#fbe6e3",
  tomateInk: "#9a2519",
  scrim: "rgba(21,23,27,0.45)",
  doodleInk: "#15171b",
  doodleAccent: "#c2511d",
  doodleYolk: "#e5a019",
  doodleHerb: "#2f7a4c",
  doodleBlob: "#f8e5da",
  cloth: "#fdf3ec",
  clothCheck: "rgba(194,81,29,0.17)",
  clothStitch: "rgba(194,81,29,0.42)",
  white: "#ffffff",
  onWhite: "#15171b",
  shadow: "#000000",
};

export const dark: Palette = {
  enamel: "#101114",
  enamelRaised: "#17181c",
  enamelSunken: "#1e2025",
  line: "#2a2c33",
  lineStrong: "#6a6d76",
  ink: "#f2f2f0",
  inkMuted: "#b3b5bb",
  inkFaint: "#8f929a",
  cobalt: "#f2f2f0",
  cobaltDeep: "#ffffff",
  cobaltTint: "#1e2025",
  onCobalt: "#101114",
  onCobaltMuted: "#4b4e56",
  accent: "#ef8b57",
  accentTint: "#2b1b12",
  yema: "#f0b73e",
  yemaTint: "#2e2410",
  yemaInk: "#f3c463",
  albahaca: "#4fae74",
  albahacaTint: "#13261b",
  albahacaInk: "#7fcb9b",
  tomate: "#e5604f",
  tomateTint: "#2c1512",
  tomateInk: "#f28b7e",
  scrim: "rgba(0,0,0,0.6)",
  doodleInk: "#f2f2f0",
  doodleAccent: "#ef8b57",
  doodleYolk: "#f0b73e",
  doodleHerb: "#4fae74",
  doodleBlob: "#33231b",
  cloth: "#231811",
  clothCheck: "rgba(239,139,87,0.15)",
  clothStitch: "rgba(239,139,87,0.4)",
  white: "#ffffff",
  onWhite: "#15171b",
  shadow: "#000000",
};

/** Hanken Grotesk, loaded in the root layout. One family; display roles go heavier and tighter. */
export const font = {
  regular: "HankenGrotesk_400Regular",
  medium: "HankenGrotesk_500Medium",
  semibold: "HankenGrotesk_600SemiBold",
  bold: "HankenGrotesk_700Bold",
  heavy: "HankenGrotesk_800ExtraBold",
} as const;

/** Type roles. Sizes and letterSpacing are in points. */
export const type = {
  priceXl: { fontFamily: font.heavy, fontSize: 72, lineHeight: 72, letterSpacing: -2.5 },
  display: { fontFamily: font.bold, fontSize: 40, lineHeight: 41, letterSpacing: -1.2 },
  headline: { fontFamily: font.bold, fontSize: 32, lineHeight: 34, letterSpacing: -0.96 },
  question: { fontFamily: font.bold, fontSize: 32, lineHeight: 35, letterSpacing: -0.96 },
  titleLg: { fontFamily: font.bold, fontSize: 24, lineHeight: 27, letterSpacing: -0.48 },
  day: { fontFamily: font.bold, fontSize: 20, lineHeight: 23 },
  figure: { fontFamily: font.bold, fontSize: 19, lineHeight: 22 },
  title: { fontFamily: font.semibold, fontSize: 17, lineHeight: 20 },
  bodyLg: { fontFamily: font.regular, fontSize: 17, lineHeight: 25.5 },
  body: { fontFamily: font.regular, fontSize: 16, lineHeight: 24 },
  bodySm: { fontFamily: font.regular, fontSize: 15, lineHeight: 21.75 },
  label: { fontFamily: font.semibold, fontSize: 14, lineHeight: 18.2 },
  meta: { fontFamily: font.regular, fontSize: 13, lineHeight: 17.5 },
  /** Small tracked label (day, aisle). Accent-colored, uppercase. */
  caps: { fontFamily: font.bold, fontSize: 12, lineHeight: 14.4, letterSpacing: 1.2, textTransform: "uppercase" },
} as const;

export type TypeRole = keyof typeof type;

export const radius = { xs: 6, sm: 12, md: 16, lg: 20, plate: 24, pill: 9999 } as const;

/** Hit target floor. */
export const HIT = 44;
