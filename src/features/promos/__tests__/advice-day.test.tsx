// The shopping window follows the clock. The React Compiler caches a `new Date()` read during render,
// so a hook that reads the day that way keeps "today" on the day the app was opened: with the app left
// open overnight, the day strip and the evening-before reminder would be a day behind.

import { act } from "react";
import { createRoot } from "test-renderer";
import { getState } from "@/lib/app-state";
import { addDays, promoDay } from "@/lib/calendar";
import { type ShoppingAdvice, useShoppingAdvice } from "../useAdvice";

const seen: ShoppingAdvice[] = [];
function Probe({ tick, report }: { tick: number; report: (a: ShoppingAdvice) => void }) {
  report(useShoppingAdvice(getState(), []));
  return tick ? null : null;
}
const report = (a: ShoppingAdvice) => seen.push(a);
const last = () => seen[seen.length - 1];

beforeEach(() => jest.useFakeTimers({ now: new Date(2026, 10, 2, 12) }));
afterEach(() => jest.useRealTimers());

it("moves to the next day when the day rolls over", async () => {
  const root = createRoot();
  await act(async () => root.render(<Probe tick={0} report={report} />));
  // The promo day is Argentina's, whatever zone the tests run in: the expected days come from the same clock.
  const first = promoDay(new Date());
  expect(last().win.today).toBe(first);
  expect(last().win.window).toEqual([first, addDays(first, 1)]);

  // 28 hours later (past midnight and past the next 15:00 everywhere): the clock's own timers fire,
  // and the screen renders again.
  await act(async () => jest.advanceTimersByTimeAsync(28 * 3600_000));
  await act(async () => root.render(<Probe tick={1} report={report} />));
  const next = promoDay(new Date());
  expect(next).toBe(addDays(first, 1));
  expect(last().win.today).toBe(next);
  expect(last().win.window).toEqual([next, addDays(next, 1)]);
  await act(async () => root.unmount());
});
