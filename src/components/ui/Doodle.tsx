// Garabatos: kitchen doodles drawn with one ink line, a soft orange blob
// printed slightly off-register behind them, and a touch of accent (steam,
// yolk, lemon). They give the white screens some hand; they never go on top
// of a dish photo. Decorative: the text next to them always says the same.
// Colours are the doodle* tokens, so dark mode follows on its own.
//
// Drawn on a 120×120 grid. Strokes draw in; react-native-svg doesn't normalise
// pathLength reliably, so each stroke's real length is computed from its `d`
// (lines and cubic curves, sampled) and animated with stroke-dashoffset.

import { useIsFocused } from "expo-router";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, G, Path } from "react-native-svg";
import { EASE_IN_OUT, EASE_STANDARD, makeStyles, type Palette, type, type TypeRole, useColors } from "@/theme";
import { T } from "./Text";

export type DoodleName = "olla" | "sarten" | "changuito" | "ticket" | "plato" | "espiga" | "reloj" | "mate" | "verduras" | "cuchara";

// ---------------------------------------------------------------------------
// Drawings as data (so strokes can be counted for the stagger and measured
// for the draw-in).

type Ink = "ink" | "accent" | "herb" | "yolk";

type El =
  /** The off-register blob behind the drawing. */
  | { k: "blob"; d: string; dx?: number; dy?: number }
  /** A drawn stroke. Ink 2.4, accent/herb 2.2 unless `w`. */
  | { k: "line"; d: string; ink?: Ink; w?: number }
  /** A drawn stroked circle (the cart's wheels). */
  | { k: "ring"; cx: number; cy: number; r: number }
  /** A filled circle, optionally outlined: speckles, yolk, lemon, coin. Static. */
  | { k: "dot"; cx: number; cy: number; r?: number; fill?: Ink; stroke?: Ink; w?: number }
  /** A filled outlined shape (lemon wedge). Static. */
  | { k: "shape"; d: string; fill: Ink; stroke: Ink; w: number }
  /** A dotted line (the ticket's tear). Static. */
  | { k: "dash"; d: string; w: number; dash: [number, number] }
  /** A rotated group (the ticket). */
  | { k: "g"; rotate: number; children: El[] };

interface Drawing {
  items: El[];
  /** Steam paths: drawn on top, breathing (qc-steam). */
  steam?: string[];
}

const line = (d: string, ink: Ink = "ink", w?: number): El => ({ k: "line", d, ink, w });
const dot = (cx: number, cy: number, r = 1.3): El => ({ k: "dot", cx, cy, r });
/** A four-stroke sparkle centred on (x, y). */
const sparkle = (x: number, y: number, s = 4): El => line(`M${x} ${y - s}V${y + s}M${x - s} ${y}H${x + s}`, "accent");

const grain = (y: number): El[] => [
  line(`M60 ${y}C51 ${y - 3} 48 ${y - 11} 51 ${y - 15}C57 ${y - 12} 60 ${y - 6} 60 ${y}`, "ink", 2.1),
  line(`M60.5 ${y}C69.5 ${y - 3} 72.5 ${y - 11} 69.5 ${y - 15}C63.5 ${y - 12} 60.5 ${y - 6} 60.5 ${y}`, "ink", 2.1),
];

