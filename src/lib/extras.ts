// «Otras cosas»: what the person adds by hand to the list to buy in person (yerba, lavandina), besides what the
// recipes need. Pure. The names are the person's own words: they never leave the phone, not even in the analytics.

import { fold } from "./text";

/** One thing added by hand. */
export interface Extra {
  /** The name folded (no capitals, no accents): two that read the same are the same thing. */
  id: string;
  name: string;
  /** Already in the trolley. */
  picked: boolean;
}

export const EXTRAS_MAX = 50;
export const EXTRA_NAME_MAX = 40;

/** One tap each; the ids are fixed, they are what the analytics get. */
export const EXTRA_SUGGESTIONS = [
  { id: "yerba", name: "Yerba" },
  { id: "pan", name: "Pan" },
  { id: "cafe", name: "Café" },
  { id: "azucar", name: "Azúcar" },
  { id: "aceite", name: "Aceite" },
  { id: "sal", name: "Sal" },
  { id: "papel-higienico", name: "Papel higiénico" },
  { id: "detergente", name: "Detergente" },
  { id: "lavandina", name: "Lavandina" },
] as const;
export type ExtraSuggestion = (typeof EXTRA_SUGGESTIONS)[number];

function extraFrom(raw: string, picked = false): Extra | null {
  const clean = raw.normalize("NFC").replace(/\s+/g, " ").trim();
  // By characters, so an emoji at the edge isn't cut in half.
  const name = [...clean].slice(0, EXTRA_NAME_MAX).join("").trim();
  const id = fold(name).trim();
  return id ? { id, name, picked } : null;
}

export type AddResult = { status: "added"; extras: Extra[]; added: Extra } | { status: "empty" } | { status: "repeated" } | { status: "full" };

export function addExtra(extras: readonly Extra[], raw: string): AddResult {
  const added = extraFrom(raw);
  if (!added) return { status: "empty" };
  if (extras.some((e) => e.id === added.id)) return { status: "repeated" };
  if (extras.length >= EXTRAS_MAX) return { status: "full" };
  return { status: "added", extras: [...extras, added], added };
}

export function tickExtra(extras: readonly Extra[], id: string, picked: boolean): Extra[] {
  return extras.map((e) => (e.id === id ? { ...e, picked } : e));
}

/** «Deshacer» after taking one out: back where it was, unless it was added again meanwhile. */
export function restoreExtra(extras: readonly Extra[], extra: Extra, index: number): Extra[] {
  if (extras.some((e) => e.id === extra.id) || extras.length >= EXTRAS_MAX) return [...extras];
  return [...extras.slice(0, index), extra, ...extras.slice(index)];
}

/** The tweaks with these extras; none leaves no key behind. */
export function withExtras<T extends { extras?: Extra[] }>(tweaks: T, extras: Extra[]): T {
  const { extras: _, ...rest } = tweaks;
  return (extras.length ? { ...rest, extras } : rest) as T;
}

/** For another week: what was bought goes, what wasn't stays on the list. */
export function withoutPickedExtras<T extends { extras?: Extra[] }>(tweaks: T): T {
  return withExtras(tweaks, (tweaks.extras ?? []).filter((e) => !e.picked));
}

export function suggestionsLeft(extras: readonly Extra[]): ExtraSuggestion[] {
  return EXTRA_SUGGESTIONS.filter((s) => !extras.some((e) => e.id === fold(s.name)));
}

/** From storage: anything that isn't a thing with a name goes, with the same limits as adding it. */
export function sanitizeExtras(raw: unknown): Extra[] {
  const out: Extra[] = [];
  if (!Array.isArray(raw)) return out;
  for (const item of raw as unknown[]) {
    if (out.length === EXTRAS_MAX) break;
    const { name, picked } = (item ?? {}) as { name?: unknown; picked?: unknown };
    const extra = typeof name === "string" ? extraFrom(name, picked === true) : null;
    if (extra && !out.some((e) => e.id === extra.id)) out.push(extra);
  }
  return out;
}

/** "Papel higiénico" → "papel higiénico" in the middle of a sentence; "Coca Cola" stays. */
export function inSentence(name: string): string {
  const rest = name.slice(1);
  return rest === rest.toLowerCase() ? name.toLowerCase() : name;
}

/** "Yerba, lavandina y pan"; from five on, "Yerba, lavandina, pan y 2 más". */
export function extrasPhrase(extras: readonly Pick<Extra, "name">[]): string {
  const names = extras.map((e) => inSentence(e.name));
  const shown = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} más`] : names;
  const text = shown.length > 1 ? `${shown.slice(0, -1).join(", ")} y ${shown[shown.length - 1]}` : (shown[0] ?? "");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
