# Contributing to Qué Como

Thanks for taking the time. This is a small project, so the process is light.

## Before you start

- For a bug, open an issue with what you did, what you expected and what happened. If it is about a wrong product or price, include the supermarket and the ingredient.
- For a feature or a larger change, open an issue first so we can agree on the approach before you write code.
- Security problems do not go in public issues: see [SECURITY.md](SECURITY.md).

## Setup

You need Node 22.18 or newer and pnpm (`corepack enable` picks up the pinned version).

```bash
pnpm install
pnpm start          # Metro; open it with a development build
npx expo run:ios    # or run:android, the first time or after a native change
```

Read [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for how the planner, the supermarket adapters and the matching fit together.

## Checks

A pull request has to pass the same checks CI runs:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm validate            # catalog: allergens, diets, ids
pnpm fingerprint:check   # fails if the change touches native code
```

If you change behaviour, add or update a test. The planner, the matching and the promos engine are pure functions and cheap to test; start there.

## Rules the codebase follows

- **Routes are thin.** Files under `src/app/` only wire a route to a screen in `src/features/`.
- **Domain logic is pure.** `src/lib/` has no React Native imports beyond storage and notifications; keep it testable in Node.
- **Styles** go through `makeStyles((c) => ({...}))` and the tokens in `src/theme/`. **All text** goes through `<T v="role">`. **Icons** come from `lucide-react-native`, re-exported in `src/components/ui/icons.ts`.
- **Copy is Rioplatense Spanish** with voseo ("Elegí", "Cambiá"). The voice rules are in [`PRODUCT.md`](PRODUCT.md).
- **Allergens are a safety feature.** A recipe's allergens are derived from its ingredients and checked by `pnpm validate`. Never loosen a filter to make a test pass.
- **Native dependencies** are added with `npx expo install <pkg>`. `ios/` and `android/` are generated and never edited by hand. A native change needs a `version` bump in `app.json` and `pnpm fingerprint:write`.
- **Expo moves fast.** Check the installed types or the [versioned docs](https://docs.expo.dev/versions/v58.0.0/) before using an Expo or React Native API from memory.

## Recipes and ingredients

The catalog lives in `src/data/recipes.json` and `src/data/ingredients.json`. A new recipe needs an id, servings for one adult, steps written with voseo, and ingredients that already exist in `ingredients.json` (or new ones with pack size, search terms and an estimated price). Run `pnpm validate` after every change.

A dish photo needs a license that allows using it in the app (the current ones are under the Pexels License) and an entry in `src/data/image-credits.json` with its author, license and source. The masters are not committed, because unmodified stock originals should not be redistributed from here: download the one you need from its source URL into `assets/recipes/source/<id>.jpg` and run `node scripts/recipe-images.mjs`, which writes the WebP hero and thumbnail that do get committed.

## Pull requests

- Branch from `staging` and open the pull request against `staging`.
- Keep it to one change. Say what problem it solves and how you tested it; add screenshots for anything visible.
- Do not include secrets, personal data or supermarket session cookies in code, fixtures or screenshots.

By contributing you agree that your work is released under the project's [MIT License](LICENSE).
