// Where the table is on the screen, how big, and how it turns. One set of shared values that every plate,
// chair and the cloth read on the UI thread, so the whole table moves as one thing.

import { useIsFocused } from "expo-router";
import { useEffect, useState } from "react";
import { ReduceMotion, type SharedValue, useFrameCallback, useReducedMotion, useSharedValue, withSpring } from "react-native-reanimated";

export interface Shot {
  /** Centre, in window points. */
  x: number;
  y: number;
  /** Radius. */
  r: number;
  /** The white middle, as a share of the radius. */
  hub: number;
  /** How fast it turns on its own (radians per second). */
  spin: number;
}

export interface Camera {
  x: SharedValue<number>;
  y: SharedValue<number>;
  r: SharedValue<number>;
  hub: SharedValue<number>;
  /** The table's angle (radians). */
  rot: SharedValue<number>;
  /** Speed a finger left it with; it dies out. */
  push: SharedValue<number>;
  /** A finger is on it. */
  held: SharedValue<boolean>;
}

/** Where a screen left the table, for the next one to pick it up in the same place. */
export interface Placed {
  x: number;
  y: number;
  r: number;
  hub: number;
  rot: number;
  push: number;
}

const MOVE = { mass: 1, stiffness: 120, damping: 21, reduceMotion: ReduceMotion.System } as const;
const FRICTION = 1.7;

let placed: { at: number; value: Placed } | null = null;
/** A hand-over is for the screen that opens right now, not for one opened later. */
const PLACED_MS = 1500;

export function placedNow(cam: Camera): Placed {
  return { x: cam.x.get(), y: cam.y.get(), r: cam.r.get(), hub: cam.hub.get(), rot: cam.rot.get(), push: cam.push.get() };
}

/** Call right before navigating to a screen with the table on it. */
export function handTable(cam: Camera, push?: number) {
  placed = { at: Date.now(), value: { ...placedNow(cam), ...(push === undefined ? {} : { push }) } };
}

export function takeTable(): Placed | null {
  const p = placed;
  placed = null;
  return p && Date.now() - p.at < PLACED_MS ? p.value : null;
}

/** The camera, gliding to `shot` when it changes. `from`: where the previous screen left the table. `on`: there is a table to turn. */
export function useCamera(shot: Shot, from: Placed | null = null, on = true): Camera {
  const x = useSharedValue(from?.x ?? shot.x);
  const y = useSharedValue(from?.y ?? shot.y);
  const r = useSharedValue(from?.r ?? shot.r);
  const hub = useSharedValue(from?.hub ?? shot.hub);
  const rot = useSharedValue(from?.rot ?? 0);
  const push = useSharedValue(from?.push ?? 0);
  const held = useSharedValue(false);
  const spin = useSharedValue(shot.spin);
  const reduced = useReducedMotion();
  const focused = useIsFocused();

  useEffect(() => {
    x.set(withSpring(shot.x, MOVE));
    y.set(withSpring(shot.y, MOVE));
    r.set(withSpring(shot.r, MOVE));
    hub.set(withSpring(shot.hub, MOVE));
    spin.set(withSpring(shot.spin, MOVE));
  }, [shot.x, shot.y, shot.r, shot.hub, shot.spin, x, y, r, hub, spin]);

  const turning = useFrameCallback((frame) => {
    if (held.get()) return;
    const dt = Math.min(0.05, (frame.timeSincePreviousFrame ?? 16) / 1000);
    const p = push.get() * Math.exp(-FRICTION * dt);
    push.set(p);
    rot.set(rot.get() + (p + spin.get()) * dt);
  }, false);
  // Still with Reduce Motion, and while another screen covers it.
  useEffect(() => {
    turning.setActive(on && focused && !reduced);
    return () => turning.setActive(false);
  }, [turning, on, focused, reduced]);

  const [cam] = useState<Camera>(() => ({ x, y, r, hub, rot, push, held }));
  return cam;
}
