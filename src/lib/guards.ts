// Type guards for untrusted input: stored state, the promos feed, store answers.
// Pure. Each narrows `unknown` so decoders don't need `as`.

import { ISO_DAY } from "./calendar";

/** A plain object (not null, not an array). */
export const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** A string `Date.parse` can read (an ISO timestamp or day). */
export const isDateString = (x: unknown): x is string => typeof x === "string" && !Number.isNaN(Date.parse(x));

/** A real "YYYY-MM-DD" day. */
export const isIsoDay = (x: unknown): x is string => typeof x === "string" && ISO_DAY.test(x) && !Number.isNaN(Date.parse(x));

/** A guard for one of a fixed list of strings: `oneOf(KINDS)(raw.kind)`. */
export const oneOf =
  <T extends string>(list: readonly T[]) =>
  (x: unknown): x is T =>
    typeof x === "string" && (list as readonly string[]).includes(x);

/** The items of `raw` that pass `ok`, without repeats; [] when `raw` isn't an array. */
export const listOf = <T>(raw: unknown, ok: (x: unknown) => x is T): T[] => (Array.isArray(raw) ? [...new Set(raw.filter(ok))] : []);

/** `v` when it's an array, [] otherwise (items still unchecked). */
export const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
