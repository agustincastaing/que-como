import snapshot from "./fixtures/promos-feed.json";
import { cap1, daysPhrase, methodPhrase, optionTitle, promoCountLine, promoNotification, quietLine, reminderFor, savingsLine, storeLine, storePromoLine, verdictLines, weekdaysPhrase, whenTitle } from "@/lib/promos/copy";
import { addDays, dayRange, promoDay } from "@/lib/calendar";
import { advise, backedHeadline, bestDays, capKey, headlineOption, pickBest, planDays, PROMO_STEP_DAYS, promoSummary, promosFor, quietPromo, riskOf, type StoreCart, storeHighlight } from "@/lib/promos/engine";
import { sanitizeFeed } from "@/lib/promos/feed-schema";
import { matchPromo } from "@/lib/promos/match";
import type { CapUsage, Issuer, PaymentMethod, Promo, PromoFeed, UserWallet } from "@/lib/promos/types";
import { walletFromPicks } from "@/lib/promos/wallet";
import { STORES } from "@/lib/stores";
import type { StoreId } from "@/lib/types";

// Sunday 1 November 2026, like the worked example in docs/PROMOS.md §3.
const SUN = "2026-11-01";
const TUE = "2026-11-03";
const NOW = new Date("2026-11-01T10:00:00-03:00");

const issuerList: Issuer[] = [
  { id: "galicia", name: "Banco Galicia", short: "GA", kind: "banco", aliases: [], popularity: 90, worksWith: ["modo"] },
  { id: "bna", name: "Banco Nación", short: "BN", kind: "banco", aliases: [], popularity: 100, worksWith: ["modo", "bnamas"] },
  { id: "santander", name: "Santander", short: "SA", kind: "banco", aliases: [], popularity: 85, worksWith: ["modo"] },
  { id: "bbva", name: "BBVA", short: "BB", kind: "banco", aliases: [], popularity: 80 },
  { id: "modo", name: "MODO", short: "MO", kind: "billetera", aliases: [], popularity: 100 },
  { id: "mercadopago", name: "Mercado Pago", short: "MP", kind: "billetera", aliases: [], popularity: 95 },
  { id: "tarjeta-carrefour", name: "Tarjeta Carrefour", short: "TC", kind: "tarjeta-de-tienda", aliases: [], popularity: 50 },
];
const issuers = new Map(issuerList.map((i) => [i.id, i]));

let n = 0;
function promo(p: Partial<Promo>): Promo {
  return {
    id: `p${++n}`,
    stores: ["coto"],
    channels: ["online"],
    weekdays: [],
    benefit: { type: "porcentaje", pct: 20 },
    settlement: "reintegro",
    caps: [],
    requires: [{ via: "modo" }],
    excludes: [],
    stacking: { withStoreOffers: "no-dice" },
    validFrom: "2026-11-01",
    validTo: "2026-11-30",
    title: "20 % con MODO",
    conditions: [],
    legalUrl: "https://example.com/legal",
    sources: [],
    verifiedAt: "2026-11-01T09:00:00-03:00",
    confidence: "alta",
    ...p,
  };
}

const card = (issuer: string, kind: PaymentMethod["kind"], extra: Partial<PaymentMethod> = {}): PaymentMethod => ({
  id: `${issuer}:${kind}${extra.network ? `:${extra.network}` : ""}`,
  issuer,
  kind,
  ...extra,
});
const walletApp = (w: string): PaymentMethod => ({ id: `wallet:${w}`, issuer: w, kind: "dinero-en-cuenta" });
const wallet = (methods: PaymentMethod[]): UserWallet => ({ methods, programs: [], status: "completo", updatedAt: NOW.toISOString() });

// Lucía (the worked example in docs/PROMOS.md §3): Galicia débito y Visa, BNA débito Mastercard en BNA+ (MODO), Mercado Pago.
const lucia = wallet([
  card("galicia", "debito", { via: ["modo"] }),
  card("galicia", "credito", { network: "visa", via: ["modo"] }),
  card("bna", "debito", { network: "mastercard", via: ["modo"] }),
  walletApp("modo"),
  walletApp("mercadopago"),
]);
const coto: StoreCart = { store: "coto", total: 62400, aisles: { carniceria: 14800, verduleria: 9000 } };
const dia: StoreCart = { store: "dia", total: 58900, aisles: { carniceria: 12000 } };
const changomas: StoreCart = { store: "changomas", total: 60100, aisles: {} };

const days = dayRange(SUN, 7);
const window = new Set(dayRange(SUN, 5)); // Sunday to Thursday, the day the week starts

function run(promos: Promo[], w: UserWallet | null = lucia, carts: StoreCart[] = [coto, dia, changomas], capUsage: CapUsage[] = [], reported?: Set<string>) {
  return planDays({ promos, issuers, wallet: w, capUsage, carts, days, today: SUN, reported });
}
const dayOf = (plan: ReturnType<typeof run>, day: string) => plan.find((d) => d.day === day)!;