const DOODLES: Record<DoodleName, Drawing> = {
  olla: {
    items: [
      { k: "blob", d: "M24 66C21 52 39 47 60 48C84 49 101 54 99 70C97 89 82 101 59 100C37 99 27 82 24 66Z" },
      line("M27 57L29.5 88C30.5 96 37 100.5 45 100.5L76 100C84 100 90 95.5 91 88L93.5 56.5"),
      line("M19 55.5C40 52.5 79 52 101 55.5"),
      line("M28 65C19 63.5 15.5 70 23 72.5"),
      line("M92.5 65C101 63.5 105 70 97.5 72.5"),
      dot(44, 84),
      dot(71, 90),
      dot(81, 77),
      dot(55, 93, 1),
    ],
    steam: ["M47 44C43 38.5 51 34.5 47.5 27", "M60 42C55.5 34 65.5 30 60.5 19.5", "M73 44C69 38.5 77 34.5 73.5 27.5"],
  },
  sarten: {
    items: [
      { k: "blob", d: "M20 66C18 54 36 49 55 49C76 49 90 55 89 67C88 79 72 85 53 85C34 85 22 78 20 66Z" },
      line("M15.5 64C15 52.5 33 46.5 53.5 46.5C75 46.5 91.5 52 91.5 64.5C91.5 76.5 74.5 84 53 84C32 84 16 76.5 15.5 62.5"),
      line("M90.5 59.5L113 53.5C116.5 52.5 118 57.5 114.5 59L91.5 68"),
      line("M33.5 63C31.5 55 39.5 51 46.5 53C52.5 48.5 64 50 66.5 56.5C71.5 59.5 70.5 68.5 63.5 70.5C58 75.5 47 75.5 41 72C35.5 71 33.5 67 33.5 63Z"),
      { k: "dot", cx: 51.5, cy: 63, r: 6.5, fill: "yolk", stroke: "ink", w: 2.2 },
      line("M38 40C36 36 40 33 38 28.5", "accent"),
      line("M68 39C66 35 70 32 68 27.5", "accent"),
      sparkle(96, 30),
    ],
  },
  changuito: {
    items: [
      { k: "blob", d: "M30 46L102 46C104 46 104.5 48 103.5 50L96 70C95 72 93 73 91 73L40 73Z" },
      line("M44 42L33.5 17C32.5 14 36.5 12.5 38 15.5L50.5 42"),
      line("M37 25.5L41.5 23.5M40.5 33L45 31"),
      line("M66 42L66.5 28L70.5 23.5L70.5 16L76 16L76 23.5L80 28L80 42"),
      { k: "dot", cx: 92, cy: 34, r: 7.5, fill: "accent" },
      line("M89 27C90.5 24.5 94 24 95.5 26.5", "herb"),
      line("M8 30.5L21 30L34.5 79L95 78.5"),
      line("M25.5 42L104 42.5L96 71L37 71"),
      line("M45.5 42.5L48 70.5M64.5 42.5L64.5 71M83.5 42.5L81 71"),
      { k: "ring", cx: 42, cy: 89, r: 6 },
      { k: "ring", cx: 87, cy: 89, r: 6 },
    ],
  },
  ticket: {
    items: [
      {
        k: "g",
        rotate: -6,
        children: [
          { k: "blob", d: "M38 22L90 22L90 100L38 100Z" },
          line("M34 16.5L85.5 16L86 97L80 103L74 97.5L68 103L62 97.5L56 103L50 97.5L44 103L38.5 97.5L34.5 101.5Z"),
          line("M44 31H71M44 42H77M44 53H64M44 64H74"),
          { k: "dash", d: "M42 75H79", w: 2, dash: [2, 5] },
          line("M44 87H57", "ink", 3.2),
          line("M77 82C74 79.5 68.5 80 69 83.5C69.5 87 76.5 86.5 77 90C77.5 93.5 72 95 68.5 92.5M73 77.5V97", "accent"),
        ],
      },
      { k: "dot", cx: 103, cy: 95, r: 10.5, fill: "yolk", stroke: "ink", w: 2.2 },
      line("M103 90V100", "ink", 1.8),
      sparkle(104, 22),
    ],
  },
  // Milanesa con limón on a plate, with fork and knife: the household.
  plato: {
    items: [
      { k: "blob", d: "M60 33C78 33 91 46 90.5 63C90 80 77 92 59.5 92C42 92 30 80 30 63C30 46 42 33 60 33Z" },
      line("M60 31C78 31 91.5 44 91 62C90.5 80 77.5 93 59.5 93C41.5 93 29 80 29 62C29 45 42 31.5 61.5 31.5"),
      line("M60 41.5C72 41.5 81 50.5 80.5 62C80 73.5 71 82.5 59.5 82.5", "ink", 1.8),
      line("M44 61C43 51.5 54 47.5 62 50C71 52.5 75 62 70.5 69C66 76 52 76.5 47 70.5C45 68 44.5 64.5 44 61Z"),
      dot(52, 58),
      dot(60, 55.5),
      dot(64.5, 64),
      dot(55, 67.5),
      dot(66, 57.5, 1),
      { k: "shape", d: "M70.5 47.5C75 42.5 83 44.5 84.5 51.5Z", fill: "yolk", stroke: "ink", w: 2 },
      line("M13 30V45C13 50.5 21 50.5 21 45V30M17 30V45M17 50V96"),
      line("M103 96V30C111 36 111.5 55 103.5 60"),
    ],
  },
  // Wheat with a strike: sin TACC and the other restrictions.
  espiga: {
    items: [
      { k: "blob", d: "M60 24C82 24 98 40 98 62C98 84 82 100 60 100C38 100 22 84 22 62C22 40 38 24 60 24Z", dx: 3, dy: 3 },
      line("M60 104C60 82 59.5 56 60.5 30"),
      line("M60.5 31C56.5 25 58 18 60.5 14.5C63 18 64.5 25 60.5 31", "ink", 2.1),
      ...grain(46),
      ...grain(60),
      ...grain(74),
      line("M60 21.5C83 21.5 99.5 39 99.5 61C99.5 83 83 100.5 60 100.5C37 100.5 20.5 83 20.5 61C20.5 39 37 21.5 61.5 21.5", "accent", 3),
      line("M32.5 33.5L88 89", "accent", 3),
    ],
  },
  // A ringing kitchen clock: time to cook.
  reloj: {
    items: [
      { k: "blob", d: "M60 36C78 36 92 50 92 68C92 86 78 99 60 99C42 99 28 86 28 68C28 50 42 36 60 36Z" },
      line("M60 34C79 34 94 49 94 67C94 85 79 100 60 100C41 100 26 85 26 67C26 49 41 34.5 61.5 34.5"),
      line("M53 27.5H67M60 27.5V34"),
      line("M60 67V48M60 67L73 74"),
      { k: "dot", cx: 60, cy: 67, r: 2.8 },
      line("M60 39.5V42.5M88.5 67H85.5M60 94.5V91.5M31.5 67H34.5", "ink", 2),
      line("M17 44C13 51 13 60 15.5 66M103 44C107 51 107 60 104.5 66M22 35L17 30M98 35L103 30", "accent"),
    ],
  },
  // A mate with its bombilla.
  mate: {
    items: [
      { k: "blob", d: "M44 53C33 64 34 89 50 97C62 102 75 99 81 87C87 73 83 59 76 53Z" },
      line("M42 50C30 62 31 90 49 99C62 105 77 101 83 88C90 73 85 57 77 50"),
      line("M41.5 50.5C47 44.5 71 44 77.5 50C72 54.5 48 55 41.5 50.5Z"),
      line("M48 50C51 47.5 54 49.5 56.5 47.5C59.5 49.5 63 47.5 66 49.5C68.5 47.5 71 49 72.5 50", "herb"),
      line("M63.5 49L83 13.5M80.5 11.5L86.5 15.5"),
      dot(50, 72),
      dot(64, 84),
      dot(73, 68),
    ],
    steam: ["M30 38C27 33 32 30 29.5 24", "M39 31C36 26 41 23 38.5 17"],
  },
  // Tomato, carrot and garlic: the verdulería.
  verduras: {
    items: [
      { k: "blob", d: "M40 64C50 64 56 71 55.5 80C55 89 48 94 39 93.5C30 93 24.5 86 25 78C25.5 70 31 64 40 64Z", dx: 3, dy: 3 },
      line("M40 62C51 62 58 70 57 80C56 90 48 96 38 95C28 94 22 86 23 77C24 68 31 62 41.5 62.5"),
      line("M40.5 62L36 55.5M40.5 62L46.5 56.5M40.5 62V54", "herb"),
      line("M66 47L90.5 94C91.5 96.5 89 98.5 87.5 96L59.5 52.5C61 49.5 63 47.5 66 47Z"),
      line("M66.5 59L71.5 56.5M72 70.5L77 68M78 82L82 80", "ink", 2),
      line("M62.5 49.5C58 42 58 36.5 60 33M62.5 49.5C62 41.5 66 36.5 70.5 35.5M62.5 49.5C67 44.5 73 43.5 76.5 45.5", "herb"),
      line("M97 59C87 64.5 86.5 80 96.5 82.5C107 80.5 107 65 98 59.5L97.5 53"),
      line("M97 63C93.5 69 93.5 76.5 96.5 82", "ink", 1.8),
      sparkle(20, 40),
      sparkle(104, 34, 3),
    ],
  },
  // A wooden spoon stirring, for the end of a recipe.
  cuchara: {
    items: [
      { k: "blob", d: "M20 78C20 70 40 66 60 66C80 66 100 70 100 78C100 90 82 100 60 100C38 100 20 90 20 78Z" },
      line("M17 74C17 92 37 101.5 60 101.5C83 101.5 103 92 103 74"),
      line("M14 73.5C35 70.5 84 70.5 106 73.5"),
      line("M71 70L92.5 22.5"),
      line("M92.5 22.5C90 15 94 7 100 8.5C106 10 106.5 19 99 24.5C97 26 94.5 25.5 92.5 22.5Z"),
      line("M38 64C35 59 40 56 37.5 50M50 61C47 56 52 53 49.5 47", "accent"),
      dot(45, 88),
      dot(76, 91),
      dot(60, 84, 1),
    ],
  },
};

