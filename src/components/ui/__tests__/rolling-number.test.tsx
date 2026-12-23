// The rolling figure: digits keep their column from the right (so "$ 9.990" → "$ 10.200" rolls the
// columns it shares instead of shuffling them), and VoiceOver reads the figure, never the columns.

import { act } from "react";
import { createRoot } from "test-renderer";
import { headroom, RollingNumber, rollSlots, rollStep } from "@/components/ui/RollingNumber";

jest.mock("react-native-worklets", () => ({}));
jest.mock("react-native-reanimated", () => require("../../../../jest/reanimated-mock"));

it("keys every character from the units leftwards and tells digits from the rest", () => {
  expect(rollSlots("$ 9.990")).toEqual([
    { key: "i6", char: "$", digit: null },
    { key: "i5", char: " ", digit: null },
    { key: "i4", char: "9", digit: 9 },
    { key: "i3", char: ".", digit: null },
    { key: "i2", char: "9", digit: 9 },
    { key: "i1", char: "9", digit: 9 },
    { key: "i0", char: "0", digit: 0 },
  ]);
});

it("a figure that gains a digit keeps the columns it already had", () => {
  const before = rollSlots("$ 9.990").filter((x) => x.digit !== null).map((x) => x.key);
  const after = rollSlots("$ 10.200").filter((x) => x.digit !== null).map((x) => x.key);
  expect(after).toEqual(["i5", ...before]);
  // The thousands separator stays where it was.
  expect(rollSlots("$ 10.200").find((x) => x.char === ".")?.key).toBe("i3");
});

it("half a portion adds a decimal column and leaves the units where they were", () => {
  expect(rollSlots("2").map((x) => x.key)).toEqual(["i0"]);
  expect(rollSlots("2,5").map((x) => x.key)).toEqual(["i0", "c", "d0"]);
  expect(rollSlots("12,5").map((x) => x.key)).toEqual(["i1", "i0", "c", "d0"]);
});

it("a digit rolls the short way round", () => {
  expect(rollStep(9, 0)).toBe(1);
  expect(rollStep(0, 9)).toBe(-1);
  expect(rollStep(2, 8)).toBe(-4);
  expect(rollStep(3, 3)).toBe(0);
  expect(rollStep(0, 5)).toBe(-5);
});

it("a figure on a line as tall as its type is drawn on the natural line, so iOS doesn't cut its top", () => {
  // Hanken Grotesk: 1.0 above the baseline, 0.303 below.
  expect(headroom("priceXl")).toEqual({ lineHeight: 94, lift: 22 });
  expect(headroom("priceXl", { fontSize: 50, lineHeight: 50 })).toEqual({ lineHeight: 66, lift: 16 });
  // The rest of the scale has room already: untouched.
  for (const v of ["titleLg", "figure", "bodySm", "body"] as const) expect(headroom(v)).toBeNull();
});

it("renders the plain figure until it knows the line height, then one column per digit", async () => {
  const root = createRoot();
  await act(async () => root.render(<RollingNumber text="$ 52.380" accessibilityLabel="Total $ 52.380" />));
  const box = root.container.queryAll((n) => n.props.accessibilityLabel === "Total $ 52.380")[0];
  expect(box.props.accessible).toBe(true);

  const sizer = root.container.queryAll((n) => typeof n.props.onLayout === "function")[0];
  await act(async () => sizer.props.onLayout({ nativeEvent: { layout: { height: 40, width: 22 } } }));
  // Five digits → five clipped columns of 40pt, hidden from VoiceOver.
  const columns = root.container.queryAll((n) => n.props.importantForAccessibility === "no-hide-descendants");
  expect(columns).toHaveLength(5);
  await act(async () => root.unmount());
});
