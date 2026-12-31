// 2 · Días y comidas. A week from Monday to Sunday (this one or the next) and
// the run of days to plan inside it, moved one tap at a time (week.ts).

import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, View } from "react-native";
import Animated, { FadeInLeft, FadeInRight, FadeOut, interpolateColor, LinearTransition, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { APressable, Segmented, Stepper, Switch, T, tapHaptic, usePress, useSelect } from "@/components/ui";
import { getState } from "@/lib/app-state";
import { addDays, dayDate, daysBetween, isoDay, todayIso } from "@/lib/calendar";
import { nextWeekStart, weekOver } from "@/lib/weeks";
import { mealsPhrase, weekdayName } from "@/lib/derive";
import type { MealType, Plan } from "@/lib/types";
import { DUR, EASE_OUT_EXPO, EASE_STANDARD, HIT, makeStyles, radius, type, useColors } from "@/theme";
import { bothMeals, perWeek } from "../draft";
import { daysToSunday, type DayRun, fitRun, mondayIndex, runPhrase, runWeek, switchWeek, tapDay, type TapEffect, tapEffect, weekDays, weekDaysAfter } from "../week";
import { fadeIn, type StepProps } from "./shared";

const MEAL_OPTIONS = [
  { id: "cena", label: "Cena" },
  { id: "almuerzo", label: "Almuerzo" },
  { id: "ambas", label: "Las dos" },
] as const;

const WEEK_OPTIONS = [
  { id: "esta", label: "Esta semana" },
  { id: "proxima", label: "La que viene" },
] as const;

/** Space between the day circles. */
const DAY_GAP = 6;

const LETTERS = ["L", "M", "M", "J", "V", "S", "D"];
const LONG_DAY = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];

const HINT: Record<TapEffect, string | undefined> = {
  desde: "Tocá para arrancar desde este día",
  hasta: "Tocá para planear hasta este día",
  sacar: "Tocá para sacarlo",
  nada: undefined,
};

type MealChoice = (typeof MEAL_OPTIONS)[number]["id"];

function mealChoice(meals: MealType[]): MealChoice {
  if (meals.includes("almuerzo") && meals.includes("cena")) return "ambas";
  return meals.includes("almuerzo") ? "almuerzo" : "cena";
}

function editAnchor(plan: Plan | null): string {
  return plan && !weekOver(plan) ? plan.startDate : isoDay(nextWeekStart(plan));
}

