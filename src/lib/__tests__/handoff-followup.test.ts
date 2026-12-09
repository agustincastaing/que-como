// «¿Llegó todo al carrito?»: asked once, only after the store was opened and the person came back.

import {
  askAfterCoto,
  cancelHandoff,
  currentFollowUp,
  endFollowUp,
  browserClosed,
  FOLLOW_UP_MAX_MS,
  followUpStep,
  laterFollowUp,
  MIN_AWAY_MS,
  missingNames,
  onAppStateChange,
  type Pending,
  resetFollowUp,
  startHandoff,
  SETTLE_MS,
  leftInCart,
  noteSent,
  sentAmounts,
  SENT_MAX_MS,
  setSent,
} from "@/lib/handoff-followup";
import { isMidTask } from "@/lib/mid-task";

const T0 = 1_761_800_000_000;
const handoff = { short: "Carrefour", missing: ["Polenta"], listText: "Lista" };
const pending = (away: boolean, at = T0): Pending => ({ ...handoff, at, away });

describe("followUpStep", () => {
  it("does nothing without a handoff", () => {
    expect(followUpStep(null, "active", T0)).toEqual({ pending: null, ask: null });
    expect(followUpStep(null, "background", T0)).toEqual({ pending: null, ask: null });
  });

  it("marks the handoff away when the app goes to the background", () => {
    expect(followUpStep(pending(false), "background", T0 + 1000)).toEqual({ pending: pending(true), ask: null });
  });

  it("asks when the app is active again after being away, and only once", () => {
    const { pending: next, ask } = followUpStep(pending(true), "active", T0 + 3 * 60_000);
    expect(ask).toEqual({ ...handoff, at: T0 });
    expect(next).toBeNull();
  });

  it("doesn't ask on an active without having left (the openURL promise, an alert)", () => {
    expect(followUpStep(pending(false), "active", T0 + 500)).toEqual({ pending: pending(false), ask: null });
  });

  it("ignores a brief inactive (Control Center, «Abrir en…?»)", () => {
    expect(followUpStep(pending(false), "inactive", T0 + 500)).toEqual({ pending: pending(false), ask: null });
    expect(followUpStep(pending(true), "inactive", T0 + 500)).toEqual({ pending: pending(true), ask: null });
  });

  it("back in seconds (checking something), it waits for the next return", () => {
    const soon = followUpStep(pending(true), "active", T0 + MIN_AWAY_MS - 1);
    expect(soon).toEqual({ pending: pending(false), ask: null });
    const away = followUpStep(soon.pending, "background", T0 + MIN_AWAY_MS + 1000).pending;
    expect(followUpStep(away, "active", T0 + 10 * 60_000).ask).toEqual({ ...handoff, at: T0 });
  });

  it("doesn't ask someone coming back hours later, and forgets the handoff", () => {
    expect(followUpStep(pending(true), "active", T0 + FOLLOW_UP_MAX_MS + 1)).toEqual({ pending: null, ask: null });
    expect(followUpStep(pending(true), "active", T0 + FOLLOW_UP_MAX_MS).ask).not.toBeNull();
  });
});

