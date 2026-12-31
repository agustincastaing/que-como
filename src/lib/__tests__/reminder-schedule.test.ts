// Which reminders go out: one a day at most, a quota per week, and each at a moment when it's true.
// The households are the ones the app has; the weeks are lived by opening the app at different rhythms.

import { addDays, dayDate, isoDay, mondayOf } from "@/lib/calendar";
import { catalog, ingredientsById, recipesById } from "@/lib/catalog";
import { generatePlan, mulberry32 } from "@/lib/planner";
import { type BuyDay, chooseReminders, type LogEntry, MAX_PER_WEEK, nextLog, parseLog, type ReminderSpec, type ScheduleInput, thaws } from "@/lib/reminder-schedule";
import type { Plan, Profile } from "@/lib/types";
import { archive, canPlanNext, isUpcoming, nextWeekStart, profileForWeek, tailOf, weekOver } from "@/lib/weeks";
import { defaultRun } from "@/features/onboarding/week";

const base: Profile = { adults: 2, kids: 0, budgetWeekly: 90000, diet: "omnivoro", avoidAllergens: [], dislikedProteins: [], dislikedIngredients: [], time: "normal", meals: ["cena"], days: 5, leftovers: false, store: "coto" };
const HOMES: Record<string, Profile> = {
  "7 días, ambas": { ...base, meals: ["almuerzo", "cena"], days: 7, leftovers: true },
  "5 cenas": base,
  "3 almuerzos": { ...base, meals: ["almuerzo"], days: 3 },
  "una cena": { ...base, days: 1 },
  "vegano, 7 días": { ...base, diet: "vegano", meals: ["almuerzo", "cena"], days: 7 },
};
/** Monday 4 January 2027. */
const MON = "2027-01-04";
const at = (day: string, h: number, m = 0) => {
  const d = dayDate(day);
  d.setHours(h, m, 0, 0);
  return d;
};
const mk = (profile: Profile, start: string, seed = 1, days = profile.days) => generatePlan({ ...profile, days, weekDays: profile.days }, catalog, { seed, startDate: dayDate(start) });
const buy = (...days: string[]): BuyDay => ({ days, title: "Hoy conviene comprar en Coto", body: "Te devuelven hasta $ 9.000. Tocá para ver con qué pagar.", store: "coto", wallet: "w", promos: ["p"] });
const input = (plan: Plan, over: Partial<ScheduleInput> = {}): ScheduleInput => ({ plan, tail: null, shopped: false, buy: null, asked: null, log: [], ...over });
const show = (rs: ReminderSpec[]) => rs.map((r) => `${isoDay(r.date)} ${r.date.getHours()}:${String(r.date.getMinutes()).padStart(2, "0")} ${r.kind}`);
const kinds = (rs: ReminderSpec[]) => rs.map((r) => r.kind);

describe("one phone, opened once", () => {
  it.each(Object.keys(HOMES))("%s: gets the shopping, the next week and one last nudge, then silence", (home) => {
    for (let i = 0; i < 7; i++) {
      const day = addDays(MON, i);
      const run = defaultRun(HOMES[home].days, day);
      const got = chooseReminders(input(mk(HOMES[home], run.start, i, run.days)), at(day, 13));
      expect(kinds(got)).toContain("planear");
      expect(kinds(got)).toContain("ultimo");
      expect(got.length).toBeLessThanOrEqual(6);
      // Never «armemos la que viene» before the one just planned has even started.
      expect(isoDay(got.find((r) => r.kind === "planear")!.date) >= run.start).toBe(true);
      expect(got[got.length - 1].kind).toBe("ultimo");
    }
  });

  it("something arrives the day after installing", () => {
    for (let i = 0; i < 5; i++) {
      const day = addDays(MON, i);
      const run = defaultRun(7, day);
      const got = chooseReminders(input(mk(HOMES["7 días, ambas"], run.start, i, run.days)), at(day, 13));
      expect(got.some((r) => isoDay(r.date) === addDays(day, 1))).toBe(true);
    }
  });
});

