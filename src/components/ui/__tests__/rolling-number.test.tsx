// The rolling figure: digits keep their column from the right (so "$ 9.990" → "$ 10.200" rolls the
// columns it shares instead of shuffling them), and VoiceOver reads the figure, never the columns.

import { act } from "react";
import { StyleSheet, type TextStyle, type ViewStyle } from "react-native";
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

it("a figure on a line as tall as its type is drawn on a taller one, so iOS doesn't cut its top", () => {
  expect(headroom("priceXl")).toEqual({ lineHeight: 81, lift: 9 });
  expect(headroom("priceXl", { fontSize: 48, lineHeight: 48 })).toEqual({ lineHeight: 54, lift: 6 });
  // The rest of the scale has room already: untouched.
  for (const v of ["titleLg", "figure", "bodySm", "body"] as const) expect(headroom(v)).toBeNull();
});

it("the taller line moves nothing: the row gives it back on top of the margin its caller set", async () => {
  jest.spyOn(require("react-native"), "useWindowDimensions").mockReturnValue({ width: 400, height: 800, scale: 3, fontScale: 1 });
  const root = createRoot();
  await act(async () => root.render(<RollingNumber v="priceXl" text="$ 2" containerStyle={{ marginTop: 20 }} />));
  const row = root.container.queryAll((n) => n.props.accessibilityLabel === "$ 2")[0];
  expect(StyleSheet.flatten(row.props.style as ViewStyle)).toMatchObject({ marginTop: 20 - 9 });
  const sizer = root.container.queryAll((n) => typeof n.props.onLayout === "function")[0];
  expect(StyleSheet.flatten(sizer.props.style as TextStyle)).toMatchObject({ fontSize: 72, lineHeight: 81 });
  await act(async () => root.unmount());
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
