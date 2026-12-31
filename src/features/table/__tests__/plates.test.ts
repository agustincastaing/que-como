import { dishesOf, FLAG_MS, nextPlates, ringFor, settledPlates } from "../plates";

const dish = (slot: string, recipeId: string) => ({ slot, recipeId });

describe("nextPlates", () => {
  const start = settledPlates([dish("0-cena", "a"), dish("1-cena", "b"), dish("2-cena", "c")]);

  it("keeps the plate of a dish that stays and only swaps the other one", () => {
    const next = nextPlates(start, [dish("0-cena", "a"), dish("1-cena", "x"), dish("2-cena", "c")]);
    const on = next.filter((p) => !p.out);
    expect(on.map((p) => p.recipeId)).toEqual(["a", "x", "c"]);
    expect(on[0].id).toBe(start[0].id);
    expect(on[2].id).toBe(start[2].id);
    expect(next.filter((p) => p.out).map((p) => p.id)).toEqual([start[1].id]);
  });

  it("a dish with a reason says it before it goes, and its replacement waits for that", () => {
    const next = nextPlates(start, [dish("0-cena", "a"), dish("1-cena", "x"), dish("2-cena", "c")], (id) => (id === "b" ? "Tiene TACC" : null));
    const gone = next.find((p) => p.out)!;
    expect(gone.flag).toBe("Tiene TACC");
    expect(gone.delay).toBeGreaterThanOrEqual(FLAG_MS);
    expect(next.find((p) => p.recipeId === "x")!.delay).toBeGreaterThan(gone.delay);
  });

  it("fewer days: the extra plates leave and the rest close up", () => {
    const next = nextPlates(start, [dish("0-cena", "a")]);
    expect(next.filter((p) => !p.out)).toHaveLength(1);
    expect(next.filter((p) => p.out)).toHaveLength(2);
  });

  it("a plate already leaving isn't brought back, and never doubles a slot", () => {
    const swapped = nextPlates(start, [dish("0-cena", "x"), dish("1-cena", "b"), dish("2-cena", "c")]);
    const back = nextPlates(swapped, [dish("0-cena", "a"), dish("1-cena", "b"), dish("2-cena", "c")]);
    const on = back.filter((p) => !p.out);
    expect(on.map((p) => p.slot)).toEqual(["0-cena", "1-cena", "2-cena"]);
    expect(new Set(back.map((p) => p.id)).size).toBe(back.length);
    expect(on[0].id).not.toBe(start[0].id);
  });
});

it("leftovers have no plate, and the days are written only while they fit", () => {
  const meals = Array.from({ length: 5 }, (_, day) => [
    { day, meal: "almuerzo" as const, recipeId: `l${day}`, portions: 2, fromLeftovers: day > 0 },
    { day, meal: "cena" as const, recipeId: `c${day}`, portions: 2 },
  ]).flat();
  const some = dishesOf(meals, (d) => `d${d}`);
  expect(some).toHaveLength(6);
  expect(some[1]).toEqual({ slot: "0-cena", recipeId: "c0", tag: "d0" });
  const all = dishesOf(meals.map((m) => ({ ...m, fromLeftovers: false })), (d) => `d${d}`);
  expect(all).toHaveLength(10);
  expect(all.every((d) => d.tag === undefined)).toBe(true);
});

it("plates never overlap on their ring and stay on the table, from 1 to 14", () => {
  for (const r of [70, 98, 134, 180])
    for (let n = 1; n <= 14; n++) {
      const { ring, size } = ringFor(n, r);
      expect(ring + size / 2).toBeLessThanOrEqual(1.05);
      if (n > 1 && r >= 98) expect(2 * ring * Math.sin(Math.PI / n)).toBeGreaterThanOrEqual(size * 0.95);
    }
});
