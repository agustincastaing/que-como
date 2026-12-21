// The last step of "Armando tu semana": the plates leave the table and land on their day in Semana. The two
// are different screens, so the plates cross over in a layer above them (Flight.tsx): the generating screen
// says where each one is, Semana's photos say where they go and stay hidden until theirs lands.

import { useCallback, useEffect, useRef } from "react";
import type { HostInstance } from "react-native";
import { createStore, useStore } from "@/lib/store";

export interface FlyingPlate {
  /** slotKey of the meal in the week. */
  slot: string;
  recipeId: string;
  /** Centre and diameter on the table, in window points. */
  x: number;
  y: number;
  size: number;
}

export interface Landing {
  /** Top left corner and size of the photo, in window points. */
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

interface FlightState {
  plates: FlyingPlate[];
  landings: Record<string, Landing>;
  /** The photos that already show: their plate landed, or never had where to. */
  landed: string[];
}

const flight = createStore<FlightState | null>(null);
export const useFlight = () => useStore(flight);

/** A photo that never says where it is (off screen, a slow start) can't keep Semana's hidden: past this they all show. */
export const FLIGHT_MAX_MS = 3200;
let guard: ReturnType<typeof setTimeout> | undefined;

export function startFlight(plates: FlyingPlate[]) {
  clearTimeout(guard);
  flight.set({ plates, landings: {}, landed: [] });
  guard = setTimeout(endFlight, FLIGHT_MAX_MS);
}

export function endFlight() {
  clearTimeout(guard);
  if (flight.get()) flight.set(null);
}

export function setLanding(slot: string, at: Landing) {
  flight.set((f) => (f ? { ...f, landings: { ...f.landings, [slot]: at } } : f));
}

export function land(slot: string) {
  flight.set((f) => (f && !f.landed.includes(slot) ? { ...f, landed: [...f.landed, slot] } : f));
}

/** A photo's position settles a moment after its first layout (the list's top inset arrives with it). */
const MEASURE_MS = 90;

/**
 * For a photo in Semana: `hidden` while its plate is on the way, `ref` and `onLayout` on the view that has the
 * photo's exact box. Outside a flight it does nothing.
 */
export function useLanding(slot: string, recipeId: string, radius: number) {
  const f = useFlight();
  const mine = !!f?.plates.some((p) => p.slot === slot && p.recipeId === recipeId);
  const hidden = mine && !f!.landed.includes(slot);
  const ref = useRef<HostInstance>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onLayout = useCallback(() => {
    if (!mine) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      ref.current?.measureInWindow((x, y, width, height) => {
        if (width > 0 && height > 0) setLanding(slot, { x, y, width, height, radius });
      });
    }, MEASURE_MS);
  }, [mine, slot, radius]);
  return { hidden, ref, onLayout };
}
