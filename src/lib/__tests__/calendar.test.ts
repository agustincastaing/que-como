import { addDays, dayDate, dayRange, daysBetween, ISO_DAY, isoDay, mondayOf, MONTH_NAMES, MONTH_SHORT, pad2, todayIso, WEEKDAY_NAMES, WEEKDAY_SHORT, WEEKDAY_WORDS, weekdayOf } from "@/lib/calendar";

describe("calendar", () => {
  it("formats the local day, not the UTC one", () => {
    // 22:30 local: toISOString() would already be the next day in Argentina.
    expect(isoDay(new Date(2026, 10, 2, 22, 30))).toBe("2026-11-02");
    expect(todayIso(new Date(2026, 0, 9, 8))).toBe("2026-01-09");
    expect(pad2(7)).toBe("07");
    expect(pad2(12)).toBe("12");
  });

  it("reads a day as local noon", () => {
    const d = dayDate("2026-11-02");
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 10, 2, 12]);
  });

  it("adds days and counts them across months and years", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysBetween("2026-12-30", "2027-01-02")).toBe(3);
    expect(daysBetween("2026-11-05", "2026-11-02")).toBe(-3);
    expect(dayRange("2026-11-30", 3)).toEqual(["2026-11-30", "2026-12-01", "2026-12-02"]);
    expect(dayRange("2026-11-30", -1)).toEqual([]);
  });

  it("knows weekdays and Mondays", () => {
    expect(weekdayOf("2026-11-02")).toBe(1);
    expect(weekdayOf("2026-11-08")).toBe(0);
    expect(mondayOf("2026-11-08")).toBe("2026-11-02");
    expect(mondayOf("2026-11-02")).toBe("2026-11-02");
  });

  it("validates the shape of a day", () => {
    expect(ISO_DAY.test("2026-11-02")).toBe(true);
    expect(ISO_DAY.test("2026-11-2")).toBe(false);
  });

  it("names days and months in Spanish, by Date index", () => {
    expect(WEEKDAY_NAMES[3]).toBe("Miércoles");
    expect(WEEKDAY_WORDS[6]).toBe("sábado");
    expect(WEEKDAY_SHORT[0]).toBe("dom");
    expect(MONTH_NAMES[10]).toBe("noviembre");
    expect(MONTH_SHORT[11]).toBe("dic");
  });
});
