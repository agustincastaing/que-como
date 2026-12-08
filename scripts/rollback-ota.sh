#!/usr/bin/env bash
# Undoes the latest OTA of a channel (eas update:rollback).
#
#   pnpm ota:rollback:preview            (TestFlight)
#   pnpm ota:rollback:prod "motivo"      (App Store)
#   DRY_RUN=1 pnpm ota:rollback:preview  (shows what it would undo, touches nothing)
#
# OTAs go out from ota.yml on every merge, so a broken one reaches testers in
# minutes; the way back should not be reading eas-cli's --help. Runbook and
# drill: docs/RELEASE.md.
#
# `eas update:rollback <group>` republishes the PREVIOUS update of that group
# (or the bundle embedded in the binary if there is none). It requires the
# group to be the latest of its branch and runtime, so it is done once per
# runtime that has updates.
set -euo pipefail

cd "$(dirname "$0")/.."
# shellcheck source=scripts/ota-lib.sh
source scripts/ota-lib.sh

PROFILE="${1:-}"
shift || true
MESSAGE="${*:-}"

if [[ "$PROFILE" != "preview" && "$PROFILE" != "production" ]]; then
  echo "uso: $0 <preview|production> [\"motivo\"]" >&2
  exit 1
fi

CHANNEL=$(channel_for_profile "$PROFILE")

echo "Canal: $CHANNEL"
echo "Buscando el último update de iOS de cada runtime…"
echo

# stderr is not thrown away: on failure eas_json shows it, so an expired
# token or a network error reads as such, not as "nothing to roll back".
if ! LIST=$(eas_json update:list --branch "$CHANNEL" --platform ios --limit 20 --non-interactive); then
  echo "No pude listar los updates de $CHANNEL (mirá el error de arriba)." >&2
  exit 1
fi

# The JSON has no createdAt: the list itself is newest first and group_by
# keeps that order, hence .[0] and not a sort on a date. The newest group of
# a runtime is kept even when it is a roll back to embedded: picking an older
# one instead would make update:rollback refuse it ("must be the latest").
LATEST=$(jq -r '.currentPage
  | group_by(.runtimeVersion)
  | map(.[0])
  | .[] | "\(.group)\t\(.platforms)\t\(.runtimeVersion)\t\(.isRollBackToEmbedded == true)\t\(.message)"' <<< "$LIST")

if [[ -z "$LATEST" ]]; then
  echo "No hay updates para revertir en $CHANNEL." >&2
  exit 1
fi

TODO=""
while IFS=$'\t' read -r group platforms runtime embedded message; do
  if [[ "$embedded" == true ]]; then
    # Rolling back a roll back would republish the update that was just
    # undone. The runtime is already on the binary's bundle: nothing to do.
    printf '  runtime %s ya está en el bundle embebido: lo salteo\n' "$runtime"
    continue
  fi
  TODO+="$group"$'\t'"$platforms"$'\t'"$runtime"$'\t'"$message"$'\n'
done <<< "$LATEST"

if [[ -z "$TODO" ]]; then
  echo
  echo "Nada que revertir en $CHANNEL."
  exit 0
fi

echo "Se va a revertir:"
while IFS=$'\t' read -r group platforms runtime message; do
  [[ -n "$group" ]] || continue
  printf '  %-9s runtime %s\n      %s\n' "$platforms" "$runtime" "$message"
done <<< "$TODO"
echo
echo "Cada uno vuelve al update ANTERIOR de su runtime (o al bundle embebido si no hay)."
echo

if [[ "${DRY_RUN:-}" != 1 ]]; then
  read -r -p "¿Seguir? (escribí 'si'): " answer
  [[ "$answer" == "si" ]] || { echo "Cancelado."; exit 1; }
fi

while IFS=$'\t' read -r group platforms runtime message; do
  [[ -n "$group" ]] || continue
  echo
  echo "→ revirtiendo $platforms ($group)"
  # --platform ios: older groups also carry Android, and there is no Android
  # build to roll back.
  run_or_print "${EAS[@]}" update:rollback "$group" \
    --platform ios \
    --non-interactive \
    ${MESSAGE:+--message "$MESSAGE"}
done <<< "$TODO"

echo
if [[ "${DRY_RUN:-}" == 1 ]]; then
  echo "DRY_RUN: no se revirtió nada."
else
  echo "Listo. Verificá con: pnpm exec eas update:list --branch $CHANNEL --platform ios --limit 4"
fi