describe("living with it", () => {
  const RHYTHMS: Record<string, (d: number, rnd: () => number) => number[]> = {
    "una vez por día, 9 h": () => [9],
    "una vez por día, 13 h": () => [13],
    "tres por día": () => [8, 13, 19],
    "cada tres días": (d) => (d % 3 ? [] : [14]),
    "al azar": (_d, rnd) => Array.from({ length: Math.floor(rnd() * 4) }, () => 7 + Math.floor(rnd() * 16)).sort((a, b) => a - b),
  };
  it.each(Object.keys(RHYTHMS))("%s: never two in a day, never more than the week's quota, the shopping once per week", (rhythm) => {
    const rnd = mulberry32(7);
    for (const home of Object.keys(HOMES)) {
      for (const promo of ["none", "wednesday", "every day"]) {
        for (let install = 0; install < 7; install += 2) {
          const profile = HOMES[home];
          const first = addDays(MON, install);
          const run = defaultRun(profile.days, first);
          let plan = mk(profile, run.start, install, run.days);
          let history: Plan[] = [];
          let shopped = false;
          let log: LogEntry[] = [];
          const out: LogEntry[] = [];
          const collect = (now: Date) => out.push(...log.filter((e) => e.at <= now.getTime() && !out.some((o) => o.at === e.at && o.kind === e.kind)));
          for (let d = 0; d < 21; d++) {
            const day = addDays(first, d);
            for (const h of RHYTHMS[rhythm](d, rnd)) {
              const now = at(day, h);
              collect(now);
              if (!isUpcoming(plan, now) && (install % 4 ? canPlanNext(plan, now) : weekOver(plan, now))) {
                const start = nextWeekStart(plan, now);
                history = archive(history, plan);
                plan = mk(profile, isoDay(start), d, profileForWeek({ ...profile, weekDays: profile.days }, start).days);
                shopped = false;
              }
              const strip = [0, 1, 2].map((n) => addDays(day, n));
              const days = promo === "none" ? [] : promo === "every day" ? strip : strip.filter((x) => dayDate(x).getDay() === 3);
              if (h > 12 && rnd() < 0.1) shopped = true;
              const chosen = chooseReminders({ plan, tail: tailOf(history, plan, profile, now), shopped, buy: days.length ? buy(...days) : null, asked: null, log }, now);
              log = nextLog(log, chosen, now);
            }
          }
          collect(at(addDays(first, 60), 12));
          const days = out.map((e) => isoDay(new Date(e.at)));
          expect(new Set(days).size).toBe(days.length);
          for (const monday of new Set(days.map(mondayOf))) expect(days.filter((x) => mondayOf(x) === monday).length).toBeLessThanOrEqual(MAX_PER_WEEK);
          const shopping = out.filter((e) => e.kind === "comprar" || e.kind === "lista");
          // Each once per week, and the list never after the best day.
          expect(new Set(shopping.map((e) => `${e.kind} ${e.week}`)).size).toBe(shopping.length);
          for (const c of shopping.filter((e) => e.kind === "comprar")) expect(shopping.some((e) => e.kind === "lista" && e.week === c.week && e.at > c.at)).toBe(false);
          expect(log.length).toBeLessThan(25);
        }
      }
    }
  });
});

describe("the shopping", () => {
  const plan = mk(base, MON);
  const shopping = (rs: ReminderSpec[]) => show(rs.filter((r) => r.kind === "comprar" || r.kind === "lista"));

  it("the best day instead of the list, at 10", () => {
    expect(shopping(chooseReminders(input(plan, { buy: buy("2027-01-06") }), at(MON, 13)))).toEqual(["2027-01-06 10:00 comprar"]);
  });

  it("without one, the list the next day; before a week that hasn't started, the day before it does", () => {
    expect(shopping(chooseReminders(input(plan), at(MON, 13)))).toEqual(["2027-01-05 12:30 lista"]);
    expect(shopping(chooseReminders(input(plan), at("2027-01-01", 13)))).toEqual(["2027-01-03 12:30 lista"]);
  });

  it("nothing once it's bought, nor twice for the same week, nor when there's almost nothing left to cook", () => {
    expect(shopping(chooseReminders(input(plan, { shopped: true, buy: buy("2027-01-06") }), at(MON, 13)))).toEqual([]);
    const log: LogEntry[] = [{ kind: "comprar", at: at("2027-01-05", 10).getTime(), week: MON }];
    expect(shopping(chooseReminders(input(plan, { buy: buy("2027-01-07"), log }), at("2027-01-05", 13)))).toEqual([]);
    expect(shopping(chooseReminders(input(plan, { buy: buy("2027-01-08") }), at("2027-01-07", 13)))).toEqual([]);
  });

  it("a best day that turns up after the list was announced still goes out; the list isn't repeated", () => {
    const log: LogEntry[] = [{ kind: "lista", at: at("2027-01-05", 12, 30).getTime(), week: MON }];
    expect(shopping(chooseReminders(input(plan, { log }), at("2027-01-05", 13)))).toEqual([]);
    expect(shopping(chooseReminders(input(plan, { buy: buy("2027-01-07"), log }), at("2027-01-05", 13)))).toEqual(["2027-01-07 10:00 comprar"]);
  });

  it("opening the app every morning doesn't push the list to the next day forever", () => {
    const first = chooseReminders(input(plan), at(MON, 9));
    expect(shopping(first)).toEqual(["2027-01-05 12:30 lista"]);
    expect(shopping(chooseReminders(input(plan, { log: nextLog([], first, at(MON, 9)) }), at("2027-01-05", 9)))).toEqual(["2027-01-05 12:30 lista"]);
  });

  it("the list counts what's left to eat, not the days gone", () => {
    const body = (now: Date) => chooseReminders(input(plan), now).find((r) => r.kind === "lista")!.body;
    expect(body(at("2027-01-01", 13))).toMatch(/^Todo para las 5 cenas de la semana\./);
    expect(body(at("2027-01-05", 13))).toMatch(/^Todo para las 3 cenas que quedan\./);
  });

  it("a promo that's as good every day isn't pushed back at every launch", () => {
    const monday = chooseReminders(input(plan, { buy: buy("2027-01-05", "2027-01-06", "2027-01-07") }), at(MON, 13));
    expect(shopping(monday)).toEqual(["2027-01-05 10:00 comprar"]);
    const kept: LogEntry[] = [{ kind: "comprar", at: at("2027-01-06", 10).getTime(), week: MON }];
    expect(shopping(chooseReminders(input(plan, { buy: buy("2027-01-05", "2027-01-06"), log: kept }), at(MON, 13)))).toEqual(["2027-01-06 10:00 comprar"]);
  });
});