describe("the follow-up store", () => {
  beforeEach(resetFollowUp);

  it("Carrefour → Safari → back: asks once", () => {
    startHandoff(handoff, T0);
    onAppStateChange("inactive", T0 + 100);
    onAppStateChange("background", T0 + 300);
    expect(currentFollowUp()).toBeNull();
    onAppStateChange("active", T0 + 120_000);
    expect(currentFollowUp()).toEqual({ ...handoff, at: T0 });
    endFollowUp();
    expect(currentFollowUp()).toBeNull();
    // Leaving and coming back again doesn't ask again.
    onAppStateChange("background", T0 + 200_000);
    onAppStateChange("active", T0 + 300_000);
    expect(currentFollowUp()).toBeNull();
  });

  it("a store that didn't open asks nothing later", () => {
    startHandoff(handoff, T0);
    cancelHandoff();
    onAppStateChange("background", T0 + 1000);
    onAppStateChange("active", T0 + 5000);
    expect(currentFollowUp()).toBeNull();
  });

  it("a new handoff replaces the question on screen", () => {
    startHandoff(handoff, T0);
    onAppStateChange("background", T0 + 1000);
    onAppStateChange("active", T0 + 5 * 60_000);
    expect(currentFollowUp()).not.toBeNull();
    startHandoff({ ...handoff, short: "Día" }, T0 + 10 * 60_000);
    expect(currentFollowUp()).toBeNull();
    onAppStateChange("background", T0 + 11 * 60_000);
    onAppStateChange("active", T0 + 20 * 60_000);
    expect(currentFollowUp()?.short).toBe("Día");
  });
});

describe("an OTA reload never drops the question", () => {
  beforeEach(resetFollowUp);

  it("holds reloads off from the handoff until it's answered", () => {
    expect(isMidTask()).toBe(false);
    startHandoff(handoff, T0);
    expect(isMidTask()).toBe(true);
    onAppStateChange("background", T0 + 1000);
    onAppStateChange("active", T0 + 20 * 60_000);
    expect(currentFollowUp()).not.toBeNull();
    expect(isMidTask()).toBe(true);
    endFollowUp();
    expect(isMidTask()).toBe(false);
  });

  it("lets go when the store didn't open, when it's too late, and on «Borrar mis datos»", () => {
    startHandoff(handoff, T0);
    cancelHandoff();
    expect(isMidTask()).toBe(false);
    startHandoff(handoff, T0);
    onAppStateChange("background", T0 + 1000);
    onAppStateChange("active", T0 + FOLLOW_UP_MAX_MS + 1);
    expect(isMidTask()).toBe(false);
    startHandoff(handoff, T0);
    resetFollowUp();
    expect(isMidTask()).toBe(false);
  });

  it("a question nobody saw is dropped (and let go) once the window is over", () => {
    startHandoff(handoff, T0);
    onAppStateChange("background", T0 + 1000);
    onAppStateChange("active", T0 + 5 * 60_000);
    expect(currentFollowUp()).not.toBeNull();
    onAppStateChange("background", T0 + FOLLOW_UP_MAX_MS);
    onAppStateChange("active", T0 + FOLLOW_UP_MAX_MS + 1);
    expect(currentFollowUp()).toBeNull();
    expect(isMidTask()).toBe(false);
  });
});

