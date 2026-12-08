// The budget slider's detents: one soft tick each time the value lands on a new step while dragging.

/**
 * Whether moving from `last` (the value that last ticked, or the rendered one) to `v` crosses a notch.
 * The slider can report the same value several times between two renders, and keeps reporting the end
 * value while the thumb is pushed past it: neither is a new notch.
 */
export function crossesNotch(last: number, v: number, min: number, max: number): boolean {
  const at = Math.min(max, Math.max(min, v));
  return at !== last;
}