describe("example 1, online: MODO 25 % + Extra BNA 10 % los martes en Coto", () => {
  const modo = promo({ id: "coto-modo", weekdays: [2], benefit: { type: "porcentaje", pct: 25 }, title: "25 % con MODO" });
  const extra = promo({
    id: "coto-bna-extra",
    weekdays: [2],
    benefit: { type: "porcentaje", pct: 10 },
    caps: [{ amount: 7500, period: "mes", per: "cuit" }],
    requires: [{ issuers: ["bna"], via: "modo", networks: ["mastercard"] }],
    stacking: { withStoreOffers: "no-dice", stacksWith: ["coto-modo"] },
    title: "10 % con BNA+",
    confidence: "media",
  });
  const mp = promo({ id: "coto-mp-finde", weekdays: [6, 0], requires: [{ issuers: ["mercadopago"] }], title: "20 % con Mercado Pago", confidence: "media" });
  const plan = run([modo, extra, mp]);

  it("Tuesday: 15.600 + min(6.240, 7.500) = 21.840 back, $40.560 in the end", () => {
    const best = dayOf(plan, TUE).best!;
    expect(best.store).toBe("coto");
    expect(best.match.method.issuer).toBe("bna");
    expect(best.applied.map((a) => a.amount)).toEqual([15600, 6240]);
    expect(best.savings).toBe(21840);
    expect(best.net).toBe(40560);
    expect(best.settlement).toBe("reintegro");
    // The extra is "media": the combination is too, and a monthly cap we can't see the use of reads "hasta".
    expect(best.confidence).toBe("media");
    expect(best.upTo).toBe(true);
    expect(savingsLine(best)).toBe("Te devuelven hasta $\u00a021.840");
  });

  it("keeps the certain part (MODO alone, alta) as its own option for notifications and the warning", () => {
    const strict = pickBest(plan, window, { strict: true });
    expect(strict?.day).toBe(TUE);
    expect(strict?.savings).toBe(15600);
    expect(strict?.confidence).toBe("alta");
  });

  it("Sunday: Mercado Pago 20 % on the whole cart = 12.480", () => {
    const best = dayOf(plan, SUN).best!;
    expect(best.savings).toBe(12480);
    expect(methodPhrase(best.match, issuers)).toBe("con Mercado Pago");
  });

  it("the best day of the window is Tuesday", () => {
    expect(pickBest(plan, window)?.day).toBe(TUE);
  });

  it("buying at Coto today risks the difference with the certain Tuesday option, rounded down to $100", () => {
    const risk = riskOf(plan, window, "coto", SUN, coto.total)!;
    // Today counts Mercado Pago (media) too, so the difference can only come out smaller: 49.920 − 46.800.
    expect(risk.today?.net).toBe(49920);
    expect(risk.best.net).toBe(46800);
    expect(risk.amount).toBe(3100);
  });

  it("no warning when the difference is under max($1.500, 3 % of the cart)", () => {
    const small = run([promo({ weekdays: [2], benefit: { type: "porcentaje", pct: 2 } })]);
    expect(riskOf(small, window, "coto", SUN, coto.total)).toBeNull();
  });

  it("no warning when today is already the best day", () => {
    const todayBest = run([promo({ weekdays: [0], benefit: { type: "porcentaje", pct: 30 } }), promo({ weekdays: [2] })]);
    expect(riskOf(todayBest, window, "coto", SUN, coto.total)).toBeNull();
  });
});

describe("example 2: the monthly cap per bank at Día", () => {
  const diaModo = promo({
    id: "dia-modo",
    stores: ["dia"],
    weekdays: [5, 6],
    caps: [{ amount: 20000, period: "mes", per: "banco" }],
    minPurchase: 35000,
    stacking: { withStoreOffers: true, exclusiveGroup: "modo-dia" },
  });
  const martin = wallet([card("galicia", "debito", { via: ["modo"] }), walletApp("modo")]);
  const FRI = "2026-11-06";
  const key = capKey(diaModo, { method: martin.methods[0] }, diaModo.caps[0], FRI);

  it("keys the usage by group, bank and month", () => {
    expect(key).toBe("modo-dia:galicia:2026-11");
  });

  it("week 1: 20 % of 58.900 = 11.780", () => {
    expect(dayOf(run([diaModo], martin, [dia]), FRI).best!.savings).toBe(11780);
  });

  it("week 2: 8.220 left of the cap, and the cap is what bit", () => {
    const best = dayOf(run([diaModo], martin, [dia], [{ key, used: 11780, origin: "declarado", updatedAt: NOW.toISOString() }]), FRI).best!;
    expect(best.savings).toBe(8220);
    expect(best.applied[0].cappedBy?.amount).toBe(20000);
    expect(best.applied[0].used).toBe(11780);
    expect(best.upTo).toBe(false);
  });

  it("cap marked as used up: no savings, and a mention saying why", () => {
    const d = dayOf(run([diaModo], martin, [dia], [{ key, used: 0, origin: "agotado", updatedAt: NOW.toISOString() }]), FRI);
    expect(d.best).toBeNull();
    expect(d.mentions.map((m) => m.why)).toEqual(["tope"]);
  });

  it("with another bank in MODO, the cap is per bank: that one still saves 11.780", () => {
    const two = wallet([...martin.methods, card("santander", "debito", { via: ["modo"] })]);
    const best = dayOf(run([diaModo], two, [dia], [{ key, used: 0, origin: "agotado", updatedAt: NOW.toISOString() }]), FRI).best!;
    expect(best.match.method.issuer).toBe("santander");
    expect(best.savings).toBe(11780);
  });
});

