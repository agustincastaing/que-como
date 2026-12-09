// The week's money lines: Semana's figure and what a swap changes (the swap itself: lib/__tests__/swap-cost.test.ts).

import { offersBudgetFix, swapPriceText, weekTotalText } from "@/features/plan/money";
import type { CartResponse, ResolvedLine } from "@/lib/cart";
import { formatArs } from "@/lib/format";

describe("swapPriceText", () => {
  it("at the store's prices: the exact change in the week", () => {
    expect(swapPriceText({ week: -2_386, estimated: false })).toEqual({ text: `${formatArs(2_386)} menos en la semana`, cheaper: true });
    expect(swapPriceText({ week: 40, estimated: false })).toEqual({ text: `${formatArs(40)} más en la semana`, cheaper: false });
    expect(swapPriceText({ week: 0, estimated: false })).toEqual({ text: "mismo precio", cheaper: false });
  });
  it("with part of it at our estimate: «unos», rounded to $ 100", () => {
    expect(swapPriceText({ week: 7_380, estimated: true })).toEqual({ text: `unos ${formatArs(7_400)} más en la semana`, cheaper: false });
    expect(swapPriceText({ week: -1_249, estimated: true })).toEqual({ text: `unos ${formatArs(1_200)} menos en la semana`, cheaper: true });
    expect(swapPriceText({ week: 40, estimated: true })).toEqual({ text: "mismo precio", cheaper: false });
  });
});

const data = (lines: Pick<ResolvedLine, "status">[]) => ({ lines }) as unknown as CartResponse;
const ok = { status: "ok" } as const;
const notFound = { status: "not-found" } as const;

describe("weekTotalText: Semana's figure", () => {
  it("is the store's when every price is in", () => {
    expect(weekTotalText({ total: 58_468, isLive: true, estimated: false, data: data([ok, ok]) }, "Coto Digital")).toEqual({ amount: `${formatArs(58_468)} en Coto Digital`, estimated: false, note: null });
  });
  it("says «estimado» once (no «Unos» on top) while part of it is our estimate", () => {
    expect(weekTotalText({ total: 52_700, isLive: true, estimated: true, data: data([ok]) }, "Coto Digital")).toEqual({ amount: `${formatArs(52_700)} en Coto Digital`, estimated: true, note: "estimado" });
    // Nothing from the store yet: no store named.
    expect(weekTotalText({ total: 52_700, isLive: false, estimated: true, data: null }, "Coto Digital")).toEqual({ amount: `${formatArs(52_700)}`, estimated: true, note: "estimado" });
  });
  it("says how many products the store doesn't carry: they count at our estimate", () => {
    expect(weekTotalText({ total: 58_468, isLive: true, estimated: false, data: data([ok, notFound, notFound]) }, "Coto Digital")).toEqual({
      amount: `${formatArs(58_468)} en Coto Digital`,
      estimated: false,
      note: "2 productos a precio estimado",
    });
    expect(weekTotalText({ total: 58_468, isLive: true, estimated: false, data: data([ok, notFound]) }, "Coto Digital").note).toBe("1 producto a precio estimado");
  });
});

describe("offersBudgetFix", () => {
  const cart = (total: number, over = {}) => ({ total, isLive: true, status: "ok" as const, ...over });
  it("when the week is well over its budget, at the store's prices", () => {
    expect(offersBudgetFix(cart(63_736), 50_000)).toBe(true);
    expect(offersBudgetFix(cart(52_000), 50_000)).toBe(false);
    expect(offersBudgetFix(cart(63_736), null)).toBe(false);
    expect(offersBudgetFix(cart(63_736, { isLive: false }), 50_000)).toBe(false);
    expect(offersBudgetFix({ ...cart(63_736), status: "loading" }, 50_000)).toBe(false);
  });
});
