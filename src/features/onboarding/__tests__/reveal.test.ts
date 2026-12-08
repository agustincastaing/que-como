// A field that takes the keyboard goes to the top of what's visible, never past the end of the step.

import { FIELD_GAP, fieldOffset } from "../reveal";

it("puts the field just under the top, with room for its results", () => {
  // The bank search under the question (y 260), a long list under it.
  expect(fieldOffset(260, 400, 1400)).toBe(260 - FIELD_GAP);
});

it("doesn't scroll above the start for a field near the top", () => {
  expect(fieldOffset(8, 400, 1400)).toBe(0);
});

it("stops at the end: a field at the end of the step (the postal code) lands as low as it can", () => {
  expect(fieldOffset(900, 400, 1000)).toBe(600);
});

it("a list that shrank while typing can't leave the screen blank", () => {
  // "gal" leaves one bank: the content is now shorter than the visible area.
  expect(fieldOffset(260, 400, 380)).toBe(0);
});
