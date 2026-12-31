// The reminders offer: once, only when they were never set, never against a denied permission.

const mockPerm = { current: { granted: false, canAskAgain: true } as { granted: boolean; canAskAgain: boolean } };
const mockRequest = jest.fn(async () => ({ granted: true, canAskAgain: true }));
jest.mock("expo-notifications", () => ({
  getPermissionsAsync: jest.fn(async () => mockPerm.current),
  requestPermissionsAsync: () => mockRequest(),
  cancelAllScheduledNotificationsAsync: jest.fn(async () => {}),
  IosAuthorizationStatus: { PROVISIONAL: 3, EPHEMERAL: 4 },
}));

import AsyncStorage from "@react-native-async-storage/async-storage";
import { act } from "react";
import { createRoot } from "test-renderer";
import { catalog } from "@/lib/catalog";
import { disableReminders } from "@/lib/notifications";
import { canOfferReminders, markReminderOfferAnswered, type OfferInputs, pitchRows, resetReminderOffer, useReminderOffer, pitchLine } from "@/lib/reminder-offer";

const base: OfferInputs = { enabled: false, chosen: false, permission: "undetermined", answered: false };

describe("canOfferReminders", () => {
  it("offers to someone who never set them, with a permission still to ask", () => {
    expect(canOfferReminders(base)).toBe(true);
  });

  it("offers when the OS already allows (a promo reminder asked before) but they're off", () => {
    expect(canOfferReminders({ ...base, permission: "granted" })).toBe(true);
  });

  it("never when the permission is denied: Vos explains how to turn it on", () => {
    expect(canOfferReminders({ ...base, permission: "denied" })).toBe(false);
  });

  it("never when they're on", () => {
    expect(canOfferReminders({ ...base, enabled: true })).toBe(false);
  });

  it("never once the person used the switch in Vos (on or off)", () => {
    expect(canOfferReminders({ ...base, chosen: true })).toBe(false);
  });

  it("never after an answer («Activar avisos» or «Ahora no»)", () => {
    expect(canOfferReminders({ ...base, answered: true })).toBe(false);
  });

  it("not while anything is still loading", () => {
    for (const k of ["enabled", "chosen", "permission", "answered"] as const) expect(canOfferReminders({ ...base, [k]: null })).toBe(false);
  });
});

