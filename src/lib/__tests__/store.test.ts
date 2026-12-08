import { createStore } from "@/lib/store";

describe("createStore", () => {
  it("sets values or updates and notifies every listener until it unsubscribes", () => {
    const store = createStore(1);
    const seen: number[] = [];
    const off = store.subscribe(() => seen.push(store.get()));
    store.set(2);
    store.set((v) => v * 10);
    off();
    store.set(5);
    expect(seen).toEqual([2, 20]);
    expect(store.get()).toBe(5);
  });

  it("notifies even when the value is the same (a version bump without a new value)", () => {
    const store = createStore("a");
    const l = jest.fn();
    store.subscribe(l);
    store.set((v) => v);
    expect(l).toHaveBeenCalledTimes(1);
  });
});
