// A value plus its listeners: the module-level stores (app state, promos feed,
// reminders, cart cache, UI marks) all read from React through this.

import { useSyncExternalStore } from "react";

export interface Store<T> {
  get: () => T;
  /** Replace the value (or update it from the current one) and notify, even when it didn't change. */
  set: (next: T | ((v: T) => T)) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      value = typeof next === "function" ? (next as (v: T) => T)(value) : next;
      listeners.forEach((l) => l());
    },
    subscribe(l) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}

/** The store's value; `server` is what a server render (web export) sees, the current value by default. */
export function useStore<T>(store: Store<T>, server?: T): T {
  return useSyncExternalStore(store.subscribe, store.get, server === undefined ? store.get : () => server);
}
