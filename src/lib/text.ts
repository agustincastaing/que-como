// Text folding for search and slugs, and a short hash. Pure.

/** Lowercase, without accents: "Ñoquis" → "noquis". For comparing, never for showing. */
export const fold = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** "Pechuga de Pollo (x kg)" → "pechuga-de-pollo-x-kg". */
export const slugify = (t: string) =>
  fold(t)
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");

/** FNV-1a (32 bit) of a string, in base 36: a short stable fingerprint, not a secure hash. */
export function hash36(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}
