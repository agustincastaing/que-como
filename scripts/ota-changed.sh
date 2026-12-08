#!/usr/bin/env bash
# Does HEAD carry anything for the bundle that the channel does not have yet?
# Prints "yes" or "no" on the last line (and writes changed=yes|no to
# $GITHUB_OUTPUT in CI). ota.yml calls it before publishing; by hand:
#
#   scripts/ota-changed.sh preview
#
# The base is the commit EAS says is live on the channel, not the previous
# tip of the branch: a failed or cancelled run would otherwise leave its
# change behind, and the next docs-only merge would diff against it, say
# "nothing to ship", and leave the channel stale without a word.
set -euo pipefail

cd "$(dirname "$0")/.."
# shellcheck source=scripts/ota-lib.sh
source scripts/ota-lib.sh

PROFILE="${1:-}"
if [[ "$PROFILE" != "preview" && "$PROFILE" != "production" ]]; then
  echo "uso: $0 <preview|production>" >&2
  exit 1
fi

answer() {
  [[ -n "${GITHUB_OUTPUT:-}" ]] && echo "changed=$1" >> "$GITHUB_OUTPUT"
  echo "$1"
}

CHANNEL=$(channel_for_profile "$PROFILE")
RUNTIME=$(runtime_version)

# Unknown base (nothing published for this runtime, roll back to embedded,
# EAS unreachable, commit not in history): publish. Shipping an identical
# bundle costs a download; skipping a real change costs a stale channel.
if ! base=$(live_commit "$CHANNEL" "$RUNTIME"); then
  echo "Sin commit vivo confiable en $CHANNEL: publico igual."
  answer yes
  exit 0
fi
echo "Vivo en $CHANNEL ($RUNTIME): $base"

# The exclusion list lives in bundle_changes (scripts/ota-lib.sh), shared with
# the production promotion in update-ota.sh.
tocados=$(bundle_changes "$base")

if [[ -n "$tocados" ]]; then
  echo "Cambios que entran al bundle:"
  echo "$tocados"
  answer yes
else
  echo "Nada que entre al bundle desde $base: no hay OTA que sacar."
  answer no
fi
