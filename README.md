<p align="center">
  <img src="assets/icon.svg" width="72" height="72" alt="">
</p>

<h1 align="center">Qué Como</h1>

<p align="center">
  <b>Your week of meals, decided, with the supermarket list and its real prices.</b><br>
  A meal planner built for Argentine home cooking and Argentine supermarkets.
</p>

<p align="center">
  <a href="https://github.com/agustincastaing/que-como/actions/workflows/ci.yml"><img src="https://github.com/agustincastaing/que-como/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/Expo-SDK%2058-000?logo=expo" alt="Expo SDK 58">
  <img src="https://img.shields.io/badge/React%20Native-0.88-149eca?logo=react&logoColor=white" alt="React Native 0.88">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-c2511d" alt="MIT license"></a>
</p>

| Welcome | Your week | Recipe (dark) |
|:---:|:---:|:---:|
| <img src="docs/screenshots/welcome.png" width="230" alt="Welcome screen: a round table with a checked cloth and seven dishes, the headline “La semana resuelta” and the Empezar button"> | <img src="docs/screenshots/week.png" width="230" alt="Weekly plan: one dish per day with its photo, cooking time and cost per serving"> | <img src="docs/screenshots/recipe-dark.png" width="230" alt="Recipe screen in dark mode with allergen tags, kitchen mode and the ingredient list"> |

| Shopping list | Compare supermarkets | Best day to shop |
|:---:|:---:|:---:|
| <img src="docs/screenshots/shopping.png" width="230" alt="Shopping list with the total at Coto against the weekly budget"> | <img src="docs/screenshots/compare.png" width="230" alt="The same cart priced at seven supermarket chains"> | <img src="docs/screenshots/best-day.png" width="230" alt="Card showing which day a bank promo makes the shop cheaper"> |


## What it does

You answer a short onboarding (who eats at home, which days you cook, how much you want to spend, allergies, diet, dislikes, cooking time, how you pay and where you shop). From that:

- **It plans the week.** One dish per meal, with a photo, cooking time and cost per serving. Don't like one? Swap it with a tap.
- **It builds the shopping list from real products** at your supermarket, with live prices and quantities, grouped by aisle. Tick what you already have and it leaves the list.
- **It sends the list to the supermarket's cart.** On Carrefour, Día and ChangoMás that is a link that opens a full cart; on Coto, Jumbo, Disco, Vea and La Anónima the app opens the store inside a web view and loads the cart there.
- **It compares chains.** The same cart is priced at the other supermarkets so you can see where the week costs less.
- **It tells you which day to shop.** Bank and wallet promotions (Galicia, MODO, Cuenta DNI and others) are matched against your cart and your payment methods: "tomorrow at Carrefour you save $ 10.915".
- **It respects restrictions.** Gluten (Sin TACC), lactose, egg, tree nuts, peanuts, fish, shellfish, soy and sesame are filtered in recipes and in products. When the app cannot confirm that a product is gluten-free, it says so.
- **It keeps to the budget.** The total against what you want to spend is always on screen; if the week goes over, the planner swaps the most expensive dishes.
- **It remembers the pantry.** What is left over from this week's packs is used first next week.

There are no accounts and no backend for your data: everything runs on the phone. The only server involved is a static file with bank promotions. Anonymous usage analytics (Mixpanel) can be switched off in the app and are off entirely in a build without a token.

## Supported supermarkets

| Supermarket | Prices | Cart handoff |
|---|---|---|
| **Coto Digital** | Live (the online branch) | In-app web view; a native button loads the cart into the session you signed in to |
| **Carrefour** | Live, by postal code | Link that opens a full cart |
| **Día** | Live, by postal code | Link that opens a full cart |
| **Jumbo, Disco, Vea** | Live, by postal code | In-app web view; a native button loads the cart, and the store asks for your account to pay |
| **ChangoMás** | Live, by postal code | Link that opens a full cart |
| **La Anónima** | Live, by the branch of your postal code | In-app web view; a native button loads the cart, and the store asks for your account to pay |

If a supermarket doesn't answer, the list falls back to the catalog's estimated prices and says so. Endpoints and how they are used: [`docs/DATA-SOURCES.md`](docs/DATA-SOURCES.md).