// ---------------------------------------------------------------------------
// Geometry: path length (for the dash) and bounding box (for the steam origin).
// Handles the absolute M/L/H/V/C/Z commands the drawings use.

interface Geo {
  length: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

const geoCache = new Map<string, Geo>();

/** Length and bounds of an SVG path made of absolute M/L/H/V/C/Z commands. Exported for tests. */
export function pathGeometry(d: string): Geo {
  const hit = geoCache.get(d);
  if (hit) return hit;
  const tokens = d.match(/[MLHVCZ]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi) ?? [];
  let i = 0;
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let length = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const see = (px: number, py: number) => {
    minX = Math.min(minX, px);
    maxX = Math.max(maxX, px);
    minY = Math.min(minY, py);
    maxY = Math.max(maxY, py);
  };
  const num = () => Number(tokens[i++]);
  const isNum = () => i < tokens.length && !/^[a-z]$/i.test(tokens[i]);
  const lineTo = (nx: number, ny: number) => {
    length += Math.hypot(nx - x, ny - y);
    x = nx;
    y = ny;
    see(x, y);
  };
  let cmd = "";
  while (i < tokens.length) {
    if (!isNum()) cmd = tokens[i++].toUpperCase();
    switch (cmd) {
      case "M":
        x = sx = num();
        y = sy = num();
        see(x, y);
        cmd = "L"; // implicit lineto after a moveto
        break;
      case "L":
        lineTo(num(), num());
        break;
      case "H":
        lineTo(num(), y);
        break;
      case "V":
        lineTo(x, num());
        break;
      case "C": {
        const [x1, y1, x2, y2, x3, y3] = [num(), num(), num(), num(), num(), num()];
        const x0 = x;
        const y0 = y;
        let px = x0;
        let py = y0;
        const N = 24;
        for (let k = 1; k <= N; k++) {
          const t = k / N;
          const u = 1 - t;
          const qx = u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3;
          const qy = u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3;
          length += Math.hypot(qx - px, qy - py);
          px = qx;
          py = qy;
          see(qx, qy);
        }
        x = x3;
        y = y3;
        break;
      }
      case "Z":
        lineTo(sx, sy);
        break;
      default:
        i++; // unknown token: skip it rather than loop forever
    }
  }
  const g = { length, minX, maxX, minY, maxY };
  geoCache.set(d, g);
  return g;
}

/** A circle as a path (four cubic arcs, clockwise from 3 o'clock like <circle>). */
function circlePath(cx: number, cy: number, r: number) {
  const k = 0.5523 * r;
  return (
    `M${cx + r} ${cy}` +
    `C${cx + r} ${cy + k} ${cx + k} ${cy + r} ${cx} ${cy + r}` +
    `C${cx - k} ${cy + r} ${cx - r} ${cy + k} ${cx - r} ${cy}` +
    `C${cx - r} ${cy - k} ${cx - k} ${cy - r} ${cx} ${cy - r}` +
    `C${cx + k} ${cy - r} ${cx + r} ${cy - k} ${cx + r} ${cy}Z`
  );
}

/** Every path string of a doodle (for tests). */
export function doodlePaths(name: DoodleName): string[] {
  const out: string[] = [];
  const walk = (els: El[]) => {
    for (const el of els) {
      if (el.k === "g") walk(el.children);
      else if (el.k === "ring") out.push(circlePath(el.cx, el.cy, el.r));
      else if ("d" in el) out.push(el.d);
    }
  };
  walk(DOODLES[name].items);
  return [...out, ...(DOODLES[name].steam ?? [])];
}

export const DOODLE_NAMES = Object.keys(DOODLES) as DoodleName[];

// ---------------------------------------------------------------------------
// Motion

const DRAW_MS = 900;

/** The draw-in stagger, by stroke position: 3n+1 → 120ms, 3n+2 → 220ms, 3n → 320ms. */
const drawDelay = (nthOfType: number) => [320, 120, 220][nthOfType % 3];

const tagOf = (el: El) => (el.k === "g" ? "g" : el.k === "ring" || el.k === "dot" ? "circle" : "path");

const AnimatedPath = Animated.createAnimatedComponent(Path);

interface StrokeProps {
  d: string;
  color: string;
  width: number;
  /** Draw in on mount after this delay (ms); null = static. */
  delay: number | null;
}

/** One ink stroke. Drawn in with stroke-dashoffset when `delay` is set. */
function Stroke({ d, color, width, delay }: StrokeProps) {
  if (delay == null) {
    return <Path d={d} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />;
  }
  return <DrawnStroke d={d} color={color} width={width} delay={delay} />;
}

function DrawnStroke({ d, color, width, delay }: StrokeProps & { delay: number }) {
  // +1 so round caps of the hidden part never peek out at the start.
  const len = useMemo(() => Math.ceil(pathGeometry(d).length) + 2, [d]);
  const offset = useSharedValue(len);
  useEffect(() => {
    offset.set(withDelay(delay, withTiming(0, { duration: DRAW_MS, easing: EASE_STANDARD, reduceMotion: ReduceMotion.System })));
    return () => cancelAnimation(offset);
  }, [offset, delay]);
  const animatedProps = useAnimatedProps(() => ({ strokeDashoffset: offset.get() }));
  return (
    <AnimatedPath
      d={d}
      fill="none"
      stroke={color}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeDasharray={[len, len]}
      animatedProps={animatedProps}
    />
  );
}

/**
 * One steam wisp: its own layer over the drawing so it can breathe with a
 * native transform (opacity 1 → .35, up 3 units, scaleY 1.06 from its base),
 * 2.6s loop, staggered .45s. Paused while its screen
 * isn't the one showing (Welcome stays mounted under the onboarding), so the UI
 * thread can go idle.
 */
function Steam({ d, index, size, color, drawDelayMs }: { d: string; index: number; size: number; color: string; drawDelayMs: number | null }) {
  const reduced = useReducedMotion();
  const focused = useIsFocused();
  const t = useSharedValue(0);
  useEffect(() => {
    if (reduced || !focused) return;
    const half = { duration: 1300, easing: EASE_IN_OUT, reduceMotion: ReduceMotion.System };
    t.set(withDelay(index * 450, withRepeat(withSequence(withTiming(1, half), withTiming(0, half)), -1)));
    return () => cancelAnimation(t);
  }, [t, index, reduced, focused]);
  const k = size / 120;
  const g = useMemo(() => pathGeometry(d), [d]);
  const style = useAnimatedStyle(() => ({
    opacity: 1 - 0.65 * t.get(),
    transform: [{ translateY: -3 * k * t.get() }, { scaleY: 1 + 0.06 * t.get() }],
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: "absolute", left: 0, top: 0, width: size, height: size, transformOrigin: [((g.minX + g.maxX) / 2) * k, g.maxY * k, 0] }, style]}
    >
      <Svg width={size} height={size} viewBox="0 0 120 120">
        <Stroke d={d} color={color} width={2.2} delay={drawDelayMs} />
      </Svg>
    </Animated.View>
  );
}

