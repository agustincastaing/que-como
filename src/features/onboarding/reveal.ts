// Where a step scrolls when one of its fields takes the keyboard (search in "pago" and "no comen", postal code).

/** Room kept above the focused field, so it doesn't sit flush against the header. */
export const FIELD_GAP = 16;

/**
 * The offset that puts a field (its top at `fieldY` in the content) just under the top of what's visible: the field
 * and the first results under it fit above the keyboard. Never past the end of the content: a field at the end (the
 * postal code) lands as low as the step allows, and a list that shrank while typing can't leave the screen blank.
 */
export function fieldOffset(fieldY: number, viewHeight: number, contentHeight: number) {
  const max = Math.max(0, contentHeight - viewHeight);
  return Math.min(Math.max(0, fieldY - FIELD_GAP), max);
}
