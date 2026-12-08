// When the PMF question may be asked, and what answering or putting it off saves.

import AsyncStorage from "@react-native-async-storage/async-storage";
import { answerPmf, canAskPmf, dismissPmf, PMF_MIN_AGE_MS, PMF_SNOOZE_MS, type PmfFacts, resetPmfSurvey } from "@/lib/pmf-survey";

const mockTrack = jest.fn();
jest.mock("@/lib/analytics", () => ({ ...jest.requireActual("@/lib/analytics"), track: (...args: unknown[]) => mockTrack(...args) }));

const NOW = Date.UTC(2026, 10, 19, 15);
const DAY = 86_400_000;
const facts = (f: Partial<PmfFacts> = {}): PmfFacts => ({ firstOpenAt: NOW - 3 * DAY, weeksPlanned: 1, lastCartSentAt: null, ...f });
const ask = (over: Partial<Parameters<typeof canAskPmf>[0]> = {}) => canAskPmf({ state: {}, facts: facts(), sending: true, now: NOW, ...over });

describe("canAskPmf", () => {
  it("waits for a real week: two weeks planned, or a cart sent and a week since the first open", () => {
    expect(ask()).toBe(false);
    expect(ask({ facts: facts({ weeksPlanned: 2 }) })).toBe(true);
    expect(ask({ facts: facts({ lastCartSentAt: NOW - DAY }) })).toBe(false);
    expect(ask({ facts: facts({ lastCartSentAt: NOW - DAY, firstOpenAt: NOW - PMF_MIN_AGE_MS }) })).toBe(true);
    // A week old but never sent a cart, with one week planned: not yet.
    expect(ask({ facts: facts({ firstOpenAt: NOW - 30 * DAY }) })).toBe(false);
  });

  it("never once answered; put off for 14 days by «Ahora no»", () => {
    const ready = facts({ weeksPlanned: 3 });
    expect(ask({ facts: ready, state: { answer: "muy" } })).toBe(false);
    expect(ask({ facts: ready, state: { dismissedAt: NOW - PMF_SNOOZE_MS + 1 } })).toBe(false);
    expect(ask({ facts: ready, state: { dismissedAt: NOW - PMF_SNOOZE_MS } })).toBe(true);
  });

  it("not while anything loads, nor when nothing can be sent", () => {
    const ready = facts({ weeksPlanned: 3 });
    expect(ask({ facts: ready, state: null })).toBe(false);
    expect(ask({ facts: null })).toBe(false);
    expect(ask({ facts: ready, sending: false })).toBe(false);
  });
});

describe("answers", () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    resetPmfSurvey();
    mockTrack.mockClear();
  });

  it("an answer is tracked and saved; «Ahora no» saves when", async () => {
    dismissPmf(NOW);
    answerPmf("algo");
    expect(mockTrack).toHaveBeenCalledWith("PMF Survey Answered", { answer: "algo" });
    await Promise.resolve();
    expect(JSON.parse((await AsyncStorage.getItem("que-como:pmf-survey"))!)).toEqual({ dismissedAt: NOW, answer: "algo" });
  });
});
