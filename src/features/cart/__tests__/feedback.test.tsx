// Crossing the budget is felt once: only when something the person did takes the total over it,
// judged when the cart has settled, and a tap that crosses gives the warning instead of its tick.

import { act } from "react";
import { createRoot } from "test-renderer";
import { notifyHaptic, tapHaptic } from "@/components/ui";
import { completesAisle, crossesBudget, useBudgetCrossing } from "@/features/cart/feedback";
import type { AisleGroup, DisplayLine } from "@/features/cart/model";

jest.mock("@/components/ui", () => ({ notifyHaptic: jest.fn(), tapHaptic: jest.fn() }));

const line = (ingredientId: string, have = false) => ({ ingredientId, have }) as unknown as DisplayLine;
const aisle = (id: string, lines: DisplayLine[]) => ({ id, label: id, lines, total: 0 }) as unknown as AisleGroup;

describe("completesAisle", () => {
  const groups = [aisle("verduleria", [line("tomate"), line("cebolla", true)]), aisle("almacen", [line("arroz"), line("fideos")])];
  it("is the tick that leaves every row of its aisle ticked", () => {
    expect(completesAisle(groups, "tomate")).toBe(true);
    expect(completesAisle(groups, "arroz")).toBe(false);
  });
  it("is false for a row it can't find", () => expect(completesAisle(groups, "leche")).toBe(false));
});

describe("crossesBudget", () => {
  it("only from within the budget to over it", () => {
    expect(crossesBudget(90, 101, 100)).toBe(true);
    expect(crossesBudget(100, 101, 100)).toBe(true);
    expect(crossesBudget(90, 100, 100)).toBe(false);
    expect(crossesBudget(110, 120, 100)).toBe(false);
    expect(crossesBudget(110, 90, 100)).toBe(false);
  });
  it("never without a budget", () => expect(crossesBudget(0, 1e9, null)).toBe(false));
});

describe("useBudgetCrossing", () => {
  type Args = { total: number; budget: number | null; settled: boolean; store: string };
  let arm: (o?: { tap?: boolean }) => void = () => {};
  function Probe(props: Args) {
    arm = useBudgetCrossing(props).arm;
    return null;
  }
  const warnings = () => (notifyHaptic as jest.Mock).mock.calls.filter(([k]) => k === "warning").length;
  const taps = () => (tapHaptic as jest.Mock).mock.calls.length;

  async function mount(first: Args) {
    const root = createRoot();
    await act(async () => root.render(<Probe {...first} />));
    return { set: (a: Args) => act(async () => root.render(<Probe {...a} />)), root };
  }

  beforeEach(() => jest.clearAllMocks());

  it("says nothing on load, when prices arrive or refresh, even over the budget", async () => {
    const { set } = await mount({ total: 0, budget: 100, settled: false, store: "coto" });
    await set({ total: 90, budget: 100, settled: true, store: "coto" });
    await set({ total: 90, budget: 100, settled: false, store: "coto" });
    await set({ total: 130, budget: 100, settled: true, store: "coto" });
    expect(warnings()).toBe(0);
    expect(taps()).toBe(0);
  });

  it("a tap that takes the total over warns instead of ticking, once; back under says nothing", async () => {
    const { set } = await mount({ total: 90, budget: 100, settled: true, store: "coto" });
    arm({ tap: true });
    await set({ total: 110, budget: 100, settled: true, store: "coto" });
    expect([warnings(), taps()]).toEqual([1, 0]);
    // Still over, a later unrelated render: nothing more.
    await set({ total: 112, budget: 100, settled: true, store: "coto" });
    arm({ tap: true });
    await set({ total: 80, budget: 100, settled: true, store: "coto" });
    expect([warnings(), taps()]).toEqual([1, 1]);
  });

  it("a tap whose new price is still loading ticks now and warns when the cart settles over", async () => {
    const { set } = await mount({ total: 90, budget: 100, settled: true, store: "coto" });
    arm({ tap: true });
    await set({ total: 95, budget: 100, settled: false, store: "coto" });
    expect([warnings(), taps()]).toEqual([0, 1]);
    await set({ total: 105, budget: 100, settled: true, store: "coto" });
    expect([warnings(), taps()]).toEqual([1, 1]);
  });

  it("switching store over the budget warns once its prices are in", async () => {
    const { set } = await mount({ total: 90, budget: 100, settled: true, store: "coto" });
    await set({ total: 85, budget: 100, settled: false, store: "dia" });
    expect(warnings()).toBe(0);
    await set({ total: 104, budget: 100, settled: true, store: "dia" });
    expect(warnings()).toBe(1);
  });

  it("a store already compared (settled on its first render) is measured from the old store's total", async () => {
    const { set } = await mount({ total: 90, budget: 100, settled: true, store: "coto" });
    await set({ total: 104, budget: 100, settled: true, store: "dia" });
    expect(warnings()).toBe(1);
  });

  it("no budget («lo más barato posible»): a tap only ticks", async () => {
    const { set } = await mount({ total: 90, budget: null, settled: true, store: "coto" });
    arm({ tap: true });
    await set({ total: 500, budget: null, settled: true, store: "coto" });
    expect([warnings(), taps()]).toEqual([0, 1]);
  });
});
