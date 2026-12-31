import AsyncStorage from "@react-native-async-storage/async-storage";
import { sanitizeDraft } from "@/features/onboarding/draft";
import {
  getState,
  hasRecoveredProfile,
  hydrateAppState,
  loadStoredState,
  markShopped,
  mirrorSum,
  resetAppStateForTests,
  setState,
  takeRecoveredProfile,
  tweaksForNewWeek,
  type AppState,
} from "@/lib/app-state";
import { decodeStoredState, EMPTY_STATE, HISTORY_MAX, migrate, STATE_VERSION, storedForm } from "@/lib/app-state-schema";
import { todayIso } from "@/lib/calendar";
import { BACKUP_PREFIX } from "@/lib/storage";
import { catalog, ingredientsById, recipes, recipesById } from "@/lib/catalog";
import { estimateCart, generatePlan } from "@/lib/planner";
import type { CapUsage, UserWallet } from "@/lib/promos/types";
import type { Profile } from "@/lib/types";

const KEY = "que-como:state";
const LEGACY_KEY = "que-como:v1";

// A v1 payload as the TestFlight builds wrote it: JSON.stringify(AppState), no version.
// Built from the current types and defaults, so it moves with them.
const profile: Profile = {
  adults: 2,
  kids: 1,
  budgetWeekly: 45000,
  diet: "omnivoro",
  avoidAllergens: ["gluten"],
  dislikedProteins: ["cerdo"],
  dislikedIngredients: [],
  time: "normal",
  meals: ["almuerzo", "cena"],
  days: 5,
  leftovers: true,
  store: "carrefour",
  postalCode: "1414",
  cheapest: false,
};
const plan = generatePlan(profile, catalog, { seed: 42, startDate: new Date(2026, 9, 26) });
const firstIng = [...catalog.ingredients.keys()][0];
const v1 = {
  profile,
  plan,
  store: "carrefour" as const,
  tweaks: { haveAtHome: [firstIng], productChoice: { [`carrefour:${firstIng}`]: "12345" }, qtyOverride: { [firstIng]: 500 } },
};

/** v1 as this bundle reads it: v3 added `history`, v4 turned `haveAtHome` into the pantry (from the day it's read). */
const asNow = (data: typeof v1, today = todayIso()): AppState => {
  const { haveAtHome, ...tweaks } = data.tweaks;
  return { ...data, tweaks: { ...tweaks, pantry: Object.fromEntries(haveAtHome.map((id) => [id, { since: today }])) }, history: [], wallet: null, capUsage: [] };
};
const v1Now = asNow(v1);

async function backups() {
  const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(BACKUP_PREFIX)).sort();
  return Promise.all(keys.map(async (k) => JSON.parse((await AsyncStorage.getItem(k))!) as { from: string; reason: string; raw: string }));
}

async function launchWith(entries: Record<string, string>) {
  for (const [k, v] of Object.entries(entries)) await AsyncStorage.setItem(k, v);
  await hydrateAppState();
  return getState();
}