describe("rules that keep it honest", () => {
  it("never uses a promo that isn't valid online", () => {
    const branch = promo({ channels: ["sucursal"], benefit: { type: "porcentaje", pct: 40 } });
    expect(run([branch]).every((d) => !d.best && !d.mentions.length)).toBe(true);
    expect(promosFor([branch], lucia, issuers, days)).toEqual([]);
  });

  it("never uses an expired promo, and a future one only from its first day", () => {
    const expired = promo({ validFrom: "2026-10-01", validTo: "2026-10-31" });
    const later = promo({ validFrom: TUE, validTo: "2026-11-30" });
    const plan = run([expired, later]);
    expect(dayOf(plan, SUN).best).toBeNull();
    expect(dayOf(plan, "2026-11-02").best).toBeNull();
    expect(dayOf(plan, TUE).best?.applied[0].promo.id).toBe(later.id);
  });

  it("respects listed dates (ChangoMás: Mondays 2, 9, 16…)", () => {
    const listed = promo({ stores: ["changomas"], weekdays: [1], dates: ["2026-11-09"] });
    expect(dayOf(run([listed]), "2026-11-02").best).toBeNull();
  });

  it("doesn't count low confidence, nor what this phone reported; it mentions them", () => {
    const low = promo({ confidence: "baja" });
    const reported = promo({});
    const plan = run([low, reported], lucia, [coto], [], new Set([reported.id]));
    expect(plan.every((d) => d.best === null)).toBe(true);
    expect(dayOf(plan, SUN).mentions.map((m) => m.why)).toEqual(["baja", "baja"]);
  });

  it("shows cuotas but never counts them", () => {
    const cuotas = promo({ benefit: { type: "cuotas", count: 6 }, requires: [{ issuers: ["galicia"], kinds: ["credito"] }] });
    const d = dayOf(run([cuotas]), SUN);
    expect(d.best).toBeNull();
    expect(d.mentions[0].why).toBe("cuotas");
  });

  it("a minimum not reached says how much is missing (ChangoMás, $75.000)", () => {
    const min = promo({ stores: ["changomas"], minPurchase: 75000 });
    const d = dayOf(run([min]), SUN);
    expect(d.best).toBeNull();
    expect(d.mentions[0]).toMatchObject({ why: "minimo", shortBy: 14900 });
  });

  it("takes excluded aisles out of the base", () => {
    const noMeat = promo({ excludes: ["carniceria", "electro"] });
    const best = dayOf(run([noMeat], lucia, [coto]), SUN).best!;
    expect(best.base).toBe(62400 - 14800);
    expect(best.savings).toBe(Math.floor((62400 - 14800) * 0.2));
    expect(best.excluded).toEqual([{ tag: "carniceria", amount: 14800 }]);
  });

  it("caps per purchase apply without 'hasta'", () => {
    const capped = promo({ caps: [{ amount: 5000, period: "compra", per: "persona" }] });
    const best = dayOf(run([capped], lucia, [coto]), SUN).best!;
    expect(best.savings).toBe(5000);
    expect(best.upTo).toBe(false);
  });

  it("the cart total is never changed: net is total − savings, and the total stays", () => {
    const best = dayOf(run([promo({})], lucia, [coto]), SUN).best!;
    expect(best.total).toBe(62400);
    expect(best.net + best.savings).toBe(best.total);
  });

  it("prefers a discount at checkout over a refund of the same amount", () => {
    const refund = promo({ id: "refund" });
    const atOnce = promo({ id: "at-once", settlement: "en-el-acto", requires: [{ issuers: ["mercadopago"] }] });
    expect(dayOf(run([refund, atOnce], lucia, [coto]), SUN).best!.applied[0].promo.id).toBe("at-once");
  });
});

describe("matching the wallet", () => {
  it("MODO 'todos los bancos' needs a bank that works with MODO, not just the app", () => {
    const p = promo({});
    expect(matchPromo(p, wallet([walletApp("modo")]), issuers)).toEqual([]);
    // BBVA in the catalog without MODO.
    expect(matchPromo(p, wallet([walletApp("modo"), card("bbva", "debito")]), issuers)).toEqual([]);
    expect(matchPromo(p, wallet([walletApp("modo"), card("galicia", "debito", { via: ["modo"] })]), issuers)).toHaveLength(1);
  });

  it("'No sé' meets a specific card on a condition, said in words; strict picks skip it", () => {
    const visa = promo({ requires: [{ issuers: ["galicia"], kinds: ["credito"], networks: ["visa"] }] });
    const w = wallet([card("galicia", "no-se")]);
    const [m] = matchPromo(visa, w, issuers);
    expect(m.conditional).toBe("si tenés crédito Visa");
    const plan = run([visa], w, [coto]);
    expect(dayOf(plan, SUN).best?.conditional).toBe("si tenés crédito Visa");
    expect(pickBest(plan, window, { strict: true })).toBeNull();
  });

  it("a known card of the wrong network doesn't match; a debit without network is conditional", () => {
    const visa = promo({ requires: [{ issuers: ["galicia"], networks: ["visa"] }] });
    expect(matchPromo(visa, wallet([card("galicia", "credito", { network: "mastercard" })]), issuers)).toEqual([]);
    expect(matchPromo(visa, wallet([card("galicia", "debito")]), issuers)[0].conditional).toBe("si tu débito es Visa");
  });

  it("tiers and programs we don't ask for never count", () => {
    expect(matchPromo(promo({ requires: [{ issuers: ["galicia"], tiers: ["Éminent"] }] }), lucia, issuers)).toEqual([]);
    expect(matchPromo(promo({ requires: [{ programs: ["jubilado"] }] }), lucia, issuers)).toEqual([]);
  });

  it("a store card matches its own promo (Tarjeta Carrefour, 15 % at checkout)", () => {
    const tc = promo({ stores: ["carrefour"], settlement: "en-el-acto", benefit: { type: "porcentaje", pct: 15 }, requires: [{ issuers: ["tarjeta-carrefour"], kinds: ["credito"] }] });
    const w = walletFromPicks({ banks: [], wallets: [], storeCards: ["tarjeta-carrefour"], none: false }, issuerList);
    const [m] = matchPromo(tc, w, issuers);
    expect(m.conditional).toBeUndefined();
    expect(methodPhrase(m, issuers)).toBe("con la Tarjeta Carrefour");
  });

  it("an empty, skipped or card-less wallet matches nothing", () => {
    const p = promo({});
    expect(matchPromo(p, null, issuers)).toEqual([]);
    expect(matchPromo(p, { ...lucia, status: "salteado" }, issuers)).toEqual([]);
  });

  it("phrases the payment: MODO from a bank, an app, a card", () => {
    expect(methodPhrase({ method: card("galicia", "debito"), via: "modo" }, issuers)).toBe("con MODO desde Galicia");
    expect(methodPhrase({ method: card("galicia", "credito", { network: "visa" }) }, issuers)).toBe("con tu crédito Visa de Galicia");
    expect(methodPhrase({ method: card("bna", "no-se") }, issuers)).toBe("con Nación");
  });
});