function inkColor(c: Palette, ink: Ink) {
  return ink === "ink" ? c.doodleInk : ink === "accent" ? c.doodleAccent : ink === "herb" ? c.doodleHerb : c.doodleYolk;
}

function renderEls(els: El[], c: Palette, animate: boolean): ReactNode[] {
  const seen: Record<string, number> = {};
  return els.map((el, i) => {
    const tag = tagOf(el);
    const nth = (seen[tag] = (seen[tag] ?? 0) + 1);
    const delay = animate ? drawDelay(nth) : null;
    switch (el.k) {
      case "blob":
        return <Path key={i} d={el.d} fill={c.doodleBlob} transform={`translate(${el.dx ?? 5} ${el.dy ?? 4})`} />;
      case "line": {
        const ink = el.ink ?? "ink";
        return <Stroke key={i} d={el.d} color={inkColor(c, ink)} width={el.w ?? (ink === "ink" ? 2.4 : 2.2)} delay={delay} />;
      }
      case "ring":
        return <Stroke key={i} d={circlePath(el.cx, el.cy, el.r)} color={c.doodleInk} width={2.4} delay={delay} />;
      case "dot":
        return (
          <Circle
            key={i}
            cx={el.cx}
            cy={el.cy}
            r={el.r ?? 1.3}
            fill={inkColor(c, el.fill ?? "ink")}
            stroke={el.stroke ? inkColor(c, el.stroke) : undefined}
            strokeWidth={el.stroke ? el.w : undefined}
          />
        );
      case "shape":
        return <Path key={i} d={el.d} fill={inkColor(c, el.fill)} stroke={inkColor(c, el.stroke)} strokeWidth={el.w} strokeLinejoin="round" />;
      case "dash":
        return <Path key={i} d={el.d} fill="none" stroke={c.doodleInk} strokeWidth={el.w} strokeLinecap="round" strokeDasharray={el.dash} />;
      case "g":
        return (
          <G key={i} rotation={el.rotate} originX={60} originY={60}>
            {renderEls(el.children, c, animate)}
          </G>
        );
    }
  });
}

