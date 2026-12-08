#!/usr/bin/env bash
# OTA publish for an eas.json build profile. CI calls it from
# .github/workflows/ota.yml on every merge to staging/main; by hand it is
#
#   pnpm update:preview ["mensaje"]    (TestFlight builds)
#   pnpm update:prod ["mensaje"]       (App Store builds)
#   DRY_RUN=1 pnpm update:prod         (shows what it would do, publishes nothing)
#
# Without a message it uses HEAD's: the PR title for a GitHub merge commit.
#
# production does not re-bundle what preview already tested: if the commit
# live on preview has the same tree as HEAD, that exact update group is
# republished to production. Only when they differ (a hotfix pushed straight
# to main, a preview that failed to publish) does it bundle afresh, with a
# warning. "Same tree" ignores the paths that never reach the bundle (the
# list in bundle_changes): a docs-only merge to staging publishes nothing to
# preview, and must not turn the next promotion into a fresh bundle. The
# logic lives here and not in the workflow so a terminal and CI make the same
# decision.
set -euo pipefail

cd "$(dirname "$0")/.."
# shellcheck source=scripts/ota-lib.sh
source scripts/ota-lib.sh

PROFILE="${1:-}"
shift || true
MESSAGE="${*:-}"

if [[ "$PROFILE" != "preview" && "$PROFILE" != "production" ]]; then
  echo "uso: $0 <preview|production> [\"mensaje del update\"]" >&2
  exit 1
fi

if [[ -z "$MESSAGE" ]]; then
  MESSAGE=$(update_message HEAD)
fi
if [[ -z "$MESSAGE" ]]; then
  echo "Falta el mensaje del update (queda en el historial de EAS)." >&2
  exit 1
fi

CHANNEL=$(channel_for_profile "$PROFILE")
ENVIRONMENT=$(environment_for_channel "$CHANNEL")
RUNTIME=$(runtime_version)

echo "Perfil: $PROFILE · canal: $CHANNEL · environment: $ENVIRONMENT · runtime: $RUNTIME"
echo "Mensaje: $MESSAGE"
echo

if [[ "$PROFILE" == production ]]; then
  PREVIEW_CHANNEL=$(channel_for_profile preview)
  if ! line=$(live_update "$PREVIEW_CHANNEL" "$RUNTIME"); then
    warn "No pude leer qué está vivo en $PREVIEW_CHANNEL: publico un bundle nuevo en $CHANNEL, que nadie probó en TestFlight."
  else
    group=${line%%$'\t'*}
    sha=${line#*$'\t'}
    if ! git cat-file -e "$sha^{commit}" 2>/dev/null; then
      warn "Lo vivo en $PREVIEW_CHANNEL ($sha) no está en esta historia: publico un bundle nuevo en $CHANNEL."
    elif [[ -n "$(bundle_changes "$sha")" ]]; then
      warn "HEAD no es lo que está probado en $PREVIEW_CHANNEL (${sha:0:7}); ¿un hotfix directo a main? Publico un bundle nuevo en $CHANNEL, sin pasar por TestFlight."
    elif ! git diff --quiet HEAD; then
      # Only reachable from a terminal: eas update would bundle the working
      # tree, so the republish would not be what the person has in front.
      warn "Hay cambios sin commitear: publico un bundle nuevo en vez de promover $PREVIEW_CHANNEL."
    else
      echo "HEAD lleva el mismo bundle que lo vivo en $PREVIEW_CHANNEL (${sha:0:7}, grupo $group)."
      echo "Promuevo ese mismo grupo a $CHANNEL, sin volver a bundlear."
      echo
      # --group and not --channel: eas-cli 27.2.0 only accepts --group in
      # non-interactive mode, and it pins the exact group that was checked
      # above even if preview publishes again in between. Republish carries
      # the bundle as built with the preview EAS environment, so its
      # EXPO_PUBLIC_* values (EXPO_PUBLIC_MIXPANEL_TOKEN, docs/ANALITICA.md)
      # must be the same in preview and production; if they ever differ,
      # production must go back to bundling afresh.
      run_or_print "${EAS[@]}" update:republish \
        --group "$group" \
        --destination-channel "$CHANNEL" \
        --platform ios \
        --non-interactive \
        --message "$MESSAGE (promovido de $PREVIEW_CHANNEL ${sha:0:7})"
      exit 0
    fi
  fi
fi

# --platform ios: there is no Android build, and an Android-only bundling
# error should not block the iOS publish. --environment is mandatory in
# non-interactive mode (it loads the EAS-hosted variables, such as
# EXPO_PUBLIC_MIXPANEL_TOKEN). --clear-cache because Metro does not key its
# cache on EXPO_PUBLIC_* values: a stale bundle could keep an old token.
run_or_print "${EAS[@]}" update \
  --channel "$CHANNEL" \
  --environment "$ENVIRONMENT" \
  --platform ios \
  --clear-cache \
  --non-interactive \
  --message "$MESSAGE"