describe("advise(): what a screen may show", () => {
  const feed: PromoFeed = { schema: 1, generatedAt: "2026-11-01T09:00:00-03:00", staleAfter: "2026-11-04T09:00:00-03:00", sources: [], issuers: issuerList, promos: [promo({ weekdays: [2] })] };
  const input = { feed, issuers, capUsage: [], carts: [coto], days, window: [...window], today: SUN, now: NOW };

  it("with a fresh feed: the best option and every day's figures", () => {
    const a = advise({ ...input, wallet: lucia });
    expect(a.status).toBe("ok");
    expect(a.best?.day).toBe(TUE);
    expect(a.days).toHaveLength(7);
  });

  it("older than 72 h: no figures at all, only the promos 'a confirmar'", () => {
    const a = advise({ ...input, wallet: lucia, now: new Date("2026-11-04T10:00:00-03:00"), today: "2026-11-04", days: dayRange("2026-11-04", 7) });
    expect(a.status).toBe("sin-confirmar");
    expect(a.days).toEqual([]);
    expect(a.best).toBeNull();
    expect(a.unconfirmed).toHaveLength(1);
    expect(a.unconfirmed[0].days).toEqual(["2026-11-10"]);
  });

  it("no wallet, skipped and 'no tengo tarjetas' are told apart", () => {
    expect(advise({ ...input, wallet: null }).status).toBe("sin-billetera");
    expect(advise({ ...input, wallet: { ...lucia, methods: [], status: "salteado" } }).status).toBe("sin-billetera");
    expect(advise({ ...input, wallet: { ...lucia, methods: [], status: "sin-tarjetas" } }).status).toBe("sin-tarjetas");
  });

  it("nothing in the window: 'sin-promos', even when a later day has one", () => {
    const a = advise({ ...input, wallet: lucia, window: [SUN, "2026-11-02"] });
    expect(a.status).toBe("sin-promos");
    expect(a.best).toBeNull();
    // …and that later day is offered for the next purchase, so the card never says "none this week".
    expect(a.later?.day).toBe(TUE);
  });

  it("titles a promo by what it is and who pays it, not by the feed's own title", () => {
    const p = promo({ weekdays: [2], title: "20 % con todos los medios de pago" });
    const a = advise({ ...input, feed: { ...feed, promos: [p] }, wallet: lucia });
    expect(optionTitle(a.best!, issuers)).not.toContain("todos los medios");
    expect(optionTitle(a.best!, issuers)).toMatch(/^\d+ % con /);
  });
});

describe("the payment and store steps talk about the same promos", () => {
  const ALL = STORES.map((st) => st.id);
  const week = dayRange(SUN, PROMO_STEP_DAYS);
  const promos = [
    promo({ stores: ["carrefour"], weekdays: [4], benefit: { type: "porcentaje", pct: 10 } }),
    promo({ stores: ["carrefour"], weekdays: [2], benefit: { type: "porcentaje", pct: 20 }, minPurchase: 50000 }),
    promo({ stores: ["changomas"], weekdays: [1], benefit: { type: "porcentaje", pct: 15 } }),
    // None of these count: only in the store, reported as wrong, outside the week, cuotas.
    promo({ stores: ["coto"], weekdays: [2], channels: ["sucursal"] }),
    promo({ stores: ["dia"], weekdays: [3], confidence: "baja" }),
    promo({ stores: ["jumbo"], weekdays: [], dates: ["2026-11-20"] }),
    promo({ stores: ["vea"], weekdays: [], benefit: { type: "cuotas", count: 3 } }),
  ];

  it("counts promos per store, and only the stores the step will mark", () => {
    const sum = promoSummary(promos, lucia, issuers, week, ALL);
    expect(sum.total).toBe(3);
    expect(sum.stores.map((x) => [x.store, x.count])).toEqual([
      ["carrefour", 2],
      ["changomas", 1],
    ]);
    expect(sum.total).toBe(new Set(sum.stores.flatMap((x) => x.ids)).size);
  });

  it("the counter names where they are, and the cards add up to it", () => {
    const sum = promoSummary(promos, lucia, issuers, week, ALL);
    expect(promoCountLine(sum)).toBe("3 promos esta semana en Carrefour y ChangoMás");
    const lines = sum.stores.map((x) => storePromoLine(x, issuers).text);
    expect(lines).toEqual(["Martes 20 % con MODO · desde $\u00a050.000 · y 1 más", "Lunes 15 % con MODO"]);
    // Each store's best is the store step's highlight, over the same days.
    for (const x of sum.stores) expect(x.best.promo).toBe(storeHighlight(promos, x.store, lucia, issuers, week)!.promo);
  });

  it("one promo, many stores, none", () => {
    expect(promoCountLine(promoSummary(promos.slice(2, 3), lucia, issuers, week, ALL))).toBe("1 promo esta semana en ChangoMás");
    const spread = (["coto", "dia", "carrefour"] as StoreId[]).map((st) => promo({ stores: [st], weekdays: [5] }));
    expect(promoCountLine(promoSummary(spread, lucia, issuers, week, ALL), true)).toBe("3 promos esta semana en 3 súper, a confirmar");
    expect(promoCountLine(promoSummary(promos.slice(3), lucia, issuers, week, ALL))).toBe("Todavía ninguna promo online para lo que marcaste");
    // A store without a promo has no line at all (no "Sin promos…" repeated under every card).
    expect(promoSummary(promos, lucia, issuers, week, ALL).stores.find((x) => x.store === "coto")).toBeUndefined();
  });

  it("on the bundled snapshot, for several wallets, the counter is what the store step shows", () => {
    const feed = sanitizeFeed(snapshot)!;
    const snapIssuers = new Map(feed.issuers.map((i) => [i.id, i]));
    const picks = [
      { banks: [{ issuer: "galicia", cards: ["no-se" as const] }], wallets: [], storeCards: [], none: false },
      { banks: [{ issuer: "bna", cards: ["no-se" as const] }], wallets: ["mercadopago" as const], storeCards: [], none: false },
      { banks: [], wallets: ["modo" as const, "naranjax" as const], storeCards: ["tarjeta-carrefour"], none: false },
    ];
    for (const p of picks) {
      const w = walletFromPicks(p, feed.issuers);
      const sum = promoSummary(feed.promos, w, snapIssuers, week, ALL);
      // Each card shows its best and "y N más" for the rest of what it counts…
      for (const x of sum.stores) expect(1 + Number(storePromoLine(x, snapIssuers).text.match(/y (\d+) más/)?.[1] ?? 0)).toBe(x.count);
      // …and the counter is every distinct promo under some card, each once.
      expect(new Set(sum.stores.flatMap((x) => x.ids)).size).toBe(sum.total);
    }
  });
});

