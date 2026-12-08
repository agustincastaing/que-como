import { msToNextBoundary } from "@/lib/use-now";

describe("msToNextBoundary: when «hoy» changes next", () => {
  it("before 15:00, at 15:00 (lunch is over)", () => {
    expect(msToNextBoundary(new Date(2026, 11, 7, 14, 30, 0))).toBe(30 * 60_000);
  });
  it("from 15:00 on, at midnight", () => {
    expect(msToNextBoundary(new Date(2026, 11, 7, 23, 30, 0))).toBe(30 * 60_000);
    expect(msToNextBoundary(new Date(2026, 11, 7, 15, 0, 0))).toBe(9 * 3600_000);
  });
});