export function DiasStep({ d, set, editing, table }: StepProps) {
  const s = useStyles();
  const today = todayIso();
  // Editing from Vos: the week already has its first day; only how far it goes changes. A week that's
  // over is edited against the one that comes next.
  const planStart = editing ? editAnchor(getState().plan) : null;
  // A week planned before the Monday row may run past a Sunday: it keeps its rolling seven days.
  const rolling = planStart !== null && d.days > daysToSunday(planStart);
  const want = perWeek(d);
  const run: DayRun = planStart ? { start: planStart, days: d.days } : fitRun(d.start, d.days, today, want);
  const days = rolling && planStart ? Array.from({ length: 7 }, (_, i) => addDays(planStart, i)) : weekDays(run);
  const week = runWeek(run, today);
  const first = days.indexOf(run.start);
  const choice = mealChoice(d.meals);

  /** What tapping `day` does. With the first day fixed (editing) it only ever moves the last one. */
  const effect = (day: string): TapEffect => {
    if (!planStart) return tapEffect(run, day);
    const span = daysBetween(planStart, day) + 1;
    return span <= 1 ? "nada" : span === d.days ? "sacar" : "hasta";
  };

  const pick = (day: string) => {
    if (planStart) {
      const span = daysBetween(planStart, day) + 1;
      const days = span === d.days ? span - 1 : span;
      if (span > 1) set({ days, weekDays: weekDaysAfter({ start: planStart, days }, want) });
      return;
    }
    const next = tapDay(run, day);
    set({ start: next.start, days: next.days, weekDays: weekDaysAfter(next, want) });
  };

  // A new week lands whole: the row slides in from its side (like a step) and the band jumps there,
  // instead of sliding across days that aren't chosen.
  const [slide, setSlide] = useState<-1 | 0 | 1>(0);
  const snap = useRef(false);
  const changeWeek = (to: "esta" | "proxima") => {
    const next = switchWeek(to, today, want);
    snap.current = true;
    setSlide(to === "proxima" ? 1 : -1);
    set({ start: next.start, days: next.days, weekDays: want });
  };

  // The days are a run, not seven toggles: a band joins the chosen ones. It's laid out from the first
  // circle's centre to the last one's and moved and scaled to the run, so a change eases on the UI thread.
  const [rowW, setRowW] = useState(0);
  const cell = (rowW - DAY_GAP * 6) / 7;
  const from = useSharedValue(first);
  const to = useSharedValue(first + run.days - 1);
  const monday = days[0];
  useEffect(() => {
    const cfg = { duration: DUR.state, easing: EASE_STANDARD, reduceMotion: ReduceMotion.System };
    const jump = snap.current;
    snap.current = false;
    from.set(jump ? first : withTiming(first, cfg));
    to.set(jump ? first + run.days - 1 : withTiming(first + run.days - 1, cfg));
  }, [first, run.days, from, to, monday]);
  const band = useAnimatedStyle(() => ({ transform: [{ translateX: from.get() * (cell + DAY_GAP) }, { scaleX: (to.get() - from.get()) / 6 }] }));
  // On a narrow phone a cell is under 44pt: the circle stays round at the cell's size and the slop makes up the target.
  const size = rowW > 0 ? Math.min(cell, 56) : HIT;
  const slop = Math.max(0, (HIT - size) / 2);

  // A run that doesn't start on Monday is cut by the week: how many days a full one has is asked apart.
  const cut = !rolling && mondayIndex(run.start) > 0;
  const phrase = runPhrase(run, today, !!planStart);
  const summary = `Vamos a planear ${mealsPhrase(d)}`;
  // iOS doesn't read live regions: VoiceOver hears the new run when it changes.
  const said = useRef(`${summary}. ${phrase}`);
  useEffect(() => {
    const now = `${summary}. ${phrase}`;
    if (now === said.current) return;
    said.current = now;
    AccessibilityInfo.announceForAccessibility(now);
  }, [summary, phrase]);

  const entering = slide !== 0 ? (slide > 0 ? FadeInRight : FadeInLeft).duration(280).easing(EASE_OUT_EXPO).reduceMotion(ReduceMotion.System) : undefined;

  return (
    <View>
      {!planStart && (
        <View style={table ? s.weeksTight : s.weeks}>
          <Segmented label="Qué semana planeamos" value={week} options={[...WEEK_OPTIONS]} onChange={changeWeek} />
        </View>
      )}

      <Animated.View key={monday} entering={entering}>
        <View accessibilityLabel="Qué días planeamos" style={s.days} onLayout={(e) => setRowW(e.nativeEvent.layout.width)}>
          {rowW > 0 && <Animated.View pointerEvents="none" style={[s.dayBand, { left: cell / 2, top: size / 2 - 3, width: 6 * (cell + DAY_GAP) }, band]} />}
          {days.map((day, i) => {
            const date = dayDate(day);
            const name = weekdayName(date);
            const on = i >= first && i < first + run.days;
            // Gone by, or before the first day of a week that already started: not a choice.
            const closed = day < today || (planStart !== null && day < planStart);
            const isToday = day === today;
            return (
              <DayToggle
                key={day}
                letter={rolling ? name[0] : LETTERS[i]}
                date={date.getDate()}
                today={isToday}
                label={`${name} ${date.getDate()}${isToday ? ", hoy" : ""}${closed ? ", ya pasó" : ""}`}
                hint={closed ? undefined : HINT[effect(day)]}
                on={on}
                closed={closed}
                size={size}
                slop={slop}
                inert={!closed && effect(day) === "nada"}
                onPress={() => pick(day)}
              />
            );
          })}
        </View>
      </Animated.View>

      {/* On the first run the middle of the table says it. */}
      {!table && (
        <T v="titleLg" style={s.marginTop28}>
          {summary}
        </T>
      )}
      {/* From which day to which is the strip right above (VoiceOver hears it): written out only for a week that runs past its Sunday. */}
      {rolling && (
        <T tone="muted" style={s.phrase}>
          {phrase}
        </T>
      )}
      {cut && (
        <Animated.View entering={fadeIn} exiting={FadeOut.duration(DUR.state).reduceMotion(ReduceMotion.System)} style={s.later}>
          <Stepper
            label="Después, por semana"
            description={want === 1 ? "Los lunes" : `De lunes a ${LONG_DAY[want - 1]}`}
            unit={want === 1 ? "día" : "días"}
            value={want}
            min={run.days}
            max={7}
            onChange={(weekDays) => set({ weekDays })}
          />
        </Animated.View>
      )}

      {/* The row for the next weeks comes and goes (and the phrase may wrap): the meals slide instead of jumping. */}
      <Animated.View layout={LinearTransition.duration(DUR.state).reduceMotion(ReduceMotion.System)} style={table ? s.mealsTight : s.meals}>
        <Segmented
          label="Comidas"
          value={choice}
          options={[...MEAL_OPTIONS]}
          onChange={(c) => set({ meals: c === "ambas" ? ["almuerzo", "cena"] : [c], ...(c === "ambas" ? {} : { leftovers: false }) })}
        />
        {/* Reserved room (a two-line row): this step is vertically centred, so a row that appears must not shift the days and the meals above it. */}
        <View style={table ? undefined : s.minHeight98}>
          {bothMeals(d) && (
            <Animated.View entering={fadeIn} style={s.marginTop8}>
              <Switch checked={d.leftovers} onChange={(leftovers) => set({ leftovers })} label="Cocinar de más a la noche" description="La cena alcanza para el almuerzo de mañana" />
            </Animated.View>
          )}
        </View>
      </Animated.View>
    </View>
  );
}

