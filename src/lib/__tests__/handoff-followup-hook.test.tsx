// The hook Compras mounts: app-state changes feed the follow-up, and «active»
// waits SETTLE_MS (the handoff sheet may still be closing) before it asks.

import { act } from "react";
import { AppState, type AppStateStatus } from "react-native";
import { createRoot } from "test-renderer";
import { type Handoff, resetFollowUp, SETTLE_MS, startHandoff, useHandoffFollowUp } from "@/lib/handoff-followup";

const listeners = new Set<(s: AppStateStatus) => void>();
const remove = jest.fn();

let seen: Handoff | null = null;
const see = (h: Handoff | null) => {
  seen = h;
};
function Probe({ onSee }: { onSee: (h: Handoff | null) => void }) {
  onSee(useHandoffFollowUp());
  return null;
}

const emit = (s: AppStateStatus) => act(() => listeners.forEach((l) => l(s)));
const handoff = { short: "Carrefour", missing: [], listText: "Lista" };

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(1_761_800_000_000);
  listeners.clear();
  remove.mockClear();
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, l) => {
    listeners.add(l as (s: AppStateStatus) => void);
    return {
      remove: () => {
        remove();
        listeners.delete(l as (s: AppStateStatus) => void);
      },
    } as ReturnType<typeof AppState.addEventListener>;
  });
  resetFollowUp();
  seen = null;
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function mount() {
  const root = createRoot();
  await act(async () => root.render(<Probe onSee={see} />));
  return root;
}

it("asks SETTLE_MS after coming back, not before", async () => {
  const root = await mount();
  startHandoff(handoff);
  emit("background");
  jest.setSystemTime(Date.now() + 5 * 60_000);
  emit("active");
  expect(seen).toBeNull();
  act(() => jest.advanceTimersByTime(SETTLE_MS - 1));
  expect(seen).toBeNull();
  act(() => jest.advanceTimersByTime(1));
  expect(seen).toMatchObject({ short: "Carrefour" });
  act(() => root.unmount());
});

it("leaving again within SETTLE_MS cancels the pending «active» (clearTimeout): it asks on the real return", async () => {
  const root = await mount();
  startHandoff(handoff);
  emit("background");
  jest.setSystemTime(Date.now() + 5 * 60_000);
  emit("active");
  emit("background");
  act(() => jest.advanceTimersByTime(SETTLE_MS * 2));
  expect(seen).toBeNull();
  emit("active");
  act(() => jest.advanceTimersByTime(SETTLE_MS));
  expect(seen).not.toBeNull();
  act(() => root.unmount());
});

it("unmounting removes the listener and the settle timer", async () => {
  const root = await mount();
  startHandoff(handoff);
  emit("background");
  jest.setSystemTime(Date.now() + 5 * 60_000);
  emit("active");
  act(() => root.unmount());
  expect(remove).toHaveBeenCalledTimes(1);
  expect(listeners.size).toBe(0);
  act(() => jest.advanceTimersByTime(SETTLE_MS));
  // The timer died with the screen: the handoff is still pending for whoever mounts next.
  const again = await mount();
  expect(seen).toBeNull();
  emit("background");
  emit("active");
  act(() => jest.advanceTimersByTime(SETTLE_MS));
  expect(seen).toMatchObject({ short: "Carrefour" });
  act(() => again.unmount());
});