describe("the best-day card leads with a figure, or one quiet line", () => {
  const feed: PromoFeed = { schema: 1, generatedAt: "2026-11-01T09:00:00-03:00", staleAfter: "2026-11-04T09:00:00-03:00", sources: [], issuers: issuerList, promos: [promo({ weekdays: [4], benefit: { type: "porcentaje", pct: 10 }, settlement: "en-el-acto" })] };
  const input = { feed, issuers, capUsage: [], carts: [coto], days, wallet: lucia, today: SUN, now: NOW };

  it("a promo later in the strip comes with its saving on this cart, not with 'hoy y mañana no hay'", () => {
    const a = advise({ ...input, window: [SUN, "2026-11-02"] });
    expect(a.status).toBe("sin-promos");
    const head = headlineOption(a)!;
    expect(head.later).toBe(true);
    expect(head.option.day).toBe("2026-11-05");
    // 10 % of the real Coto total, computed, not a guess.
    expect(head.option.savings).toBe(6240);
    expect(head.option.net).toBe(62400 - 6240);
    expect(savingsLine(head.option)).toBe("Ahorrás $\u00a06.240");
  });

  it("in the window it's the verdict, as before", () => {
    const head = headlineOption(advise({ ...input, window: [...window] }))!;
    expect(head).toMatchObject({ later: false, option: { day: "2026-11-05" } });
  });

  it("nothing in the strip, an old feed or no wallet: no figure", () => {
    expect(headlineOption(advise({ ...input, feed: { ...feed, promos: [] }, window: [...window] }))).toBeNull();
    expect(headlineOption(advise({ ...input, window: [...window], now: new Date("2026-11-04T10:00:00-03:00") }))).toBeNull();
    expect(headlineOption(advise({ ...input, wallet: null, window: [...window] }))).toBeNull();
  });

  it("the quiet line says until when there's none; early in the month it says why", () => {
    expect(quietLine({ kind: "nada", until: "2026-11-07" }, issuers, SUN).text).toBe("Las promos de noviembre se están publicando: hasta el sábado, ninguna online para tus medios en estos súper.");
    expect(quietLine({ kind: "nada", until: "2026-11-18" }, issuers, "2026-11-12").text).toBe("Hasta el miércoles no hay promos online para tus medios en estos súper.");
  });
});