beforeEach(async () => {
  resetAppStateForTests();
  await AsyncStorage.clear();
  jest.spyOn(console, "warn").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

describe("v1 → current", () => {
  it("migrates a real-looking v1 payload unchanged and writes the versioned key", async () => {
    // The fixture covers leftover slots (stored with 0 portions).
    expect(plan.meals.some((m) => m.fromLeftovers && m.portions === 0)).toBe(true);
    const raw = JSON.stringify(v1);
    const state = await launchWith({ [LEGACY_KEY]: raw });
    expect(state).toEqual(v1Now);
    const stored = JSON.parse((await AsyncStorage.getItem(KEY))!);
    expect(stored.v).toBe(STATE_VERSION);
    expect(stored.data).toEqual(storedForm(v1Now));
    // Written with the `haveAtHome` older bundles read.
    expect(stored.data.tweaks.haveAtHome).toEqual(v1.tweaks.haveAtHome);
    // Mirrored for a rollback to a pre-versioning bundle (which ignores `history` and `pantry`); the envelope keeps only its checksum.
    const legacy = (await AsyncStorage.getItem(LEGACY_KEY))!;
    expect(JSON.parse(legacy)).toEqual(storedForm(v1Now));
    expect(stored.mirror).toBeUndefined();
    expect(stored.mirrorSum).toBe(mirrorSum(legacy));
    expect(await backups()).toHaveLength(0);
    expect(hasRecoveredProfile()).toBe(false);
  });

  it("migrates a v1 payload without the optional fields (no postal code, no cheapest)", async () => {
    const { postalCode: _p, cheapest: _c, ...bare } = profile;
    const state = await launchWith({ [LEGACY_KEY]: JSON.stringify({ ...v1, profile: bare }) });
    expect(state.profile).toEqual({ ...bare });
    expect(state.plan).toEqual(plan);
  });

  it("prefers the versioned key over the legacy one", async () => {
    const newer = { ...v1, store: "dia" as const };
    const state = await launchWith({ [KEY]: JSON.stringify({ v: 2, data: newer }), [LEGACY_KEY]: JSON.stringify(v1) });
    expect(state.store).toBe("dia");
  });

  it("keeps mirroring writes to the legacy key, so a rollback sees current data", async () => {
    await hydrateAppState();
    setState({ ...v1Now, store: "dia" });
    await new Promise((r) => setTimeout(r, 200)); // persist() is debounced
    expect(JSON.parse((await AsyncStorage.getItem(LEGACY_KEY))!).store).toBe("dia");
  });

  it("prefers the legacy key when a rolled-back bundle wrote it after us", async () => {
    const ours = JSON.stringify(v1);
    const rolledBack = JSON.stringify({ ...v1, store: "dia" });
    const state = await launchWith({ [KEY]: JSON.stringify({ v: 2, data: v1, mirror: ours }), [LEGACY_KEY]: rolledBack });
    expect(state.store).toBe("dia");
    const stored = JSON.parse((await AsyncStorage.getItem(KEY))!);
    expect(stored.data.store).toBe("dia");
    expect(stored.mirrorSum).toBe(mirrorSum((await AsyncStorage.getItem(LEGACY_KEY))!));
  });

  it("tells a rolled-back write from ours by the checksum alone", async () => {
    const ours = JSON.stringify(v1);
    const sum = mirrorSum(ours);
    expect((await launchWith({ [KEY]: JSON.stringify({ v: 2, data: { ...v1, store: "jumbo" }, mirrorSum: sum }), [LEGACY_KEY]: ours })).store).toBe("jumbo");
    resetAppStateForTests();
    const rolledBack = JSON.stringify({ ...v1, store: "dia" });
    expect((await launchWith({ [KEY]: JSON.stringify({ v: 2, data: v1, mirrorSum: sum }), [LEGACY_KEY]: rolledBack })).store).toBe("dia");
  });

  it("round-trips what setState writes", async () => {
    await hydrateAppState();
    setState(v1Now);
    await new Promise((r) => setTimeout(r, 200)); // persist() is debounced
    const result = decodeStoredState((await AsyncStorage.getItem(KEY))!);
    expect(result).toMatchObject({ status: "ok", backup: false, rewrite: false });
    expect(result.state).toEqual(v1Now);
  });

  it("migrate() runs the chain and refuses bad versions", () => {
    expect(migrate(1, { a: 1 })).toEqual({ a: 1, history: [], wallet: null, capUsage: [] });
    expect(migrate(3, { tweaks: { haveAtHome: ["arroz"] } })).toEqual({ tweaks: { haveAtHome: ["arroz"], pantry: { arroz: { since: todayIso() } } }, wallet: null, capUsage: [] });
    expect(migrate(STATE_VERSION, { a: 1 })).toEqual({ a: 1 });
    expect(() => migrate(0, {})).toThrow();
    expect(() => migrate(1.5, {})).toThrow();
  });
});

describe("v2 → v3 (history)", () => {
  const lastWeek = generatePlan(profile, catalog, { seed: 7, startDate: new Date(2026, 9, 19) });
  const twoAgo = generatePlan(profile, catalog, { seed: 8, startDate: new Date(2026, 9, 12) });

  it("adds an empty history to a v2 payload and rewrites it as v3", async () => {
    const state = await launchWith({ [KEY]: JSON.stringify({ v: 2, data: v1, mirror: JSON.stringify(v1) }), [LEGACY_KEY]: JSON.stringify(v1) });
    expect(state).toEqual(v1Now);
    const stored = JSON.parse((await AsyncStorage.getItem(KEY))!);
    expect(stored.v).toBe(STATE_VERSION);
    expect(stored.data.history).toEqual([]);
    expect(await backups()).toHaveLength(0);
  });

  it("keeps a history the legacy mirror already carries (written by a v3 bundle)", () => {
    expect(migrate(1, { ...v1, history: [lastWeek] })).toEqual(storedForm({ ...v1Now, history: [lastWeek] }));
    const { state, status } = decodeStoredState(JSON.stringify({ ...v1, history: [lastWeek] }), { legacy: true });
    expect(status).toBe("migrated");
    expect(state.history).toEqual([lastWeek]);
  });

  it("round-trips the history", async () => {
    await hydrateAppState();
    setState({ ...v1Now, history: [lastWeek, twoAgo] });
    await new Promise((r) => setTimeout(r, 200)); // persist() is debounced
    const result = decodeStoredState((await AsyncStorage.getItem(KEY))!);
    expect(result).toMatchObject({ status: "ok", rewrite: false });
    expect(result.state.history).toEqual([lastWeek, twoAgo]);
  });

  it("drops unknown recipes, unsafe dishes, empty, repeated and extra weeks, without a backup", () => {
    const gluten = recipes.find((r) => r.allergens.includes("gluten") && r.diets.includes("omnivoro"))!;
    const dirty = { ...lastWeek, meals: [...lastWeek.meals, { day: 0, meal: "cena", recipeId: "receta-vieja", portions: 2 }, { day: 1, meal: "cena", recipeId: gluten.id, portions: 2 }] };
    const empty = { ...twoAgo, id: "plan-vacio", meals: [{ day: 0, meal: "cena", recipeId: "nada", portions: 2 }] };
    const many = Array.from({ length: 12 }, (_, i) => ({ ...twoAgo, id: `plan-${i}` }));
    const r = decodeStoredState(JSON.stringify({ v: 3, data: { ...v1, history: [dirty, "x", null, empty, lastWeek, ...many] } }));
    expect(r.state.history[0]).toEqual(lastWeek);
    expect(r.state.history.map((p) => p.id)).toEqual([lastWeek.id, ...many.slice(0, HISTORY_MAX - 1).map((p) => p.id)]);
    expect(r.backup).toBe(false);
    expect(r.rewrite).toBe(true);
    expect(decodeStoredState(JSON.stringify({ v: 3, data: { ...v1, history: "x" } })).state.history).toEqual([]);
  });

  it("everything a v2 bundle reads after a rollback is still written as it was", () => {
    // A v2 bundle takes the "future" path with newer data and its sanitizer ignores `history` and `pantry`.
    expect(storedForm({ ...v1Now, history: [lastWeek] })).toMatchObject(v1);
  });
});

describe("corrupted storage", () => {
  it("backs up unparseable JSON, starts empty and doesn't overwrite it", async () => {
    const raw = '{"v":2,"data":{"profile":{"adul';
    const state = await launchWith({ [KEY]: raw });
    expect(state).toEqual(EMPTY_STATE);
    expect(await AsyncStorage.getItem(KEY)).toBe(raw);
    const [b] = await backups();
    expect(b).toMatchObject({ from: KEY, reason: "json", raw });
  });

  it("backs up a corrupt legacy value too", async () => {
    await launchWith({ [LEGACY_KEY]: "not json" });
    expect(await backups()).toEqual([expect.objectContaining({ from: LEGACY_KEY, raw: "not json" })]);
  });

  it("treats a value without the envelope as corrupt", async () => {
    for (const raw of ["[1,2,3]", "null", '"hola"', JSON.stringify(v1)]) {
      expect(decodeStoredState(raw)).toMatchObject({ status: "corrupt", backup: true, rewrite: false });
    }
  });

  it("doesn't pile up identical backups, and keeps at most three", async () => {
    await launchWith({ [KEY]: "x" });
    resetAppStateForTests();
    await launchWith({ [KEY]: "x" });
    expect(await backups()).toHaveLength(1);
    for (const raw of ["y", "z", "w"]) {
      resetAppStateForTests();
      await new Promise((r) => setTimeout(r, 2)); // distinct timestamps
      await launchWith({ [KEY]: raw });
    }
    expect((await backups()).map((b) => b.raw)).toEqual(["y", "z", "w"]);
  });

  it("a truncated current key falls back to its legacy mirror (written in the same multiSet)", async () => {
    const data = storedForm(v1Now);
    const bare = JSON.stringify(data);
    const full = JSON.stringify({ v: STATE_VERSION, data, mirror: bare });
    const state = await launchWith({ [KEY]: full.slice(0, -10), [LEGACY_KEY]: bare });
    expect(state.profile).toEqual(v1Now.profile);
    expect(state.plan).toEqual(v1Now.plan);
    // The unreadable value was kept, then replaced by the good copy.
    expect(await backups()).toEqual([expect.objectContaining({ from: KEY, raw: full.slice(0, -10) })]);
    expect(JSON.parse((await AsyncStorage.getItem(KEY))!).data).toEqual(storedForm(state));
  });

  it("a write that fails is tried again instead of being dropped", async () => {
    await launchWith({});
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
    try {
      const spy = jest.spyOn(AsyncStorage, "multiSet").mockRejectedValueOnce(new Error("disk full"));
      jest.spyOn(console, "error").mockImplementation(() => {});
      // The storage mock is shared by the whole file: count from here.
      const calls = spy.mock.calls.length;
      setState({ store: "dia" });
      await jest.advanceTimersByTimeAsync(200);
      expect(spy.mock.calls.length - calls).toBe(1);
      await jest.advanceTimersByTimeAsync(1100);
      expect(spy.mock.calls.length - calls).toBe(2);
      expect(JSON.parse((await AsyncStorage.getItem(KEY))!).data.store).toBe("dia");
    } finally {
      jest.useRealTimers();
    }
  });

  it("reads state from a newer bundle (after a rollback) without rewriting it", async () => {
    const raw = JSON.stringify({ v: STATE_VERSION + 1, data: { ...storedForm(v1Now), somethingNew: { a: 1 } } });
    const state = await launchWith({ [KEY]: raw });
    expect(state).toEqual(v1Now);
    expect(await AsyncStorage.getItem(KEY)).toBe(raw);
    expect(await backups()).toEqual([expect.objectContaining({ reason: `v${STATE_VERSION + 1}`, raw })]);
  });
});

describe("unknown ids", () => {
  it("drops an unknown allergen and sends the person back to onboarding with the rest pre-filled", async () => {
    const raw = JSON.stringify({ v: 2, data: { ...v1, profile: { ...profile, avoidAllergens: ["gluten", "apio"] } } });
    const state = await launchWith({ [KEY]: raw });
    expect(state.profile).toBeNull();
    expect(state.plan).toBeNull();
    expect(hasRecoveredProfile()).toBe(true);
    expect(await backups()).toEqual([expect.objectContaining({ reason: "sanitize", raw })]);
    const recovered = takeRecoveredProfile();
    expect(recovered).toMatchObject({ adults: 2, kids: 1, avoidAllergens: ["gluten"], diet: "omnivoro", store: "carrefour" });
    expect(hasRecoveredProfile()).toBe(false);
  });

  it("a dropped profile whose store was lost doesn't come back with our default as their pick", async () => {
    const raw = JSON.stringify({ v: 2, data: { ...v1, profile: { ...profile, days: undefined, store: "lidl" } } });
    await launchWith({ [KEY]: raw });
    expect(takeRecoveredProfile()).not.toHaveProperty("store");
  });

  it("drops unknown proteins, ingredients, stores and recipes but keeps the profile", async () => {
    const meals = [...plan.meals, { day: 0, meal: "cena", recipeId: "receta-que-ya-no-existe", portions: 3 }];
    const raw = JSON.stringify({
      v: 2,
      data: {
        ...v1,
        store: "lidl",
        profile: { ...profile, dislikedProteins: ["cerdo", "dinosaurio"], dislikedIngredients: [firstIng, "ingrediente-viejo"], store: "lidl" },
        plan: { ...plan, meals },
        tweaks: {
          haveAtHome: [firstIng, "ingrediente-viejo"],
          productChoice: { [`carrefour:${firstIng}`]: "12345", "lidl:arroz": "1", [`carrefour:ingrediente-viejo`]: "2" },
          qtyOverride: { [firstIng]: 500, "ingrediente-viejo": 3 },
        },
      },
    });
    const state = await launchWith({ [KEY]: raw });
    expect(state.profile).toEqual({ ...profile, dislikedProteins: ["cerdo"], dislikedIngredients: [firstIng], store: "coto" });
    expect(state.store).toBe("coto");
    expect(state.plan?.meals).toEqual(plan.meals);
    expect(state.tweaks).toEqual(v1Now.tweaks);
    // A meal was dropped: keep the original.
    expect(await backups()).toHaveLength(1);
    // And the cleaned state replaces it.
    expect(JSON.parse((await AsyncStorage.getItem(KEY))!).data).toEqual(storedForm(state));
  });

  it("drops meals the household can't eat (a recipe that gained an allergen)", () => {
    const gluten = recipes.find((r) => r.allergens.includes("gluten") && r.diets.includes("omnivoro"))!;
    const safe = recipes.find((r) => !r.allergens.includes("gluten") && r.diets.includes("omnivoro"))!;
    const data = { ...v1, plan: { ...plan, meals: [{ day: 0, meal: "cena", recipeId: gluten.id, portions: 3 }, { day: 1, meal: "cena", recipeId: safe.id, portions: 3 }] } };
    const r = decodeStoredState(JSON.stringify({ v: 2, data }));
    // The slot isn't left empty: it gets a dish the household can eat (and the week screen says so).
    expect(r.state.plan?.meals.map((m) => m.day)).toEqual([0, 1]);
    const refill = recipesById.get(r.state.plan!.meals[0].recipeId)!;
    expect(refill.id).not.toBe(gluten.id);
    expect(refill.allergens).not.toContain("gluten");
    expect(r.state.plan!.meals[0].portions).toBe(3);
    expect(r.state.plan!.meals[1].recipeId).toBe(safe.id);
    expect(r.refilledMeals).toBe(1);
    expect(r.backup).toBe(true);
  });

  it("a leftovers lunch follows the dinner that replaced its dish", () => {
    const gluten = recipes.find((r) => r.allergens.includes("gluten") && r.diets.includes("omnivoro") && r.mealTypes.includes("cena"))!;
    const meals = [
      { day: 0, meal: "cena", recipeId: gluten.id, portions: 6 },
      { day: 1, meal: "almuerzo", recipeId: gluten.id, portions: 0, fromLeftovers: true },
    ];
    const { state } = decodeStoredState(JSON.stringify({ v: 2, data: { ...v1, plan: { ...plan, meals } } }));
    const [dinner, lunch] = state.plan!.meals;
    expect(dinner).toMatchObject({ day: 0, meal: "cena", portions: 6 });
    expect(lunch).toEqual({ day: 1, meal: "almuerzo", recipeId: dinner.recipeId, portions: 0, fromLeftovers: true });
  });

  it("keeps the hand-picked mark and ignores anything but true", () => {
    const [a, b] = plan.meals;
    const data = { ...v1, plan: { ...plan, meals: [{ ...a, picked: true }, { ...b, picked: "yes" }] } };
    const { state } = decodeStoredState(JSON.stringify({ v: 2, data }));
    expect(state.plan?.meals[0].picked).toBe(true);
    expect(state.plan?.meals[1]).not.toHaveProperty("picked");
  });

  it("a week whose every dish had to go is planned again, slot by slot", () => {
    const data = { ...v1, plan: { ...plan, meals: [{ day: 0, meal: "cena", recipeId: "nada", portions: 3 }] } };
    const r = decodeStoredState(JSON.stringify({ v: 2, data }));
    expect(r.state.plan?.meals).toHaveLength(1);
    expect(recipesById.has(r.state.plan!.meals[0].recipeId)).toBe(true);
    expect(r.state.profile).toEqual(profile);
    expect(r.backup).toBe(true);
  });

  it("drops a plan with no meal it can keep or fill (bad shapes)", () => {
    const data = { ...v1, plan: { ...plan, meals: [{ day: "lunes", meal: "cena", recipeId: "nada", portions: 3 }] } };
    const r = decodeStoredState(JSON.stringify({ v: 2, data }));
    expect(r.state.plan).toBeNull();
    expect(r.state.profile).toEqual(profile);
  });

  it("keeps an empty week when nothing in the catalog fits the household (the week screen explains it)", () => {
    const every: Profile = { ...profile, diet: "vegano", avoidAllergens: ["gluten", "soja", "mani", "frutos_secos", "sesamo"], dislikedProteins: ["legumbres", "tofu", "ninguna"] };
    const data = { ...v1, profile: every, plan: { ...plan, meals: [] } };
    const r = decodeStoredState(JSON.stringify({ v: 2, data }));
    expect(r.state.profile).toEqual(every);
    expect(r.state.plan?.meals).toEqual([]);
  });
});

describe("missing fields and bad types", () => {
  it("drops a profile missing a required field", () => {
    for (const field of ["adults", "diet", "avoidAllergens", "meals", "days", "budgetWeekly"] as const) {
      const { [field]: _gone, ...rest } = profile;
      const r = decodeStoredState(JSON.stringify({ v: 2, data: { ...v1, profile: rest } }));
      expect(r.state.profile).toBeNull();
      expect(r.recovered).toBeDefined();
    }
  });

  it("fills optional fields with defaults", () => {
    const { kids: _k, time: _t, dislikedProteins: _d, dislikedIngredients: _i, leftovers: _l, store: _s, ...rest } = profile;
    const { state } = decodeStoredState(JSON.stringify({ v: 2, data: { ...v1, profile: rest } }));
    expect(state.profile).toMatchObject({ kids: 0, time: "normal", dislikedProteins: [], dislikedIngredients: [], leftovers: false, store: "coto" });
  });

  it("treats wrong types as invalid, never as a guess", () => {
    const bad = { ...profile, adults: "2", avoidAllergens: "gluten" };
    expect(decodeStoredState(JSON.stringify({ v: 2, data: { ...v1, profile: bad } })).state.profile).toBeNull();
    const odd = { ...profile, kids: -1, days: 12.4, postalCode: "abc", leftovers: "si", cheapest: 1, time: "eterno" };
    const { state } = decodeStoredState(JSON.stringify({ v: 2, data: { ...v1, profile: odd } }));
    expect(state.profile).toEqual({ ...profile, kids: 0, days: 7, postalCode: undefined, leftovers: false, cheapest: undefined, time: "normal" });
  });

  it("coerces bad tweaks and plan fields", () => {
    const data = {
      ...v1,
      tweaks: { haveAtHome: "arroz", productChoice: [1], qtyOverride: { [firstIng]: -5 } },
      plan: { ...plan, seed: "x", meals: [...plan.meals, { day: "lunes" }, null, { ...plan.meals[0], portions: -1 }] },
    };
    const { state } = decodeStoredState(JSON.stringify({ v: 2, data }));
    expect(state.tweaks).toEqual({ pantry: {}, productChoice: {}, qtyOverride: {} });
    expect(state.plan?.seed).toBe(1);
    expect(state.plan?.meals).toEqual(plan.meals);
  });

  it("survives a state that is not an object at all", () => {
    for (const data of [null, 3, "x", []]) expect(decodeStoredState(JSON.stringify({ v: 2, data })).state).toEqual(EMPTY_STATE);
  });

  it("an empty install reads as empty", async () => {
    expect(await loadStoredState()).toBeNull();
    await hydrateAppState();
    expect(getState()).toEqual(EMPTY_STATE);
  });
});

describe("onboarding draft", () => {
  it("keeps valid answers and drops the rest", () => {
    const d = sanitizeDraft({ adults: 3, diet: "vegano", avoidAllergens: ["mani", "apio"], meals: "cena", postalCode: "14a14", haveAtHome: [firstIng, 7], seed: "s", budgetTouched: 1 });
    expect(d).toMatchObject({ adults: 3, diet: "vegano", avoidAllergens: ["mani"], meals: ["cena"], postalCode: "1414", haveAtHome: [firstIng], budgetTouched: false });
    expect(typeof d.seed).toBe("number");
    expect(sanitizeDraft("basura")).toMatchObject({ adults: 2, diet: "omnivoro" });
  });
});

describe("v3 → v4 (pantry)", () => {
  const today = () => todayIso();
  // `arroz` is the one the tests tick by hand: never the covered or the partial line.
  const lastWeek = generatePlan(profile, catalog, { seed: 7, startDate: new Date(2026, 9, 19) });
  const needs = new Map(estimateCart(plan, catalog).map((l) => [l.ingredientId, l.needed]));
  const [covered, partial] = [...needs.entries()].filter(([id, n]) => id !== "arroz" && ingredientsById.get(id)!.pack.size * 0.5 < n).map(([id]) => id);
  const unused = [...catalog.ingredients.keys()].find((id) => !needs.has(id) && id !== firstIng)!;
  const enough = firstIng;

  it("turns `haveAtHome` into pantry entries without an amount, from today, and rewrites as v4", async () => {
    const v3 = { ...v1, history: [lastWeek], tweaks: { ...v1.tweaks, haveAtHome: [firstIng, "arroz", "ingrediente-viejo"] } };
    const state = await launchWith({ [KEY]: JSON.stringify({ v: 3, data: v3, mirror: JSON.stringify(v3) }), [LEGACY_KEY]: JSON.stringify(v3) });
    expect(state.tweaks.pantry).toEqual({ [firstIng]: { since: today() }, arroz: { since: today() } });
    expect(state.history).toEqual([lastWeek]);
    const stored = JSON.parse((await AsyncStorage.getItem(KEY))!);
    expect(stored.v).toBe(STATE_VERSION);
    expect(stored.data.tweaks.haveAtHome).toEqual([firstIng, "arroz"]);
    expect(await backups()).toHaveLength(0);
  });

  it("sanitizes the pantry: unknown ids and bad amounts out, a bad date becomes today", () => {
    const pantry = {
      arroz: { qty: 700, since: "2026-10-19" },
      leche: { since: "ayer" },
      fideos: { since: "2026-10-19" },
      huevos: { qty: -2, since: "2026-10-19" },
      papa: { qty: "1kg", since: "2026-10-19" },
      "ingrediente-viejo": { since: "2026-10-19" },
      cebolla: "si",
    };
    const { state, rewrite } = decodeStoredState(JSON.stringify({ v: 4, data: { ...v1Now, tweaks: { ...v1Now.tweaks, pantry } } }));
    expect(state.tweaks.pantry).toEqual({ arroz: { qty: 700, since: "2026-10-19" }, leche: { since: today() } });
    expect(rewrite).toBe(true);
    expect(decodeStoredState(JSON.stringify({ v: 4, data: { ...v1Now, tweaks: { ...v1Now.tweaks, pantry: [1] } } })).state.tweaks.pantry).toEqual({});
  });

  it("writes a `haveAtHome` an older bundle can use: no amount, or an amount that covers the week; never a partial one", () => {
    const pantry = {
      [enough]: { since: "2026-10-26" },
      [covered]: { qty: needs.get(covered)! + 10, since: "2026-10-26" },
      [partial]: { qty: Math.round(needs.get(partial)! / 3), since: "2026-10-26" },
      [unused]: { qty: 300, since: "2026-10-26" },
    };
    const st = { ...v1Now, tweaks: { ...v1Now.tweaks, pantry } };
    expect(new Set(storedForm(st).tweaks.haveAtHome)).toEqual(new Set([enough, covered]));
    // Reading it back is clean: no rewrite on every launch.
    expect(decodeStoredState(JSON.stringify({ v: STATE_VERSION, data: storedForm(st) }))).toMatchObject({ status: "ok", rewrite: false });
  });

  describe("rollback round-trip", () => {
    const pantry = {
      [enough]: { since: "2026-10-26" },
      [covered]: { qty: needs.get(covered)! + 10, since: "2026-10-26" },
      [partial]: { qty: Math.round(needs.get(partial)! / 3), since: "2026-10-26" },
      [unused]: { qty: 300, since: "2026-10-26" },
    };
    const ours = { ...v1Now, tweaks: { ...v1Now.tweaks, pantry } };

    async function written() {
      await hydrateAppState();
      setState(ours);
      await new Promise((r) => setTimeout(r, 200)); // persist() is debounced
      const stored = JSON.parse((await AsyncStorage.getItem(KEY))!) as { v: number; data: ReturnType<typeof storedForm> };
      return { ...stored, mirror: (await AsyncStorage.getItem(LEGACY_KEY))! };
    }

    it("a v3 bundle rewrites the state without the pantry: its ticks count, partial amounts are lost", async () => {
      const { data } = await written();
      // What a v3 bundle's sanitizer reads (and writes back): `haveAtHome`, no `pantry`. Meanwhile
      // the person unticked the covered line and ticked arroz.
      const { pantry: _p, haveAtHome, ...rest } = data.tweaks;
      expect(new Set(haveAtHome)).toEqual(new Set([enough, covered]));
      const v3 = { ...data, tweaks: { ...rest, haveAtHome: [enough, "arroz"] } };
      resetAppStateForTests();
      const state = await launchWith({ [KEY]: JSON.stringify({ v: 3, data: v3, mirror: JSON.stringify(v3) }), [LEGACY_KEY]: JSON.stringify(v3) });
      expect(state.tweaks.pantry).toEqual({ [enough]: { since: today() }, arroz: { since: today() } });
      expect(state.plan).toEqual(plan);
    });

    it("a pre-versioning bundle that keeps unknown fields: ticks follow its list, amounts it couldn't see survive", async () => {
      const { data, mirror } = await written();
      expect(await AsyncStorage.getItem(LEGACY_KEY)).toBe(mirror);
      const rolledBack = JSON.stringify({ ...data, tweaks: { ...data.tweaks, haveAtHome: [enough, "arroz"] } });
      resetAppStateForTests();
      const state = await launchWith({ [LEGACY_KEY]: rolledBack });
      expect(state.tweaks.pantry).toEqual({ [enough]: pantry[enough], [partial]: pantry[partial], [unused]: pantry[unused], arroz: { since: today() } });
    });

    it("without a rollback, nothing changes", async () => {
      await written();
      const { state, status } = decodeStoredState((await AsyncStorage.getItem(KEY))!);
      expect(status).toBe("ok");
      expect(state.tweaks).toEqual(ours.tweaks);
    });
  });
});

describe("v4 → v5 (wallet and cap usage)", () => {
  const WALLET_KEY = "que-como:wallet";
  const wallet: UserWallet = {
    methods: [
      { id: "galicia:debito", issuer: "galicia", kind: "debito", via: ["modo"] },
      { id: "galicia:credito:visa", issuer: "galicia", kind: "credito", network: "visa", via: ["modo"] },
      { id: "wallet:modo", issuer: "modo", kind: "dinero-en-cuenta" },
    ],
    programs: [],
    status: "completo",
    updatedAt: "2026-11-01T12:00:00.000Z",
  };
  const capUsage: CapUsage[] = [{ key: "modo-dia:galicia:2026-11", used: 0, origin: "agotado", updatedAt: new Date().toISOString() }];

  it("a v4 state reads as 'not asked yet' and is rewritten as v5", async () => {
    const v4 = storedForm(v1Now);
    const { wallet: _w, capUsage: _c, ...bare } = v4;
    const state = await launchWith({ [KEY]: JSON.stringify({ v: 4, data: bare, mirror: JSON.stringify(bare) }), [LEGACY_KEY]: JSON.stringify(bare) });
    expect(state).toEqual(v1Now);
    expect(state.wallet).toBeNull();
    expect(JSON.parse((await AsyncStorage.getItem(KEY))!).v).toBe(5);
    expect(migrate(4, { a: 1 })).toEqual({ a: 1, wallet: null, capUsage: [] });
  });

  it("round-trips the wallet; 'Prefiero no decirlo' and 'no tengo tarjetas' stay apart", async () => {
    for (const w of [wallet, { ...wallet, methods: [], status: "salteado" as const }, { ...wallet, methods: [], status: "sin-tarjetas" as const }]) {
      const result = decodeStoredState(JSON.stringify({ v: STATE_VERSION, data: storedForm({ ...v1Now, wallet: w, capUsage }) }));
      expect(result).toMatchObject({ status: "ok", rewrite: false });
      expect(result.state.wallet).toEqual(w);
      expect(result.state.capUsage).toEqual(capUsage);
    }
  });

  it("sanitizes the wallet: unknown kinds, networks and wallets out, duplicates merged, never a guess", () => {
    const raw = {
      ...wallet,
      methods: [
        ...wallet.methods,
        { id: "x", issuer: "galicia", kind: "debito" },
        { issuer: "bna", kind: "platino" },
        { issuer: "Banco Raro!", kind: "debito" },
        { issuer: "bna", kind: "credito", network: "diners", via: ["modo", "otra"] },
      ],
      programs: ["jubilado", "vip"],
    };
    const { state } = decodeStoredState(JSON.stringify({ v: STATE_VERSION, data: { ...v1Now, wallet: raw, capUsage: [...capUsage, { key: "", used: 1, origin: "agotado", updatedAt: "2026-11-01" }, { key: "viejo", used: 5, origin: "declarado", updatedAt: "2025-01-01" }, { key: "neg", used: -5, origin: "declarado", updatedAt: new Date().toISOString() }] } }));
    expect(state.wallet!.methods.map((m) => m.id)).toEqual(["galicia:debito", "galicia:credito:visa", "wallet:modo", "bna:credito"]);
    expect(state.wallet!.methods[3]).toEqual({ id: "bna:credito", issuer: "bna", kind: "credito", via: ["modo"] });
    expect(state.wallet!.programs).toEqual(["jubilado"]);
    expect(state.capUsage).toEqual(capUsage);
    // "completo" with nothing readable left: asked again, not "no promos for you".
    expect(decodeStoredState(JSON.stringify({ v: STATE_VERSION, data: { ...v1Now, wallet: { ...wallet, methods: [{ issuer: "x", kind: "?" }] } } })).state.wallet).toBeNull();
    expect(decodeStoredState(JSON.stringify({ v: STATE_VERSION, data: { ...v1Now, wallet: { status: "quizas" } } })).state.wallet).toBeNull();
  });

  it("survives a rollback to a v4 bundle: the wallet comes back from its own key", async () => {
    await hydrateAppState();
    setState({ ...v1Now, wallet, capUsage });
    await new Promise((r) => setTimeout(r, 200)); // persist() is debounced
    expect(JSON.parse((await AsyncStorage.getItem(WALLET_KEY))!)).toEqual({ wallet, capUsage });
    // The v4 bundle reads v5 as "future", then writes its own copy without the new fields.
    const v5 = JSON.parse((await AsyncStorage.getItem(KEY))!);
    expect(decodeStoredState(JSON.stringify(v5)).state.wallet).toEqual(wallet);
    const { wallet: _w, capUsage: _c, ...v4data } = v5.data;
    const written = { ...v4data, store: "dia" };
    const side = (await AsyncStorage.getItem(WALLET_KEY))!;
    resetAppStateForTests(); // a fresh launch (it also clears the stored keys)
    await AsyncStorage.multiSet([
      [WALLET_KEY, side],
      [KEY, JSON.stringify({ v: 4, data: written, mirror: JSON.stringify(written) })],
      [LEGACY_KEY, JSON.stringify(written)],
    ]);
    const state = await launchWith({});
    expect(state.store).toBe("dia");
    expect(state.wallet).toEqual(wallet);
    expect(state.capUsage).toEqual(capUsage);
    expect(JSON.parse((await AsyncStorage.getItem(KEY))!).data.wallet).toEqual(wallet);
  });

  it("an older bundle reading a v5 state keeps everything it knows", () => {
    const result = decodeStoredState(JSON.stringify({ v: 6, data: storedForm({ ...v1Now, wallet, capUsage }) }));
    expect(result.status).toBe("future");
    expect(result.state.plan).toEqual(plan);
    expect(result.state.wallet).toEqual(wallet);
  });
});

describe("tweaksForNewWeek", () => {
  it("forgets amounts set by hand, keeps product picks, drops what went off and adds the week's leftover packs", () => {
    const week = generatePlan({ ...profile, meals: ["cena"], leftovers: false }, catalog, { seed: 3, startDate: new Date(2026, 10, 2, 12) });
    const next = tweaksForNewWeek(
      {
        pantry: { arroz: { since: "2026-01-10" }, lechuga: { since: "2026-11-01" }, cebolla: { since: "2026-11-01" } },
        productChoice: { "coto:arroz": "123" },
        qtyOverride: { "pechuga-pollo": 2000 },
        shoppedFor: week.id,
      },
      { start: new Date(2026, 10, 7, 12), finished: week },
    );
    expect(next.qtyOverride).toEqual({});
    expect(next.productChoice).toEqual({ "coto:arroz": "123" });
    expect(next.pantry).toMatchObject({ arroz: { since: "2026-01-10" } });
    expect(next.pantry).not.toHaveProperty("lechuga");
    expect(next.shoppedFor).toBeUndefined();
    // Cebolla ticked without an amount: used up if the week cooked with it, kept otherwise.
    const usedCebolla = estimateCart(week, catalog).some((l) => l.ingredientId === "cebolla");
    if (!usedCebolla) expect(next.pantry.cebolla).toEqual({ since: "2026-11-01" });
    // Whatever else is there came from the week's packs.
    for (const [id, item] of Object.entries(next.pantry)) if (!["arroz", "cebolla"].includes(id) || (id === "cebolla" && usedCebolla)) expect(item).toEqual({ qty: expect.any(Number), since: "2026-11-02" });
  });

  it("what never reached the cart brings no leftover packs, and is forgotten with the week", () => {
    const week = generatePlan({ ...profile, meals: ["cena"], leftovers: false }, catalog, { seed: 3, startDate: new Date(2026, 10, 2, 12) });
    const base = { pantry: {}, productChoice: {}, qtyOverride: {}, shoppedFor: week.id };
    const start = new Date(2026, 10, 7, 12);
    const all = tweaksForNewWeek(base, { start, finished: week });
    const credited = Object.keys(all.pantry);
    expect(credited.length).toBeGreaterThan(0);
    const next = tweaksForNewWeek({ ...base, notBought: [credited[0]] }, { start, finished: week });
    expect(next.pantry).not.toHaveProperty(credited[0]);
    expect(Object.keys(next.pantry)).toEqual(credited.slice(1));
    expect(next).not.toHaveProperty("notBought");
  });

  it("without a finished week only drops what went off", () => {
    const next = tweaksForNewWeek({ pantry: { arroz: { qty: 400, since: "2026-11-01" }, lechuga: { since: "2026-11-01" } }, productChoice: {}, qtyOverride: {} }, { start: new Date(2026, 10, 7, 12) });
    expect(next.pantry).toEqual({ arroz: { qty: 400, since: "2026-11-01" } });
  });
});

describe("markShopped", () => {
  beforeEach(async () => {
    await hydrateAppState();
    setState({ profile, plan });
  });

  it("marks the current plan, adding what never reached the cart", () => {
    expect(markShopped({ planId: plan.id, notBought: ["arroz"] })).toBe(true);
    expect(markShopped({ notBought: ["lechuga", "arroz"] })).toBe(true);
    expect(getState().tweaks).toMatchObject({ shoppedFor: plan.id, notBought: ["arroz", "lechuga"] });
  });

  it("not a plan made after the handoff (its leftovers would be a guess)", () => {
    expect(markShopped({ planId: "otro" })).toBe(false);
    expect(getState().tweaks.shoppedFor).toBeUndefined();
  });

  it("a new week's mark starts its own list", () => {
    setState({ tweaks: { ...getState().tweaks, shoppedFor: "semana-anterior", notBought: ["arroz"] } });
    markShopped();
    expect(getState().tweaks.shoppedFor).toBe(plan.id);
    expect(getState().tweaks).not.toHaveProperty("notBought");
  });

  it("is kept on disk, with known ids only and only next to `shoppedFor`", () => {
    const tweaks = (t: object) => decodeStoredState(JSON.stringify({ v: STATE_VERSION, data: { ...v1Now, tweaks: { pantry: {}, productChoice: {}, qtyOverride: {}, ...t } } })).state.tweaks;
    expect(tweaks({ shoppedFor: plan.id, notBought: ["arroz", "no-existe", 3, "arroz"] }).notBought).toEqual(["arroz"]);
    expect(tweaks({ notBought: ["arroz"] })).not.toHaveProperty("notBought");
    expect(tweaks({ shoppedFor: plan.id })).not.toHaveProperty("notBought");
  });
});
