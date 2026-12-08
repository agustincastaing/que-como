// The clock, for screens that say "hoy": a new Date when the app comes back to the front, at midnight
// and at 15:00 (lunch is over). Passed explicitly to todayIndex/featuredMeal: a `new Date()` inside
// them is cached per render by the React Compiler and the week would keep showing yesterday.

import { useEffect, useState } from "react";
import { AppState } from "react-native";

/** Milliseconds to the next moment "today" changes: 15:00 or midnight, whichever comes first. */
export function msToNextBoundary(now: Date): number {
  const next = new Date(now);
  if (now.getHours() < 15) next.setHours(15, 0, 0, 0);
  else next.setHours(24, 0, 0, 0);
  return next.getTime() - now.getTime();
}

export function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      clearTimeout(timer);
      // A second past the boundary, so the new Date is surely on the other side.
      timer = setTimeout(() => {
        setNow(new Date());
        arm();
      }, msToNextBoundary(new Date()) + 1000);
    };
    arm();
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") return;
      setNow(new Date());
      arm();
    });
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, []);
  return now;
}