describe("the day is one", () => {
  const plan = mk({ ...HOMES["7 días, ambas"] }, MON);

  it("what went out at 12:30 leaves the rest of the day empty", () => {
    const log: LogEntry[] = [{ kind: "lista", at: at("2027-01-05", 12, 30).getTime(), week: MON }];
    const got = chooseReminders(input(plan, { log }), at("2027-01-05", 13));
    expect(got.some((r) => isoDay(r.date) === "2027-01-05")).toBe(false);
  });

  it("the one the person asked for takes its day, and the next week's moves to the day before", () => {
    const asked: ReminderSpec = { kind: "pedido", date: at("2027-01-10", 20), title: "Mañana conviene comprar", body: "x", url: "/compras", week: "" };
    const got = chooseReminders(input(plan, { asked }), at(MON, 13));
    expect(show(got).filter((x) => x.startsWith("2027-01-10"))).toEqual(["2027-01-10 20:00 pedido"]);
    expect(show(got)).toContain("2027-01-09 18:30 planear");
  });

  it("the one they asked for is about the shopping: no second reminder of it, before or after it goes out", () => {
    const asked: ReminderSpec = { kind: "pedido", date: at("2027-01-06", 20), title: "Mañana conviene comprar", body: "x", url: "/compras", week: "" };
    const shopping = (rs: ReminderSpec[]) => rs.filter((r) => r.kind === "comprar" || r.kind === "lista");
    const before = chooseReminders(input(plan, { asked, buy: buy("2027-01-07") }), at(MON, 13));
    expect(shopping(before)).toEqual([]);
    const log = nextLog([], before, at(MON, 13));
    expect(shopping(chooseReminders(input(plan, { log, buy: buy("2027-01-07") }), at("2027-01-06", 21)))).toEqual([]);
    // Asked for days before a week planned ahead.
    const ahead = mk(base, "2027-01-11", 2);
    const early = chooseReminders(input(ahead, { asked }), at("2027-01-05", 13));
    expect(shopping(chooseReminders(input(ahead, { log: nextLog([], early, at("2027-01-05", 13)) }), at("2027-01-06", 21)))).toEqual([]);
  });

  it("opening the app the minute before one doesn't take it back", () => {
    const log = nextLog([], chooseReminders(input(plan), at(MON, 13)), at(MON, 13));
    const eve = new Date(at("2027-01-10", 18, 30).getTime() - 30_000);
    expect(show(chooseReminders(input(plan, { log }), eve))).toContain("2027-01-10 18:30 planear");
  });

  it("without a plan, only what was asked for", () => {
    expect(chooseReminders({ plan: null, tail: null, shopped: false, buy: null, asked: null, log: [] }, at(MON, 13))).toEqual([]);
  });
});

it("a week that already had its share gets no more", () => {
  const plan = mk({ ...base, days: 7 }, MON);
  const log = Array.from({ length: MAX_PER_WEEK }, (_, i): LogEntry => ({ kind: "ultimo", at: at(addDays(MON, i), 9).getTime(), week: "otra" }));
  expect(chooseReminders(input(plan, { log }), at("2027-01-08", 13)).every((r) => isoDay(r.date) > "2027-01-10")).toBe(true);
});

