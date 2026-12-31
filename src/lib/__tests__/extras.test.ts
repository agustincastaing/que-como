// «Otras cosas»: what can be added by hand, what survives storage and what another week keeps.

import { type CartTweaks, tweaksForNewWeek } from "../app-state";
import { decodeStoredState, EMPTY_STATE, STATE_VERSION, storedForm } from "../app-state-schema";
import { addExtra, EXTRA_NAME_MAX, EXTRA_SUGGESTIONS, EXTRAS_MAX, type Extra, extrasPhrase, inSentence, restoreExtra, suggestionsLeft, tickExtra } from "../extras";
import { fold } from "../text";

const list = (...names: string[]) =>
  names.reduce<Extra[]>((acc, n) => {
    const r = addExtra(acc, n);
    return r.status === "added" ? r.extras : acc;
  }, []);
const names = (extras: readonly Extra[] | undefined) => extras?.map((e) => e.name);
const decode = (extras: unknown) =>
  decodeStoredState(JSON.stringify({ v: STATE_VERSION, data: { ...storedForm(EMPTY_STATE), tweaks: { ...storedForm(EMPTY_STATE).tweaks, extras } } }));

describe("adding", () => {
  it("trims the name, and takes nothing for a thing", () => {
    expect(list("  papel \n higiénico ")).toEqual([{ id: "papel higienico", name: "papel higiénico", picked: false }]);
    for (const blank of ["", "   ", "\n", "\u0301"]) expect(addExtra([], blank).status).toBe("empty");
  });

  it("cuts a long name, by characters", () => {
    const [long] = list("a".repeat(EXTRA_NAME_MAX - 1) + "🧻🧻");
    expect([...long.name]).toHaveLength(EXTRA_NAME_MAX);
    expect(long.name.endsWith("🧻")).toBe(true);
  });

  it("not twice, whatever the capitals and accents", () => {
    const one = list("Café");
    for (const again of ["cafe", "CAFÉ", " Cafe\u0301 "]) expect(addExtra(one, again).status).toBe("repeated");
    expect(addExtra(one, "Café molido").status).toBe("added");
  });

  it("up to a limit; one already there is said as such", () => {
    const full = list(...Array.from({ length: EXTRAS_MAX + 5 }, (_, i) => `cosa ${i}`));
    expect(full).toHaveLength(EXTRAS_MAX);
    expect(addExtra(full, "otra").status).toBe("full");
    expect(addExtra(full, "cosa 1").status).toBe("repeated");
  });
});

it("a suggestion goes once it's on the list, also when it was typed", () => {
  expect(suggestionsLeft([])).toHaveLength(EXTRA_SUGGESTIONS.length);
  const left = suggestionsLeft(list("azucar", "PAPEL HIGIENICO", "yerba suave")).map((s) => s.id);
  expect(left).toEqual(["yerba", "pan", "cafe", "aceite", "sal", "detergente", "lavandina"]);
  for (const s of EXTRA_SUGGESTIONS) expect(s.id).toBe(fold(s.name).replace(" ", "-"));
});

it("«Deshacer» puts it back in its place, and not twice", () => {
  const all = list("Yerba", "Pan", "Sal");
  const without = all.filter((e) => e.id !== "pan");
  expect(restoreExtra(without, all[1], 1)).toEqual(all);
  expect(restoreExtra(all, all[1], 1)).toEqual(all);
  expect(names(restoreExtra([], all[2], 2))).toEqual(["Sal"]);
});

it("is said in a sentence", () => {
  expect(["Yerba", "Coca Cola", "pan"].map(inSentence)).toEqual(["yerba", "Coca Cola", "pan"]);
  const say = (...n: string[]) => extrasPhrase(n.map((name) => ({ name })));
  expect(say("yerba")).toBe("Yerba");
  expect(say("Yerba", "Lavandina", "Pan")).toBe("Yerba, lavandina y pan");
  expect(say("Yerba", "Lavandina", "Pan", "Sal", "Pilas")).toBe("Yerba, lavandina, pan y 2 más");
});

describe("storage", () => {
  it("comes back as it was", () => {
    const extras = tickExtra(list("Yerba", "Pan"), "pan", true);
    const { state, status } = decode(extras);
    expect(state.tweaks.extras).toEqual(extras);
    expect(status).toBe("ok");
  });

  it("drops what isn't a thing with a name, repeats and what is over the limit", () => {
    const { state } = decode([null, 3, "Pan", { name: 4 }, { name: "  " }, { id: "x", name: " Yerba ", picked: "yes" }, { name: "YERBA", picked: true }, { name: "Sal", picked: true }]);
    expect(state.tweaks.extras).toEqual([
      { id: "yerba", name: "Yerba", picked: false },
      { id: "sal", name: "Sal", picked: true },
    ]);
    expect(decode(Array.from({ length: 80 }, (_, i) => ({ name: `cosa ${i}` }))).state.tweaks.extras).toHaveLength(EXTRAS_MAX);
    for (const none of [undefined, null, "Yerba", {}, []]) expect(decode(none).state.tweaks).not.toHaveProperty("extras");
  });
});

it("another week: what was bought goes, what wasn't stays; none left leaves nothing behind", () => {
  const tweaks: CartTweaks = { pantry: {}, productChoice: {}, qtyOverride: {}, extras: tickExtra(list("Yerba", "Pan"), "yerba", true) };
  const start = new Date(2026, 10, 9, 12);
  expect(names(tweaksForNewWeek(tweaks, { start }).extras)).toEqual(["Pan"]);
  expect(tweaksForNewWeek({ ...tweaks, extras: tickExtra(list("Yerba"), "yerba", true) }, { start })).not.toHaveProperty("extras");
});
