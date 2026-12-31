// «Hoy conviene comprar en Coto»: only what will still be true that morning, and nothing private on the lock screen.

import { addDays, dayDate, weekdayOf } from "@/lib/calendar";
import { buyDay } from "@/lib/promos/buy-day";
import { planDays } from "@/lib/promos/engine";
import type { BuyDay } from "@/lib/reminder-schedule";
import type { Issuer, Promo, UserWallet } from "@/lib/promos/types";

const TODAY = "2027-01-04";
const now = new Date(dayDate(TODAY).setHours(13));
const feed = { generatedAt: new Date(now.getTime() - 3600_000).toISOString(), staleAfter: new Date(now.getTime() + 71 * 3600_000).toISOString() };
const issuers = new Map<string, Issuer>([["galicia", { id: "galicia", name: "Banco Galicia", kind: "banco" } as Issuer]]);
const wallet: UserWallet = { methods: [{ id: "galicia:credito:visa", issuer: "galicia", kind: "credito", network: "visa" }], programs: [], status: "completo", updatedAt: now.toISOString() };
const promo = (over: Partial<Promo> = {}): Promo => ({
  id: "p",
  stores: ["coto"],
  channels: ["online"],
  weekdays: [weekdayOf(addDays(TODAY, 2))],
  benefit: { type: "porcentaje", pct: 20 },
  settlement: "reintegro",
  caps: [{ amount: 9000, period: "mes", per: "persona" }],
  requires: [{ issuers: ["galicia"], kinds: ["credito"] }],
  excludes: [],
  stacking: { withStoreOffers: "no-dice" },
  validFrom: "2027-01-01",
  validTo: "2027-01-31",
  title: "20 % con Galicia",
  conditions: ["Tope $9.000 por mes"],
  sources: [],
  verifiedAt: feed.generatedAt,
  confidence: "media",
  ...over,
}) as Promo;
/** formatArs keeps «$» and the amount together with a non-breaking space. */
const plain = (b: BuyDay | null) => b && { ...b, body: b.body.replace(/\u00a0/g, " ") };
const get = (promos: Promo[], { total = 90000, f = feed, w = wallet }: { total?: number; f?: typeof feed; w?: UserWallet } = {}) =>
  plain(buyDay({
    days: planDays({ promos, issuers, wallet: w, capUsage: [], carts: [{ store: "coto", total, aisles: {} }], days: [0, 1, 2, 3, 4].map((n) => addDays(TODAY, n)), today: TODAY }),
    store: "coto",
    wallet: w,
    feed: f,
    now,
  }));

it("says the store and what comes back at most, with a promo confirmed by a single source", () => {
  expect(get([promo()])).toMatchObject({ days: [addDays(TODAY, 2)], title: "Hoy conviene comprar en Coto", body: "Te devuelven hasta $ 9.000. Tocá para ver con qué pagar." });
});

it("never the bank, the wallet or the card", () => {
  const b = get([promo()])!;
  expect(`${b.title} ${b.body}`).not.toMatch(/galicia|visa|cr[eé]dito/i);
});

it("several days worth the same aren't a hurry", () => {
  const b = get([promo({ weekdays: [] })])!;
  expect(b.days.length).toBeGreaterThan(1);
  expect(b.title).toBe("Descuento en Coto esta semana");
});

it("a discount at payment is saved, not given back", () => {
  expect(get([promo({ settlement: "en-el-acto" })])!.body).toMatch(/^Ahorrás hasta \$ 9\.000\./);
});

it("no amount without a known cap: nothing goes out; a promo that says it has none does", () => {
  expect(get([promo({ caps: [], conditions: ["Tope sin dato: puede tenerlo"] })])).toBeNull();
  expect(get([promo({ caps: [], conditions: ["Sin tope de reintegro"] })])!.body).toContain("$ 18.000");
});

it("nothing for low confidence, a saving too small, a minimum not reached or a card they may not have", () => {
  expect(get([promo({ confidence: "baja" })])).toBeNull();
  expect(get([promo({ caps: [{ amount: 1000, period: "mes", per: "persona" }] })])).toBeNull();
  expect(get([promo({ minPurchase: 100000 })])).toBeNull();
  expect(get([promo({ requires: [{ issuers: ["galicia"], kinds: ["credito"], networks: ["visa"] }] })], { w: { ...wallet, methods: [{ id: "galicia:no-se", issuer: "galicia", kind: "no-se" }] } })).toBeNull();
});

it("nothing for a morning when the feed will already be stale, or once the promo ended", () => {
  expect(get([promo()], { f: { ...feed, staleAfter: new Date(now.getTime() + 24 * 3600_000).toISOString() } })).toBeNull();
  expect(get([promo({ validTo: addDays(TODAY, 1) })])).toBeNull();
});