interface DayToggleProps {
  letter: string;
  date: number;
  today: boolean;
  label: string;
  hint?: string;
  on: boolean;
  closed: boolean;
  size: number;
  slop: number;
  /** A tap that wouldn't change anything: no haptic. */
  inert: boolean;
  onPress: () => void;
}

function DayToggle({ letter, date, today, label, hint, on, closed, size, slop, inert, onPress }: DayToggleProps) {
  const s = useStyles();
  const c = useColors();
  // The fill eases in and out like a Chip's (fill, outline and letter together) instead of snapping.
  const sel = useSelect(on);
  const press = usePress({ scale: 0.95, disabled: closed });
  const fill = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(sel.get(), [0, 1], [c.enamel, c.cobalt]),
    borderColor: interpolateColor(sel.get(), [0, 1], [c.line, c.cobalt]),
  }));
  const ink = useAnimatedStyle(() => ({ color: interpolateColor(sel.get(), [0, 1], [c.inkFaint, c.onCobalt]) }));
  return (
    <View style={s.dayCol}>
      <APressable
        // VoiceOver reads "Jueves 19, seleccionado. Tocá para planear hasta este día."
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={hint}
        accessibilityState={{ selected: on, disabled: closed }}
        disabled={closed}
        hitSlop={slop}
        {...press.handlers}
        onPress={() => {
          if (inert) return;
          tapHaptic();
          onPress();
        }}
        style={[s.day, { width: size, height: size }, closed && s.dayClosed, fill, press.style]}
      >
        <Animated.Text maxFontSizeMultiplier={1.3} style={[type.day, ink]}>
          {letter}
        </Animated.Text>
      </APressable>
      <T v="meta" tone={today ? "ink" : "faint"} weight={today ? "bold" : undefined} style={closed ? s.dateClosed : undefined} maxFontSizeMultiplier={1.3} importantForAccessibility="no" accessibilityElementsHidden>
        {date}
      </T>
      {today && <View style={s.todayDot} />}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  weeks: { marginBottom: 24 },
  weeksTight: { marginBottom: 16 },
  days: { flexDirection: "row", gap: DAY_GAP, justifyContent: "center" },
  dayCol: { flex: 1, alignItems: "center", gap: 6 },
  // Behind the circles, from the first chosen day's centre to the last one's.
  dayBand: { position: "absolute", height: 6, borderRadius: 3, backgroundColor: c.cobalt, transformOrigin: "left" },
  day: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: c.line,
  },
  dayClosed: { opacity: 0.35, borderStyle: "dashed" },
  dateClosed: { opacity: 0.5 },
  todayDot: { position: "absolute", bottom: -8, width: 4, height: 4, borderRadius: 2, backgroundColor: c.accent },
  marginTop28: { marginTop: 28 },
  phrase: { marginTop: 4 },
  later: { marginTop: 16 },
  meals: { marginTop: 12 },
  mealsTight: { marginTop: 18 },
  minHeight98: { minHeight: 98 },
  marginTop8: { marginTop: 8 },
}));