> [!NOTE]
> Qué Como is not affiliated with any supermarket, bank or wallet it shows. It reads the same public pages a browser does, at low volume and with a per-device cache. Names and logos belong to their owners.

## How it works

```
Onboarding ──► Profile (AsyncStorage)
                   │
                   ▼
            planner.ts (pure, deterministic, < 5 ms)
                   │  diet · allergies · variety · leftovers · budget · pantry
                   ▼
            Weekly plan ──► resolveCart() on the phone ──► Coto (Constructor.io)
                                    │                  ├─► VTEX (Carrefour, Día, Jumbo, Disco, Vea, ChangoMás)
                                    │                  └─► La Anónima (its results page)
                                    ▼
                    match.ts: ingredient → product (relevance, then lowest cost)
                                    ▼
              List by aisle · total vs. budget · chain comparison · supermarket cart
                                    ▲
            promos engine ◄── promos feed (JSON, refreshed by services/promos)
```

- **No server.** Native `fetch` has no CORS, so each phone queries the supermarkets directly with its own cache. There is no shared IP for a chain to block.
- **No accounts, no database.** Profile, plan, pantry, past weeks and the last cart live on the device, so the week is readable offline.
- **A seeded planner.** `src/lib/planner.ts` is a pure function of the profile, the catalog and a seed: hard filters for diet and allergens, then greedy scoring per slot (cooking time, variety, ingredient reuse, perishables early, budget, pantry).
- **Heuristic matching.** `src/lib/stores/match.ts` turns "500 g de nalga" into a product: it discards the wrong aisles and trap words, ranks by relevance and picks the cheapest option that covers the quantity.
- **Bank promos.** The only remote piece the project owns is a static JSON feed of bank and wallet promotions, built by the pipeline in [`services/promos`](services/promos) and bundled as a snapshot for when it is unreachable.
- **Its own catalog.** 60 everyday Argentine recipes and 77 ingredients with typical pack sizes and estimated prices (`src/data/`). `pnpm validate` checks allergens and diets: an allergen error is treated as a safety bug.
- **Native where it counts.** System tab bar and sheets, haptics, share sheet, local reminders, one a day at most ("Hoy conviene comprar en Coto", "¿El pollo está en el freezer?") and a kitchen mode that keeps the screen awake.

The full design is in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Getting started

