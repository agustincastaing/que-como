# Bank and wallet promotions

The app answers one question: on which day, at which store and with which of the person's payment methods does this week's cart cost least. A pipeline (`services/promos`) publishes a static JSON feed, and the phone does the matching and the arithmetic. The person's payment methods never leave the phone, and the app stores only issuers and card types, never numbers (`src/lib/promos/wallet.ts`).

## 1. The feed contract

The contract is `src/lib/promos/types.ts`. A change to it means a new `schema` number.

```ts
PromoFeed { schema: 1, generatedAt, staleAfter, sources, issuers, promos }
sources[]  { id, ok, lastOkAt, count }
```

Each `Promo` carries:

- Where and when: `stores`, `channels` (`sucursal`, in store; or `online`), `weekdays` (0 is Sunday; empty means every day), optional listed `dates`, `validFrom` and `validTo` (inclusive, Argentina time).
- Benefit: a percentage, a fixed amount, or `cuotas` (interest-free installments).
- `settlement`: `en-el-acto` (discounted at payment) or `reintegro` (refunded later).
- Limits: `caps` (a `tope`, each with `amount`, `period` and `per`), `minPurchase`, `excludes`, `stacking`.
- `requires`: the accepted ways to pay. Any one of them is enough.
- Provenance: `title`, `conditions` (up to five short lines in the project's own words), `legalUrl`, `sources`, `verifiedAt` (time of the run that published it) and `confidence`.

`staleAfter` is `generatedAt` plus 72 hours (`STALE_AFTER_MS`).

### Confidence

Computed by `confidenceOf` in `services/promos/src/stages/merge.ts`. The three values are `alta` (high), `media` (medium) and `baja` (low).

| Value | When |
|---|---|
| `alta` | At least two kinds of source (chain, wallet, bank) describe the same offer; the cap is known, its period is written and the sources do not disagree on it; dates are not assumed; every source was fetched within about 48 hours. |
| `media` | No rule failed, but one of the conditions for `alta` is missing. |
| `baja` | A hard rule failed, the channel is unknown, or the legal text is from another period and the cap is unknown. |

## 2. Hard rules

### In the pipeline

`validateDraft` (`stages/validate.ts`) records every failure on the promotion, which then publishes as `baja` with the reason in the run's status file.

- Every figure is literal in the source text: percentage, installment count, fixed amount, cap and minimum (`appearsLiterally`).
- Percentages are above 0 and at most 80. Installment counts are 2 to 36.
- Dates are sane: valid ISO days, start not after end, end at most 6 months ahead, start at most 2 months ahead.
- When a current legal text names weekdays, at least one must match the source's days.
- The channel is known. An unknown channel publishes as `sucursal` with `baja`, so the app does not recommend it.

Further rules:

- **Caps without a period** ("Tope $15.000") are read as `vigencia` (the whole validity of the promotion) per person, the most conservative reading. The condition line says the period is not stated, and the promotion cannot be `alta` (`readCaps` in `lib/text.ts`).
- Several caps for one period, usually one per customer segment, keep the smallest.
- An unknown cap is not the same as no cap. The condition line says it may have one, and it cannot be `alta`. The feed carries no cap amount, so a `media` promotion of this kind is counted without a limit.
- **Optional model extraction** (`stages/extract.ts`) reads new legal texts when an API key is configured. A cap or minimum it returns is used only if the amount is literal in the text and comes with a quote found there; otherwise the promotion is flagged. Other fields it fills (dates, channels, "no cap", settlement, exclusions, stacking with store offers) do not require a quote.
- Adapters skip what they cannot represent (unreadable benefit, unknown issuer, unsupported program) and count each skip with its reason.
- Expired promotions are not published.

### Per source and per run

`decideSource` (`stages/publish.ts`):

- A source that errors, returns 0 promotions, or changes by more than 50% from its last good run keeps its previous data and is marked `sources[].ok = false`.
- A large change that repeats (within 20%) on the next run is accepted, which covers the change of month.
- Two failures in a row raise an alert.
- Reused data has no age limit of its own beyond each `validTo`. After about 48 hours it can no longer be `alta`.

If the assembled feed breaks the contract (`services/promos/src/feed-check.ts`) or has no promotions, it is not written and the previous feed stays.

### What the phone checks again

The feed is external input. `src/lib/promos/feed-schema.ts` validates each promotion on its own and drops the ones that do not fit:

- Known stores, channels, benefit type, settlement, confidence and valid dates.
- `legalUrl` is `https` on a known chain, bank or wallet domain (`LEGAL_DOMAINS`).
- One unreadable cap drops the whole promotion, so a limit is never lost by accident.
- At least one requirement the app understands.
- Text is cleaned and truncated, and the number of promotions and issuers is limited. A feed over 1,000,000 characters is refused (`MAX_FEED_CHARS` in `feed.ts`).

Then four display rules apply:

1. An expired promotion is never shown.
2. A feed older than 72 hours, or past its `staleAfter`, gives no savings figures; promotions are listed as to be confirmed at payment (`freshness`).
3. `baja` is mentioned only in the detail, never in totals or notifications.
4. Only promotions that apply to the online purchase are used (`showable`).

## 3. The savings engine

`src/lib/promos/engine.ts` is pure and deterministic. For each day, each priced store cart and each of the person's methods that meets a promotion (`match.ts`):

1. **Base** = cart total minus the aisles the promotion excludes. Carts hold food only, so only `carniceria` (butcher) takes anything out.
2. **Minimum.** If the base is under `minPurchase`, the promotion does not count and the app says how much is missing.
3. **Benefit** = base times percentage (or the fixed amount), limited by what is left of each cap, rounded down to whole pesos. Savings never exceed the cart total.
4. **Caps per period** are `compra` (purchase), `dia`, `semana` (from Monday), `mes` or `vigencia`. Use is keyed by promotion group, by bank or method when the cap is per bank, account or card, and by period (`capKey`). When use is unknown the figure reads "hasta" (up to). The app records one thing here: the person saying the cap is used up. The engine also accepts a partial amount used, which no screen writes yet.
5. **Stacking.** A promotion that lists the main one in `stacking.stacksWith` is added on the same payment method, with its own base and caps. The pipeline does not currently set `stacksWith`, so published promotions do not stack.
6. **One payment per purchase.** An option uses a single method.
7. **Reintegro or discount.** The cart total is never changed. `net` is total minus savings; a `reintegro` is worded as money returned later.

Only `alta` and `media` count. Options are ordered by lowest net, then discount at payment over refund, unconditional over conditional, higher confidence, and the person's own store. Another store is recommended only when it ends up cheaper than the person's store that day.

Matching: a person who answers "No sé" (does not know which card) matches a specific card conditionally ("si tenés crédito Visa"). Promotions that require a card tier or a loyalty program never count, because the app does not ask for them.

### Worked example

From `src/lib/__tests__/promos-engine.test.ts`, with illustrative promotions rather than real offers. Today is Sunday 1 November 2026 and the Coto cart is $62,400. The person has cards from two banks (one is BNA Mastercard), MODO and Mercado Pago.

| Promotion | Day | Cap | Confidence |
|---|---|---|---|
| 25% with MODO | Tuesday | none | `alta` |
| Extra 10% with BNA Mastercard through MODO, stacks on the first | Tuesday | $7,500 per month | `media` |
| 20% with Mercado Pago | Saturday and Sunday | none | `media` |

- Tuesday: 25% of 62,400 is 15,600. The extra is min(6,240, 7,500) = 6,240. Savings are **21,840** and net is **40,560**. The option is `media`, and says "hasta" because the monthly use is unknown.
- The part that can be promised (MODO alone, `alta`) is kept as a second option: savings 15,600, net 46,800.
- Today (Sunday), Mercado Pago saves 12,480, net 49,920.

### The warning and the reminder

Before handing the cart to the store, `riskOf` compares buying today with the best day of the shopping window at the same store. The best day counts only `alta` and unconditional options; today counts everything that might apply, so the difference can only come out smaller. Here it is 49,920 minus 46,800 = 3,120, rounded down to **$3,100**. It is shown only when it reaches the larger of $1,500 and 3% of the cart, and once per week per store.

The shopping window runs from today to the start of the planned week (at most 7 days), or today and tomorrow once the week is running (`src/features/promos/useAdvice.ts`).

The best day also goes out as a notification, at 10:00 that morning (`src/lib/promos/buy-day.ts`). It is scheduled while the app is open and arrives with it closed, so it only says what will still be true then:

- the person's own store, no conditional options, `alta` or `media` (almost no promotion has the two kinds of source `alta` asks for), and none the person reported;
- the best of all the days left to shop. If it is too far to announce (the feed, or the promotion as last read from its source, will be over 72 hours old that morning), nothing goes out: a worse day is never announced in its place;
- a saving of at least the larger of $1,500 and 3% of the cart;
- an amount only when it is bounded: every promotion in it has its cap in the feed or says it has none. It is always "hasta", rounded down to $100, and says "si te queda tope" when the cap may be used up.

It names the store and the amount, never the bank, wallet or card, because it shows on the lock screen. When several days are worth the same it says "esta semana", not "hoy". If the next launch cannot price the cart, the one scheduled stays as long as the store, the payment methods and the promotion are the same. Without a day like that, the week's list is announced instead (`src/lib/reminder-schedule.ts`).

For a week that starts from nothing, the app can also offer to start the day after the best shopping day (`src/features/promos/start.ts`). It looks 4 days ahead, counts only `alta` and unconditional options, uses estimated totals, and requires the same minimum difference as the warning. A week that follows another keeps its start date.

## 4. Product decisions

**Online purchases only.** The app's cart goes to the store's website, and the app never tells the person to go to a branch. In-store promotions stay in the feed but are not shown.

**The feed publishes without human review.** This is safe because a mistake costs a promotion, not a false promise:

- a figure that cannot be traced to the source text lowers confidence to `baja`, which never counts;
- a broken source keeps its last good data and is flagged, and a broken run leaves the previous feed;
- the phone validates every promotion again;
- a pipeline that stops running makes the feed stale, and after 72 hours the app stops showing figures;
- every promotion links to its legal text.

It does not guarantee correctness. A source can be wrong, and the checks in section 2 have the limits stated there.

**Cuotas are shown and never counted.** Interest-free installments do not lower the total.

**Splitting a payment is out of scope.** Paying one purchase with two methods to use two caps is not modeled.

**"¿No te lo aplicaron?"** (it was not applied) marks the promotions in that option as reported. On that phone they count as `baja` from then on (`effectiveConfidence`). The confirmation message offers undo. Nothing is sent anywhere.

## 5. Pipeline stages

```
fetch → parse → enrich → extract (optional) → validate → merge → publish
```

- **fetch, parse:** one adapter per source produces drafts with their evidence.
- **enrich:** fixed text rules for settlement, refund days, caps, minimum, exclusions and stacking.
- **extract:** a language model reads legal texts it has not seen, cached by text hash.
- **validate:** the rules in section 2.
- **merge:** the same offer seen at a chain and at a wallet or bank becomes one promotion with a confidence.
- **publish:** per-source health, atomic write of the feed, archive and status.

See [`services/promos/README.md`](../services/promos/README.md) for running it and [DATA-SOURCES.md](DATA-SOURCES.md) for what it reads.