describe("PR #23 review", () => {
  const feedOf = (promos: Promo[]): PromoFeed => ({ schema: 1, generatedAt: "2026-11-01T09:00:00-03:00", staleAfter: "2026-11-04T09:00:00-03:00", sources: [], issuers: issuerList, promos });
  const adviceFor = (promos: Promo[], carts: StoreCart[], w: UserWallet = lucia) => advise({ feed: feedOf(promos), issuers, capUsage: [], carts, days, window: [...window], today: SUN, now: NOW, wallet: w });
  const quiet = (promos: Promo[], carts: StoreCart[], { w = lucia, strip = days, capUsage = [], reported }: { w?: UserWallet; strip?: string[]; capUsage?: CapUsage[]; reported?: Set<string> } = {}) =>
    quietLine(quietPromo({ promos, issuers, wallet: w, capUsage, carts, strip, today: SUN, reported }), issuers, SUN);
  const cotoAt = (total: number): StoreCart => ({ store: "coto", total, aisles: {} });
  const carrefourAt = (total: number): StoreCart => ({ store: "carrefour", total, aisles: {} });
  const coto5at = (weekday: 0 | 1 | 2 | 3 | 4 | 5 | 6) => promo({ stores: ["coto"], weekdays: [weekday], benefit: { type: "porcentaje", pct: 5 }, settlement: "en-el-acto" });
  const thursday10 = promo({ stores: ["carrefour"], weekdays: [4], benefit: { type: "porcentaje", pct: 10 }, settlement: "en-el-acto" });

  it("#1 another store leads only when it ends up cheaper than the person's own store", () => {
    // Coto $ 60.000 without promo, Carrefour $ 70.000 with 10 % on Thursday: $ 63.000 there is $ 3.000 more.
    const dearer = adviceFor([thursday10], [cotoAt(60000), carrefourAt(70000)]);
    expect(dearer.best).toBeNull();
    expect(dearer.later ?? null).toBeNull();
    expect(headlineOption(dearer)).toBeNull();
    // The quiet line doesn't hide it, and doesn't sell it either.
    expect(quiet([thursday10], [cotoAt(60000), carrefourAt(70000)]).text).toBe("En Carrefour: jueves 10 % con MODO · igual te sale más que en Coto.");

    // Carrefour $ 62.000 with 10 %: $ 55.800, $ 4.200 less than Coto. The verdict says it against Coto.
    const head = headlineOption(adviceFor([thursday10], [cotoAt(60000), carrefourAt(62000)]))!;
    expect(head.option.store).toBe("carrefour");
    expect(head.cheaperThan).toEqual({ store: "coto", amount: 4200 });
    // One saving on the card: the one against Coto's total leads, the promo is part of it.
    expect(verdictLines(head, issuers)).toEqual({ figure: "$\u00a04.200 menos que en Coto", sub: cap1(methodPhrase(head.option.match, issuers)) });

    // Against Coto's own promo that day, not its plain total: 5 % → $ 57.000, so $ 1.200 less.
    const coto5 = promo({ stores: ["coto"], weekdays: [4], benefit: { type: "porcentaje", pct: 5 }, settlement: "en-el-acto" });
    expect(headlineOption(adviceFor([thursday10, coto5], [cotoAt(60000), carrefourAt(62000)]))!.cheaperThan).toEqual({ store: "coto", amount: 1200 });
    // The person's own store leads with no comparison line.
    const own = headlineOption(adviceFor([coto5], [cotoAt(60000), carrefourAt(62000)]))!;
    expect(own.option.store).toBe("coto");
    expect(own.cheaperThan).toBeUndefined();
    expect(verdictLines(own, issuers)).toEqual({ figure: "Ahorrás $\u00a03.000", sub: cap1(methodPhrase(own.option.match, issuers)) });
    // A capped promo is an upper bound against the other store too, and a refund says it comes later.
    expect(verdictLines({ option: { ...head.option, upTo: true, settlement: "reintegro" }, cheaperThan: head.cheaperThan }, issuers)).toEqual({
      figure: "Hasta $\u00a04.200 menos que en Coto",
      sub: `${cap1(methodPhrase(head.option.match, issuers))} · te lo devuelven después`,
    });
  });

  it("days worth the same are said together, and today wins among them", () => {
    // 5 % at Coto every day: pickBest gives the tie to the last day of the window, the card says today.
    const everyDay = promo({ stores: ["coto"], weekdays: [0, 1, 2, 3, 4, 5, 6], benefit: { type: "porcentaje", pct: 5 }, settlement: "en-el-acto" });
    const a = adviceFor([everyDay], [cotoAt(60000)]);
    const tied = bestDays(a.days, window, a.best!).map((o) => o.day);
    expect(tied).toEqual([...window].sort());
    expect(daysPhrase(tied, SUN)).toBe("hoy");
    // Two days: both named. One: as before.
    const weekend = promo({ stores: ["coto"], weekdays: [0, 1], benefit: { type: "porcentaje", pct: 5 }, settlement: "en-el-acto" });
    const b = adviceFor([weekend], [cotoAt(60000)]);
    expect(daysPhrase(bestDays(b.days, window, b.best!).map((o) => o.day), SUN)).toBe("hoy o mañana");
    const c = adviceFor([coto5at(4)], [cotoAt(60000)]);
    expect(daysPhrase(bestDays(c.days, window, c.best!).map((o) => o.day), SUN)).toBe("el jueves");
    expect(daysPhrase(["2026-11-03", "2026-11-05"], SUN)).toBe("el martes o el jueves");
    expect(daysPhrase(["2026-11-03", "2026-11-04", "2026-11-05"], SUN)).toBe("el martes");
    // Only today is an order; another day is a comparison, never "don't buy today".
    expect(whenTitle([SUN, "2026-11-02"], SUN)).toBe("Comprá hoy o mañana");
    expect(whenTitle(["2026-11-02"], SUN)).toBe("Conviene más mañana");
    expect(whenTitle(["2026-11-05"], SUN, " en Día")).toBe("Conviene más el jueves en Día");
    // A day after the window stands alone.
    expect(bestDays(a.days, new Set([SUN]), { ...a.best!, day: "2026-11-05" })).toHaveLength(1);
  });

  it("#2 the quiet line never names a promo this cart can't use", () => {
    // Coto priced at $ 62.400; MODO 25 % on Tuesday from $ 150.000: says the minimum and what's missing.
    const big = promo({ stores: ["coto"], weekdays: [2], benefit: { type: "porcentaje", pct: 25 }, minPurchase: 150000 });
    expect(quiet([big], [coto])).toEqual({ text: "En Coto, martes 25 % con MODO: te faltan $\u00a087.600 para el mínimo.", link: "Mis medios" });

    // A monthly cap already used up: nothing to say about it.
    const capped = promo({ stores: ["coto"], weekdays: [2], caps: [{ amount: 10000, period: "mes", per: "persona" }] });
    const used: CapUsage[] = [{ key: capKey(capped, matchPromo(capped, lucia, issuers)[0], capped.caps[0], TUE), used: 10000, origin: "agotado" } as CapUsage];
    expect(quiet([capped], [coto], { capUsage: used }).text).toMatch(/^Las promos de noviembre se están publicando: hasta el sábado, ninguna/);

    // A store not priced yet: named with its conditions, the way the store step names it.
    const visa = promo({ stores: ["carrefour"], weekdays: [4], benefit: { type: "porcentaje", pct: 10 }, requires: [{ issuers: ["galicia"], kinds: ["credito"], networks: ["visa"] }] });
    const noSe = wallet([card("galicia", "no-se")]);
    expect(quiet([visa], [coto, carrefourAt(0)], { w: noSe }).text).toBe("En Carrefour: jueves 10 % con Galicia · si tenés crédito Visa.");
  });

  it("#3 Compras looks at the same 7 days as the onboarding counter, and names what it counted", () => {
    // Sunday onboarding, week from Monday: the strip is Sunday to Thursday. Galicia 10 % at Carrefour on Saturday.
    const strip = dayRange(SUN, 5);
    const galicia = wallet([card("galicia", "debito")]);
    const saturday = promo({ stores: ["carrefour"], weekdays: [6], benefit: { type: "porcentaje", pct: 10 }, requires: [{ issuers: ["galicia"] }] });
    expect(promoCountLine(promoSummary([saturday], galicia, issuers, dayRange(SUN, PROMO_STEP_DAYS), STORES.map((st) => st.id)))).toBe("1 promo esta semana en Carrefour");
    // Carrefour not priced yet: named.
    expect(quiet([saturday], [coto, carrefourAt(0)], { w: galicia, strip }).text).toBe("En Carrefour: sábado 10 % con Galicia.");
    // Carrefour priced: it applies, after the strip.
    expect(quiet([saturday], [coto, carrefourAt(60000)], { w: galicia, strip }).text).toBe("En Carrefour: sábado 10 % con Galicia · te sirve para la próxima compra.");
    // Nothing in those 7 days: it says until when.
    expect(quiet([], [coto], { w: galicia, strip }).text).toBe("Las promos de noviembre se están publicando: hasta el sábado, ninguna online para tus medios en estos súper.");
  });

  it("another store leads only for this purchase and with most of the list; else the person's own store, over the same days", () => {
    const win = { window: [...window], days };
    // Carrefour beats Coto on Thursday, in the window: it leads, unless it lacks more than a fifth of the list.
    const a = adviceFor([thursday10, coto5at(4)], [cotoAt(60000), carrefourAt(62000)]);
    expect(backedHeadline(a, win, "coto", () => 2, 20)?.option.store).toBe("carrefour");
    const own = backedHeadline(a, win, "coto", () => 5, 20)!;
    expect([own.option.store, own.later]).toEqual(["coto", false]);
    // After the window («later»): another store never leads, and the person's own promo that day still shows.
    const short = { window: [SUN, "2026-11-02"], days };
    const later = advise({ feed: feedOf([thursday10, coto5at(4)]), issuers, capUsage: [], carts: [cotoAt(60000), carrefourAt(62000)], days, window: short.window, today: SUN, now: NOW, wallet: lucia });
    expect(headlineOption(later)?.later).toBe(true);
    const next = backedHeadline(later, short, "coto")!;
    expect([next.option.store, next.option.day, next.later]).toEqual(["coto", "2026-11-05", true]);
    // Nothing of their own that day: no card.
    const none = advise({ feed: feedOf([thursday10]), issuers, capUsage: [], carts: [cotoAt(60000), carrefourAt(62000)], days, window: short.window, today: SUN, now: NOW, wallet: lucia });
    expect(backedHeadline(none, short, "coto")).toBeNull();
  });

  it("today wins a tie with another way to pay, on its own (the days aren't joined)", () => {
    // 5 % at Coto today with one requirement and tomorrow with another: the same money, two ways to pay.
    const a = adviceFor([coto5at(1)], [cotoAt(60000)]);
    const tomorrow = a.best!;
    const todayOther = { ...tomorrow, day: SUN, match: { ...tomorrow.match, method: { ...tomorrow.match.method, id: `${tomorrow.match.method.id}:otro` } } };
    const days = a.days.map((d) => (d.day === SUN ? { ...d, options: [todayOther] } : d));
    expect(bestDays(days, window, tomorrow, SUN)).toEqual([todayOther]);
    // Without today's day given, or with today worth less, tomorrow stands.
    expect(bestDays(days, window, tomorrow).map((o) => o.day)).toEqual([tomorrow.day]);
    const less = a.days.map((d) => (d.day === SUN ? { ...d, options: [{ ...todayOther, net: tomorrow.net + 500 }] } : d));
    expect(bestDays(less, window, tomorrow, SUN).map((o) => o.day)).toEqual([tomorrow.day]);
  });

  it("#5 one promo at five stores is one promo, and every card shows it", () => {
    const modo = promo({ stores: ["coto", "dia", "carrefour", "changomas", "jumbo"], weekdays: [3] });
    const sum = promoSummary([modo], lucia, issuers, dayRange(SUN, PROMO_STEP_DAYS), STORES.map((st) => st.id));
    expect(sum.total).toBe(1);
    expect(sum.stores).toHaveLength(5);
    expect(promoCountLine(sum)).toBe("1 promo esta semana en 5 súper");
    for (const x of sum.stores) expect(storePromoLine(x, issuers).text).toBe("Miércoles 20 % con MODO");
  });

  it("#7 the person's own promo comes before «¿Tenés MODO?», and a promo reported as wrong is no hint", () => {
    const galicia = wallet([card("galicia", "debito")]);
    const viaModo = promo({ stores: ["dia"], weekdays: [3], benefit: { type: "porcentaje", pct: 20 } });
    const own = promo({ stores: ["carrefour"], weekdays: [4], benefit: { type: "porcentaje", pct: 10 }, requires: [{ issuers: ["galicia"] }] });
    expect(quiet([viaModo, own], [coto, carrefourAt(0), { store: "dia", total: 0, aisles: {} }], { w: galicia }).text).toBe("En Carrefour: jueves 10 % con Galicia.");
    expect(quiet([viaModo], [coto, { store: "dia", total: 0, aisles: {} }], { w: galicia })).toEqual({ text: "El miércoles, Día tiene 20 % con MODO. ¿Tenés MODO?", link: "Sumarlo" });
    expect(quiet([viaModo], [coto, { store: "dia", total: 0, aisles: {} }], { w: galicia, reported: new Set([viaModo.id]) }).link).toBe("Mis medios");
  });
});