/**
 * One doodle by name, drawn on a 120×120 grid, rendered at `size` points.
 * `draw` draws the lines in once on mount (static with reduced motion); steam
 * breathes unless reduced motion is on. Decorative (hidden from screen readers).
 */
export function Doodle({ name, size = 96, draw = false }: { name: DoodleName; size?: number; draw?: boolean }) {
  const c = useColors();
  const reduced = useReducedMotion();
  const animate = draw && !reduced;
  const drawing = DOODLES[name];
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={{ width: size, height: size }}
    >
      <Svg width={size} height={size} viewBox="0 0 120 120">
        {renderEls(drawing.items, c, animate)}
      </Svg>
      {drawing.steam?.map((d, i) => (
        <Steam key={`${name}-${i}`} d={d} index={i} size={size} color={c.doodleAccent} drawDelayMs={animate ? drawDelay(i + 1) : null} />
      ))}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Scribble

// The hand-drawn underline, on a 120×14 box stretched under the word.
const SCRIBBLE: number[][] = [[2, 9], [18, 4.5, 32, 11.5, 50, 7], [68, 2.5, 82, 10.5, 100, 6], [108, 4, 114, 5.5, 118, 7]];

/** Room around the scribble for its round caps. */
const PAD = 3;

/** The scribble path scaled to w×h points (so the stroke itself doesn't stretch, like vector-effect: non-scaling-stroke). */
function scribblePath(w: number, h: number) {
  const X = (x: number) => +(PAD + (x / 120) * w).toFixed(2);
  const Y = (y: number) => +(PAD + (y / 14) * h).toFixed(2);
  const [[mx, my], ...curves] = SCRIBBLE;
  return `M${X(mx)} ${Y(my)}` + curves.map((p) => `C${X(p[0])} ${Y(p[1])} ${X(p[2])} ${Y(p[3])} ${X(p[4])} ${Y(p[5])}`).join("");
}

/**
 * A hand-drawn accent underline under one word of a headline. Use it INSIDE a
 * <T> (it returns inline text plus an inline marker view):
 *
 *   <T v="display">La semana <Scribble>resuelta</Scribble>.</T>
 *
 * How: the word stays plain nested text (so it inherits the headline's font,
 * wraps and sits on the baseline exactly), followed by a zero-size inline
 * View. RN puts an inline view's bottom edge on the text baseline, so that
 * marker pins the baseline at the end of the word; the underline hangs from it
 * and reaches back over the word, whose width is measured with an invisible
 * copy set in `v`/`weight`.
 *
 * Limitations: `v`/`weight` must match the surrounding <T> (default "display",
 * the welcome headline) or the width is off; the word should not contain a
 * line break; and the inline-view baseline placement should be checked on
 * device on both platforms.
 */
export function Scribble({ children, v = "display", weight }: { children: ReactNode; v?: TypeRole; weight?: "regular" | "medium" | "semibold" | "bold" | "heavy" }) {
  const s = useStyles();
  const c = useColors();
  const reduced = useReducedMotion();
  const [wordWidth, setWordWidth] = useState(0);
  const em = type[v].fontSize;
  const w = wordWidth * 1.04;
  const h = em * 0.28;
  return (
    <>
      {children}
      <View
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={s.collapsed}
      >
        {/* Invisible copy of the word, unconstrained, to measure it. */}
        <View style={s.measure}>
          <T v={v} weight={weight} numberOfLines={1} onLayout={(e) => setWordWidth(e.nativeEvent.layout.width)}>
            {children}
          </T>
        </View>
        {wordWidth > 0 && (
          <Svg width={w + PAD * 2} height={h + PAD * 2} style={{ position: "absolute", left: -wordWidth * 1.02 - PAD, top: em * 0.04 - PAD }}>
            <Stroke d={scribblePath(w, h)} color={c.doodleAccent} width={3.4} delay={reduced ? null : 120} />
          </Svg>
        )}
      </View>
    </>
  );
}

const useStyles = makeStyles(() => ({
  collapsed: { width: 0, height: 0 },
  measure: { position: "absolute", right: 0, bottom: 0, width: 4000, flexDirection: "row", justifyContent: "flex-end", opacity: 0 },
}));