describe("in-app browser (the system couldn't take the link)", () => {
  beforeEach(() => {
    resetFollowUp();
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  it("asks when it closes, after the handoff sheet is out of the way, without the app ever leaving", () => {
    startHandoff(handoff, T0);
    browserClosed(T0 + 60_000);
    expect(currentFollowUp()).toBeNull();
    jest.advanceTimersByTime(SETTLE_MS);
    expect(currentFollowUp()).toEqual({ ...handoff, at: T0 });
    // Not again on the next unrelated return.
    endFollowUp();
    onAppStateChange("background", T0 + 5 * 60_000);
    onAppStateChange("active", T0 + 10 * 60_000);
    expect(currentFollowUp()).toBeNull();
  });

  it("a new handoff in the meantime wins", () => {
    startHandoff(handoff, T0);
    browserClosed(T0 + 1000);
    startHandoff({ ...handoff, short: "Día" }, T0 + 2000);
    jest.advanceTimersByTime(SETTLE_MS);
    expect(currentFollowUp()).toBeNull();
  });
});

describe("«Después lo veo»", () => {
  beforeEach(resetFollowUp);

  it("asks once more on the next return, and only once", () => {
    startHandoff(handoff, T0);
    onAppStateChange("background", T0 + 1000);
    onAppStateChange("active", T0 + 5 * 60_000);
    laterFollowUp(currentFollowUp(), T0 + 5 * 60_000);
    expect(currentFollowUp()).toBeNull();
    expect(isMidTask()).toBe(true);
    onAppStateChange("background", T0 + 30 * 60_000);
    onAppStateChange("active", T0 + 40 * 60_000);
    expect(currentFollowUp()).toMatchObject({ short: "Carrefour", again: true });
    laterFollowUp(currentFollowUp(), T0 + 40 * 60_000);
    onAppStateChange("background", T0 + 50 * 60_000);
    onAppStateChange("active", T0 + 60 * 60_000);
    expect(currentFollowUp()).toBeNull();
    expect(isMidTask()).toBe(false);
  });

  it("not past the 3 h window", () => {
    laterFollowUp({ ...handoff, at: T0 }, T0 + FOLLOW_UP_MAX_MS + 1);
    onAppStateChange("background", T0 + FOLLOW_UP_MAX_MS + 2);
    onAppStateChange("active", T0 + FOLLOW_UP_MAX_MS + 3);
    expect(currentFollowUp()).toBeNull();
  });
});

describe("Coto", () => {
  it("asks only if something went into the cart", () => {
    expect(askAfterCoto({ added: 3 })).toBe(true);
    expect(askAfterCoto({ added: 0 })).toBe(false);
    expect(askAfterCoto(null)).toBe(false);
    expect(askAfterCoto(undefined)).toBe(false);
  });

  it("lists what didn't go in once: not found, failed and never tried", () => {
    expect(missingNames(["Polenta", "Merluza"], ["Merluza", "Queso"])).toEqual(["Polenta", "Merluza", "Queso"]);
    expect(missingNames(["Polenta"], ["Queso"], ["Arroz", "Polenta"])).toEqual(["Polenta", "Queso", "Arroz"]);
    expect(missingNames([], [])).toEqual([]);
  });
});

describe("what a cart link already put in the store's cart", () => {
  const limon = { sku: "1", name: "Limón", qty: 2 };
  const papa = { sku: "2", name: "Papa", qty: 1 };

  it("names what left the list since, and what it asks less of", () => {
    noteSent("carrefour", [limon, papa]);
    expect(sentAmounts("carrefour")).toEqual({ 1: 2, 2: 1 });
    expect(leftInCart("carrefour", [limon, papa])).toEqual([]);
    expect(leftInCart("carrefour", [papa])).toEqual(["Limón"]);
    expect(leftInCart("dia", [papa])).toEqual([]);
    // Sent again without it: it's still in there.
    noteSent("carrefour", [papa]);
    expect(leftInCart("carrefour", [papa])).toEqual(["Limón"]);
    expect(leftInCart("carrefour", [{ ...limon, qty: 1 }, papa])).toEqual(["Limón (ahora 1 en vez de 2)"]);
    // The link never lowers an amount.
    noteSent("carrefour", [{ ...limon, qty: 1 }, papa]);
    expect(leftInCart("carrefour", [{ ...limon, qty: 1 }, papa])).toEqual(["Limón (ahora 1 en vez de 2)"]);
    // A day later that cart was bought, or nobody is thinking of it.
    expect(leftInCart("carrefour", [papa], Date.now() + SENT_MAX_MS + 1)).toEqual([]);
  });

  it("«¿Llegó todo?» answered doesn't empty the store's cart: sending it again still warns", () => {
    noteSent("carrefour", [limon, papa]);
    startHandoff(handoff, T0);
    endFollowUp();
    expect(leftInCart("carrefour", [papa])).toEqual(["Limón"]);
  });

  it("loading from inside the site replaces the last list", () => {
    setSent("jumbo", [limon, papa]);
    setSent("jumbo", [papa]);
    expect(sentAmounts("jumbo")).toEqual({ 2: 1 });
  });

  it("«Borrar mis datos» forgets it", () => {
    noteSent("dia", [limon]);
    resetFollowUp();
    expect(leftInCart("dia", [])).toEqual([]);
  });
});
