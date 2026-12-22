# Release: from a merge to the phone

A short runbook. The reasoning behind each decision is in the comments of `.github/workflows/ota.yml` and `scripts/*-ota.sh`.

## How code ships

```
PR → staging ──(merge)──▶ ota.yml ──▶ preview channel ──▶ TestFlight builds (preview profile)
staging → main ─(merge)─▶ ota.yml ──▶ production channel ──▶ production-profile builds (App Store)
```

1. **Pull request to `staging`.** CI (`ci.yml`) runs typecheck, tests, catalog validation, the native fingerprint, lint and the iOS bundle.
2. **Merge to `staging`.** `ota.yml`:
   - compares HEAD with the commit EAS says is **live on the channel** (not with the previous push). If nothing that changed reaches the bundle (docs, CI, scripts, tests, `site/`), it does not publish;
   - if it has to publish, it runs the CI checks again (`.github/actions/checks`). If one fails, it does not publish;
   - `scripts/update-ota.sh preview` publishes for iOS only, with the pull request title as the message.
3. **Pull request `staging` → `main`, with a merge commit** (not a squash, or the branches diverge). On merge, `update-ota.sh production` looks at what is live on preview:
   - if it carries the same bundle as HEAD, it **republishes that same group** to production (`eas update:republish --group …`). Production gets exactly what was tested on TestFlight;
   - if not (a hotfix straight to `main`, or a preview OTA that failed), it publishes a new bundle and leaves a `::warning::` in the run.
   - Wait for the `staging` OTA to finish before merging to `main`: otherwise preview still has the previous bundle and production bundles again.

By hand, the same thing CI does:

| Command | What it does |
|---|---|
| `scripts/ota-changed.sh preview` | Is there anything for the bundle that the channel does not have? (read-only) |
| `DRY_RUN=1 pnpm update:prod` | Shows whether it would promote or bundle, and the exact command. Publishes nothing |
| `pnpm update:preview ["msg"]` / `pnpm update:prod ["msg"]` | Publishes. Without a message it uses HEAD's |

From GitHub: Actions → OTA → *Run workflow*. `preview` only from `staging`, `production` only from `main`. A manual run does not look at the diff: it always publishes.

Testers download the update on a cold start and apply it on the next one (the `expo-updates` default).

## Rolling back

```bash
DRY_RUN=1 pnpm ota:rollback:preview     # what it would undo, without touching anything
pnpm ota:rollback:preview               # TestFlight
pnpm ota:rollback:prod "reason"         # App Store
```

- Each runtime goes back to its **previous** update, or to the bundle embedded in the binary if there is none. If the latest is already a rollback to the embedded bundle, it is skipped.
- **After a rollback, fix or revert on the branch before merging anything else.** What is live no longer matches HEAD, so the next merge, even a docs-only one, publishes whatever is on the branch again.
- `expo-updates` only recovers on its own if the update crashes within the first 10 s of its first launch. A later crash, or one on another screen, stays until the rollback or the fix arrives.

- The script rolls back every runtime at once. For a single one: `pnpm exec eas update:rollback <group> --platform ios`.

**A fix for people still on the previous version.** Once `version` is bumped, merges only publish for the new one. A hotfix for the old one goes from a branch at its last commit in `main`, published by hand. Never lower `version` on code that has a newer native module: those phones don't have it and the app wouldn't start.

**Drill (do it once on preview, before there are real users):**
1. Merge a small, visible change to `staging` (a string in Vos).
2. On an iPhone with the TestFlight build, cold-start twice: it has to show up.
3. `pnpm ota:rollback:preview "drill"`.
4. Two more cold starts: the string has to disappear. Write down how long it took.
5. Revert the change on `staging` (see above: otherwise the next merge publishes it again).

## Adoption

```bash
pnpm exec eas channel:insights --channel production --runtime-version 1.0.2   # who runs what on the channel
pnpm exec eas update:list --branch production --platform ios --limit 5        # group ids
pnpm exec eas update:insights <group> --platform ios                          # launches, crashes and users of a group
```

Look at both after every production release. If nobody moves to the new group within a day, probably nobody cold-started the app twice.

## When a native build is needed

`runtimeVersion` is `version` in `app.json`: an OTA only reaches binaries with that same version. `pnpm fingerprint:check` (in CI and before every OTA) compares the native fingerprint with `fingerprint.json`:

- **Native change** (new module, SDK, config plugin, permissions, icon, splash): bump `version` in `app.json`, run `pnpm fingerprint:write` and make a build. OTAs published afterwards only reach that build.
- **Not native** (`eas.json`, scripts, tooling, `.gitignore`): `pnpm fingerprint:write` and commit.

## Which binary listens to which channel

The channel is baked into the binary at build time, and Apple publishes to the App Store **the same binary** that was on TestFlight.

| `eas.json` profile | Channel | What for |
|---|---|---|
| `preview` | `preview` | TestFlight: receives what lands on `staging` |
| `production` | `production` | App Store candidate: receives what lands on `main` |

> ⚠️ **Never submit a `preview`-profile build for App Store review.** Users would receive the OTAs from `staging`. The candidate is built with `--profile production`; while it is on TestFlight it receives production OTAs, and that is the last test.

## Build and submit

With an App Store Connect API key stored in EAS, the build uploads to TestFlight on its own:

```bash
# 1. Bump ios.buildNumber in app.json (appVersionSource is "local"); for a native change, also "version" and pnpm fingerprint:write
# 2. TestFlight (preview channel):
pnpm exec eas build -p ios --profile preview --auto-submit
# 3. App Store candidate (production channel):
pnpm exec eas build -p ios --profile production --auto-submit
```

`--auto-submit` uploads the binary to App Store Connect / TestFlight. Submitting it for App Store review is done by hand in App Store Connect, choosing a `production`-profile build.

## The App Store header

On iOS 27 the product page opens with a video that plays by itself, muted and in a loop. Ours is the onboarding's table turning one place per day: the loop is the week.

```bash
node scripts/store-header.mjs --draft   # dist/store/header-draft.mp4, to look at
node scripts/store-header.mjs           # dist/store/header.mp4 (3840 × 1646, 60 fps) and header.png, its poster
```

The week it shows and the crop of each photo are at the top of the script; the motion is in `scripts/store-header/scene.html`. The script stops if the end of the loop isn't its beginning. [Apple's rules](https://developer.apple.com/app-store/asset-best-practices/) for it: no prices, no logos of others, one idea.

It doesn't need a build or a version. In App Store Connect: **Asset Library** → + → *Upload Creative Assets*, set the poster frame to the first one, submit it for review, and once it's approved choose it in the live version's *Header and Search Results* tab. Look at it in the Preview tool first, on iPhone and iPad, in light and dark mode.