describe("the bundled snapshot", () => {
  const feed = sanitizeFeed(snapshot)!;
  const snapIssuers = new Map(feed.issuers.map((i) => [i.id, i]));

  it("is a valid feed and every promo survives sanitizing", () => {
    expect(feed).not.toBeNull();
    expect(feed.promos).toHaveLength((snapshot as { promos: unknown[] }).promos.length);
  });

  it("only its online promos reach the app", () => {
    const all = walletFromPicks({ banks: [{ issuer: "bna", cards: ["no-se"] }, { issuer: "galicia", cards: ["no-se"] }], wallets: ["modo", "mercadopago", "naranjax", "cuentadni"], storeCards: ["tarjeta-carrefour"], none: false }, feed.issuers);
    const found = promosFor(feed.promos, all, snapIssuers, dayRange(SUN, 30));
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((p) => p.channels.includes("online"))).toBe(true);
    expect(found.map((p) => p.id)).not.toContain("coto-modo-martes");
  });

  it("gives each store its best online promo for the wallet", () => {
    const w = walletFromPicks({ banks: [{ issuer: "galicia", cards: ["debito"] }], wallets: ["modo"], storeCards: [], none: false }, feed.issuers);
    const h = storeHighlight(feed.promos, "dia", w, snapIssuers, dayRange(SUN, 30))!;
    expect(storeLine(h.promo, h.match, snapIssuers)).toBe("Viernes y sábado 20 % con MODO · desde $\u00a035.000");
    expect(storeHighlight(feed.promos, "coto", w, snapIssuers, dayRange(SUN, 30))).toBeNull();
  });
});