describe("the next week", () => {
  it("the evening before it starts, and one last nudge a week later", () => {
    const got = show(chooseReminders(input(mk(base, MON)), at(MON, 13)));
    expect(got).toContain("2027-01-10 18:30 planear");
    expect(got[got.length - 1]).toBe("2027-01-17 18:30 ultimo");
  });

  it("back long after it ended: one nudge the next Sunday, that opening again doesn't push away, and no more", () => {
    const plan = mk(base, MON);
    const back = chooseReminders(input(plan), at("2027-02-02", 13));
    expect(show(back)).toEqual(["2027-02-07 18:30 ultimo"]);
    const log = nextLog([], back, at("2027-02-02", 13));
    expect(show(chooseReminders(input(plan, { log }), at("2027-02-06", 13)))).toEqual(["2027-02-07 18:30 ultimo"]);
    expect(chooseReminders(input(plan, { log }), at("2027-02-08", 13))).toEqual([]);
    const later = nextLog(log, [], at("2027-03-10", 13));
    expect(chooseReminders(input(plan, { log: later }), at("2027-03-10", 13))).toEqual([]);
  });
});

describe("the meals", () => {
  it("what's in the freezer is asked the night before, and today's dish isn't announced", () => {
    for (let seed = 0; seed < 12; seed++) {
      const plan = mk({ ...base, days: 7 }, MON, seed);
      for (const r of chooseReminders(input(plan), at(MON, 13))) {
        const id = r.url.match(/^\/receta\/([^?]+)/)?.[1];
        if (!id) continue;
        const slot = plan.meals.find((m) => m.recipeId === id && r.url.includes(`dia=${m.day}&`))!;
        const day = addDays(MON, slot.day);
        if (r.kind === "freezer") {
          expect(isoDay(r.date)).toBe(addDays(day, -1));
          expect(r.body).toContain(recipesById.get(id)!.name);
          expect(r.title.length).toBeLessThanOrEqual(36);
        } else {
          expect(isoDay(r.date)).toBe(day);
          expect(day > MON).toBe(true);
        }
      }
    }
  });

  it("nothing to thaw before the shopping was brought up", () => {
    for (let seed = 0; seed < 12; seed++) {
      const plan = mk({ ...base, days: 7 }, MON, seed);
      for (const hour of [9, 13, 21]) {
        const got = chooseReminders(input(plan, { buy: seed % 2 ? buy("2027-01-07") : null }), at(MON, hour));
        const shop = got.find((r) => r.kind === "comprar" || r.kind === "lista")!;
        for (const r of got) if (r.kind === "freezer") expect(r.date > shop.date).toBe(true);
      }
    }
    const bought = mk({ ...base, days: 7 }, MON, 1);
    expect(chooseReminders(input(bought, { shopped: true }), at("2027-01-03", 13)).some((r) => r.kind === "freezer")).toBe(true);
  });

  it("the tuna in a tin isn't in the freezer", () => {
    expect(ingredientsById.get("atun")?.category ?? "almacen").toBe("almacen");
    expect(thaws([{ recipeId: "tarta-de-atun" }])).toBe(false);
    expect(thaws([{ recipeId: "merluza-al-horno" }])).toBe(true);
    expect(thaws([{ recipeId: "merluza-al-horno", fromLeftovers: true }])).toBe(false);
  });

  it("the dish of the day that was already coming stays when the app is opened that morning", () => {
    const plan = mk(HOMES["vegano, 7 días"], MON);
    const first = chooseReminders(input(plan), at(MON, 13));
    const cook = first.find((r) => r.kind === "cocinar")!;
    const morning = new Date(new Date(cook.date).setHours(9));
    const again = chooseReminders(input(plan, { log: nextLog([], first, at(MON, 13)) }), morning);
    expect(again.some((r) => r.kind === "cocinar" && r.date.getTime() === cook.date.getTime())).toBe(true);
  });

  it("a week without meat never asks about the freezer", () => {
    const plan = mk(HOMES["vegano, 7 días"], MON);
    expect(thaws(plan.meals)).toBe(false);
    expect(kinds(chooseReminders(input(plan), at(MON, 13)))).not.toContain("freezer");
  });

  it("the dinners left of the week before still count while the next one waits, without a slot in the link", () => {
    const old = mk({ ...base, days: 7 }, MON);
    const next = mk(base, "2027-01-11", 2);
    const now = at("2027-01-07", 13);
    const got = chooseReminders(input(next, { tail: tailOf([old], next, base, now) }), now).filter((r) => r.url.startsWith("/receta/") && isoDay(r.date) < "2027-01-10");
    expect(got.length).toBeGreaterThan(0);
    expect(got.every((r) => !r.url.includes("?"))).toBe(true);
  });
});

it("a log that can't be read counts as empty", () => {
  expect(parseLog("{")).toEqual([]);
  expect(parseLog(null)).toEqual([]);
  expect(parseLog(JSON.stringify([{ kind: "lista", at: 1, week: "x" }, { kind: "otro", at: 1, week: "x" }, null, { kind: "lista" }]))).toEqual([{ kind: "lista", at: 1, week: "x" }]);
});