describe("useReminderOffer", () => {
  type Offer = ReturnType<typeof useReminderOffer>;
  let latest: Offer | null = null;
  const see = (o: Offer) => {
    latest = o;
  };
  function Probe({ active = true, onOffer }: { active?: boolean; onOffer: (o: Offer) => void }) {
    onOffer(useReminderOffer(active));
    return null;
  }
  async function mount(active = true) {
    const root = createRoot();
    await act(async () => root.render(<Probe active={active} onOffer={see} />));
    // Let the storage and permission reads settle.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    return root;
  }

  beforeEach(async () => {
    await AsyncStorage.clear();
    resetReminderOffer();
    mockPerm.current = { granted: false, canAskAgain: true };
    mockRequest.mockClear();
    latest = null;
  });

  it("offers on a fresh install", async () => {
    const root = await mount();
    expect(latest?.offer).toBe(true);
    root.unmount();
  });

  it("reads nothing and offers nothing while inactive", async () => {
    const root = await mount(false);
    expect(latest?.offer).toBe(false);
    root.unmount();
  });

  it("«Ahora no» is for good, also after a restart", async () => {
    const root = await mount();
    await act(async () => latest!.dismiss());
    expect(latest?.offer).toBe(false);
    expect(await AsyncStorage.getItem("que-como:reminders-offer")).toBe("1");
    root.unmount();
    resetReminderOffer();
    const again = await mount();
    expect(latest?.offer).toBe(false);
    again.unmount();
  });

  it("«Activar avisos» asks the OS and turns them on, like the switch in Vos", async () => {
    const root = await mount();
    let res: string | undefined;
    await act(async () => {
      res = await latest!.accept();
    });
    expect(mockRequest).toHaveBeenCalledTimes(1);
    expect(res).toBe("granted");
    expect(await AsyncStorage.getItem("que-como:reminders")).toBe("1");
    expect(latest?.offer).toBe(false);
    root.unmount();
  });

  it("isn't offered when the person turned them off in Vos", async () => {
    await AsyncStorage.setItem("que-como:reminders", "0");
    const root = await mount();
    expect(latest?.offer).toBe(false);
    root.unmount();
  });

  it("isn't offered with the permission denied", async () => {
    mockPerm.current = { granted: false, canAskAgain: false };
    const root = await mount();
    expect(latest?.offer).toBe(false);
    root.unmount();
  });

  it("marking it answered elsewhere hides it here", async () => {
    const root = await mount();
    await act(async () => markReminderOfferAnswered());
    expect(latest?.offer).toBe(false);
    root.unmount();
  });

  // A reset re-runs the reads (storage, permission, the switch): a few turns of the event loop.
  const flush = () =>
    act(async () => {
      for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    });

  it("a reset («Borrar mis datos») offers again on a screen that stays mounted", async () => {
    const root = await mount();
    await act(async () => latest!.dismiss());
    expect(latest?.offer).toBe(false);
    // As wipeAll does: the reminders off, every key gone, then the offer reset.
    await act(async () => disableReminders({ keepAsked: false }));
    await AsyncStorage.clear();
    await act(async () => resetReminderOffer());
    await flush();
    expect(latest?.offer).toBe(true);
    root.unmount();
  });

  it("a read started before a reset never writes its old answer after it", async () => {
    await act(async () => disableReminders({ keepAsked: false }));
    await AsyncStorage.clear();
    await AsyncStorage.setItem("que-como:reminders-offer", "1");
    // The first read is slow: it resolves only after the wipe.
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const getItem = AsyncStorage.getItem;
    const spy = jest.spyOn(AsyncStorage, "getItem").mockImplementationOnce(async (k: string) => {
      const v = await getItem(k);
      await gate;
      return v;
    });
    const root = await mount();
    await AsyncStorage.clear();
    // The old read («1») lands right after the reset, before the new one.
    await act(async () => {
      resetReminderOffer();
      release();
    });
    await flush();
    expect(latest?.offer).toBe(true);
    spy.mockRestore();
    root.unmount();
  });
});

describe("pitchLine and pitchRows", () => {
  const idOf = (protein: string) => catalog.recipes.find((r) => r.protein === protein)!.id;
  const beef = { recipeId: idOf("vacuna"), fromLeftovers: false };
  const beans = { recipeId: idOf("legumbres"), fromLeftovers: false };

  it("with something that may be frozen, the freezer is part of it", () => {
    expect(pitchLine([beans, beef], "Coto").replace(/\u00a0/g, " ")).toBe("Cuándo comprar y si hay promo en Coto, qué descongelar, qué cocinar y cuándo armar la que viene. Como mucho un aviso por día.");
    expect(pitchRows([beef], "Coto").map((r) => r.text)).toEqual([
      "Cuándo comprar, y si hay descuento en Coto",
      "Qué sacar del freezer, la noche antes",
      "Qué toca cocinar, un par de veces por semana",
      "Cuándo armar la semana que viene",
    ]);
  });

  it("without it (or only as leftovers), no freezer promised", () => {
    const meals = [beans, { ...beef, fromLeftovers: true }];
    expect(pitchLine(meals, null)).toMatch(/^Cuándo comprar, qué cocinar/);
    expect(pitchLine(meals, "Coto").replace(/\u00a0/g, " ")).toBe("Cuándo comprar y si hay promo en Coto, qué cocinar y cuándo armar la que viene. Como mucho un aviso por día.");
    expect(pitchRows(meals, "Coto").map((r) => r.kind)).toEqual(["buy", "cook", "plan"]);
  });
});
