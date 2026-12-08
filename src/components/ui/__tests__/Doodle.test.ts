// The draw-in animates stroke-dashoffset from each stroke's computed length,
// so the geometry has to read every path of every doodle.

// Pure geometry: a minimal Reanimated stand-in is enough to load the module
// (the project's jest config has no worklets resolver for the official mock).
jest.mock("react-native-reanimated", () => ({
  __esModule: true,
  default: { createAnimatedComponent: (c: unknown) => c, View: "View" },
  Easing: { bezier: () => ({ factory: () => (t: number) => t }) },
  ReduceMotion: { System: "system" },
}));

import { DOODLE_NAMES, doodlePaths, pathGeometry } from "@/components/ui/Doodle";

describe("pathGeometry", () => {
  it("measures straight segments, H/V and Z", () => {
    expect(pathGeometry("M0 0H10V10").length).toBeCloseTo(20);
    expect(pathGeometry("M0 0L3 4").length).toBeCloseTo(5);
    expect(pathGeometry("M0 0H10V10H0Z").length).toBeCloseTo(40);
    // Two sub-paths: the move between them doesn't count.
    expect(pathGeometry("M0 0H10M50 50H60").length).toBeCloseTo(20);
    // Implicit lineto after a moveto.
    expect(pathGeometry("M0 0 10 0 10 10").length).toBeCloseTo(20);
  });

  it("measures cubic curves", () => {
    // A straight line written as a cubic.
    expect(pathGeometry("M0 0C10 0 20 0 30 0").length).toBeCloseTo(30, 1);
    // Quarter circle of radius 10 ≈ 15.708.
    expect(pathGeometry("M10 0C10 5.523 5.523 10 0 10").length).toBeCloseTo((Math.PI * 10) / 2, 1);
  });

  it("returns bounds", () => {
    const g = pathGeometry("M47 44C43 38.5 51 34.5 47.5 27");
    expect(g.maxY).toBe(44);
    expect(g.minY).toBe(27);
    expect(g.minX).toBeGreaterThan(43);
    expect(g.maxX).toBeLessThan(51);
  });
});

describe("doodles", () => {
  it("has the ten garabatos", () => {
    expect([...DOODLE_NAMES].sort()).toEqual(["cuchara", "changuito", "espiga", "mate", "olla", "plato", "reloj", "sarten", "ticket", "verduras"].sort());
  });

  it.each(DOODLE_NAMES)("%s: every path parses to a finite length inside the 120 grid", (name) => {
    const paths = doodlePaths(name);
    expect(paths.length).toBeGreaterThan(3);
    for (const d of paths) {
      const g = pathGeometry(d);
      expect(Number.isFinite(g.length)).toBe(true);
      expect(g.length).toBeGreaterThan(5);
      expect(g.minX).toBeGreaterThanOrEqual(0);
      expect(g.maxX).toBeLessThanOrEqual(120);
      expect(g.minY).toBeGreaterThanOrEqual(0);
      expect(g.maxY).toBeLessThanOrEqual(120);
    }
  });
});