You need Node 22.18 or newer and [pnpm](https://pnpm.io) (the version is pinned in `package.json`; `corepack enable` picks it up).

```bash
pnpm install
pnpm start        # Metro; open it with a development build (iOS or Android)
pnpm web          # browser preview (supermarkets block cross-origin requests there, so prices are estimates)
```

The app uses native modules (WebView, notifications), so on a phone it needs a development build, not Expo Go:

```bash
npx expo run:ios        # or: npx expo run:android
```

`ios/` and `android/` are generated by Expo prebuild and are not committed.

Analytics are optional: without `EXPO_PUBLIC_MIXPANEL_TOKEN` (see `.env.example`) nothing is sent, and nothing is ever sent from a development build or from a build outside the `production` update channel.

In development, the **Vos** tab has a **Demo** section that loads a sample household (two adults and a child, gluten-free, Coto), a variant with lunches and leftovers, or wipes everything.

The EAS project, the update URL and the App Store Connect app in `app.json` and `eas.json` belong to this project. To build and publish a fork, remove `owner`, `extra.eas.projectId` and `updates.url`, run `eas init`, and set your own bundle identifiers and `ascAppId`. iOS builds need macOS and Xcode.

## Scripts

| Command | What it does |
|---|---|
| `pnpm typecheck` | TypeScript |
| `pnpm lint` | ESLint (Expo config) |
| `pnpm test` | Jest: planner, matching, cart, promos engine, UI behaviour and the promos pipeline |
| `pnpm validate` | Checks recipes and ingredients: allergens, diets and ids |
| `pnpm fingerprint:check` / `fingerprint:write` | Compares the native fingerprint with `fingerprint.json`. If it changes, the change touches native code: bump `version` in `app.json` and make a new build |
| `node scripts/probe-stores.mjs "leche entera"` | Queries each supermarket and prints the normalized products |
| `node scripts/eval-matching.mjs [chains]` | Resolves the whole catalog with `resolveCart` (the same code the phone runs) to review the matching |
| `node scripts/calibrate-prices.mjs [--write]` | Recalibrates the estimated prices in `ingredients.json` |
| `node scripts/recipe-images.mjs` | Regenerates the bundled WebP photos from the masters in `assets/recipes/source/` (not committed; needs `cwebp`) |

## Project layout

```
src/
  app/              Routes only (Expo Router): welcome, onboarding, generating, tabs, recipe
  features/         Screens and their components: onboarding, table, plan, recipe, cart, promos, vos
  components/ui/    Shared primitives (text, buttons, sheets, doodles, controls)
  theme/            "Mesa" tokens (light and dark) and the Hanken Grotesk type roles
  lib/              Pure domain logic
    planner.ts        Builds the week
    cart.ts           Resolves the cart on the phone
    stores/           Coto and VTEX adapters, and ingredient → product matching
    promos/           Bank-promo feed, schema and the "best day" engine
    pantry.ts         What is at home and what is left over
    notifications.ts  Local reminders (reminder-schedule.ts picks them)
  data/             recipes.json, ingredients.json, photo credits and the promos snapshot
assets/recipes/     Dish photos: the generated WebP heroes and thumbnails
services/promos/    The pipeline that builds the bank-promos feed (Node, runs on a timer)
scripts/            Catalog validation, supermarket probes, OTA helpers
docs/               Architecture, data sources, promos design and the release runbook
```

## Branches, CI and updates

- Changes land through a pull request to `staging`; `staging` is promoted to `main` with another pull request.
- **CI** (`.github/workflows/ci.yml`) runs on every pull request: typecheck, tests, catalog validation, native fingerprint, lint and an iOS bundle.
- **OTA** (`.github/workflows/ota.yml`) runs on merge: `staging` publishes to the `preview` channel (TestFlight builds) and `main` to `production`. It re-runs the same checks first and skips the publish when nothing that reaches the bundle changed.
- `runtimeVersion` follows `version` in `app.json`, so an update only reaches builds of that version. A native change needs a version bump and a new build.

The step-by-step runbook (releases, rollback, builds) is in [`docs/RELEASE.md`](docs/RELEASE.md).

## Documentation

| Document | What is in it |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | System design: modules, planner, supermarket integration, data |
| [`docs/RELEASE.md`](docs/RELEASE.md) | From a merge to the phone: OTA channels, rollback, builds |
| [`PRODUCT.md`](PRODUCT.md) | Who it is for, product principles, voice and microcopy rules |
| [`DESIGN.md`](DESIGN.md) | Visual language and component rules |
| [`services/promos/README.md`](services/promos/README.md) | The bank-promos pipeline |
| [`docs/DATA-SOURCES.md`](docs/DATA-SOURCES.md) | Which public endpoints the app and the pipeline read, and how |
| [`docs/PROMOS.md`](docs/PROMOS.md) | Design of the bank-promos feed and the savings engine |
| [`docs/ANALITICA.md`](docs/ANALITICA.md) | Anonymous analytics: metrics, the event catalog and the privacy rules (Spanish) |

## Contributing

Issues and pull requests are welcome. Read [`CONTRIBUTING.md`](CONTRIBUTING.md) first: it covers the setup, the checks a change has to pass and the few rules the codebase follows. To report a security problem, see [`SECURITY.md`](SECURITY.md).

## Status

A working MVP in beta testing on TestFlight. The Coto cart handoff has not been verified end to end with a real account yet.

## License and credits

The code is released under the [MIT License](LICENSE).

- **Dish photos** come from Pexels, under the Pexels License, and are not covered by the MIT license. Author and source for each one are in [`src/data/image-credits.json`](src/data/image-credits.json) and inside the app (Vos › Fotos).
- **Supermarket, bank and wallet names and logos** are trademarks of their owners, shown only to identify them. They are not covered by the MIT license.
- **Prices and promotions** come from each company's public pages and can change at any time.
- Type is [Hanken Grotesk](https://github.com/marcologous/hanken-grotesk) (SIL Open Font License) and icons are [Lucide](https://lucide.dev) (ISC; some derive from Feather, MIT).