describe("copy", () => {
  it("weekdays from Monday, all days, listed dates", () => {
    expect(weekdaysPhrase({ weekdays: [6, 5] })).toBe("Viernes y sábado");
    expect(weekdaysPhrase({ weekdays: [] })).toBe("Todos los días");
    expect(weekdaysPhrase({ weekdays: [1], dates: ["2026-11-02", "2026-11-09", "2026-11-16"] })).toBe("Lunes 2, 9 y 16");
  });

  it("the notification names no bank, wallet, card or amount: it shows on the lock screen", () => {
    for (const when of ["mañana", "hoy"] as const) {
      const { title, body } = promoNotification(when);
      expect(title).toBe(`${when === "hoy" ? "Hoy" : "Mañana"} conviene comprar`);
      expect(title + body).not.toMatch(/\$|\d|%|visa|master|amex|cabal|naranja|modo|mercado|galicia|bna|banco|d[eé]bito|cr[eé]dito|coto|d[ií]a\b/i);
    }
  });

  it("the reminder the person asks for is generic too: tonight at 20:00, or 9:00 on the day", () => {
    const plan = run([promo({ weekdays: [2], benefit: { type: "porcentaje", pct: 25 } })], lucia, [coto]);
    const best = pickBest(plan, window, { strict: true })!;
    const risk = { amount: 5000, today: null, best, total: 62400 };
    const eve = reminderFor(risk, new Date(2026, 10, 1, 12));
    expect(eve.at.getHours()).toBe(20);
    expect(eve.reminder).toMatchObject({ title: "Mañana conviene comprar", url: "/compras" });
    const morning = reminderFor(risk, new Date(2026, 10, 3, 7));
    expect(morning.at.getHours()).toBe(9);
    expect(morning.reminder.title).toBe("Hoy conviene comprar");
    expect(eve.reminder.title + eve.reminder.body + morning.reminder.body).not.toMatch(/\$|\d|modo|coto/i);
  });
});

describe("promo days are Argentina's", () => {
  it("'hoy' is the day in Buenos Aires, whatever the phone's timezone", () => {
    // 23:30 in Buenos Aires is already the next day in UTC.
    expect(promoDay(new Date("2026-11-02T02:30:00Z"))).toBe("2026-11-01");
    expect(promoDay(new Date("2026-11-01T03:30:00Z"))).toBe("2026-11-01");
  });

  it("day arithmetic stays on the calendar", () => {
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("dates across a month change carry their month", () => {
    expect(weekdaysPhrase({ weekdays: [], dates: ["2026-11-30", "2026-12-07"] })).toBe("Lunes 30 nov y 7 dic");
    expect(weekdaysPhrase({ weekdays: [], dates: ["2026-11-02", "2026-11-09"] })).toBe("Lunes 2 y 9");
  });
});
