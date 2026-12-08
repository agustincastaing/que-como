# shellcheck shell=bash
# Shared pieces of the OTA scripts (update-ota.sh, ota-changed.sh,
# rollback-ota.sh). Sourced, never run: the caller sets `set -euo pipefail`
# and cd's to the repo root first. Written for bash 3.2 too (macOS /bin/bash),
# so no associative arrays, mapfile or ${var,,}.

# eas-cli is an exact devDependency, so the version and its integrity hashes
# live in pnpm-lock.yaml and CI and a terminal run the same CLI. (`npx eas`
# would resolve an unrelated package named "eas".)
EAS=(pnpm exec eas)

# DRY_RUN=1 prints the commands that publish, republish or roll back instead
# of running them. The read-only queries (channel:view, update:list,
# update:view) still run, so a dry run shows the real decision.
run_or_print() {
  if [[ "${DRY_RUN:-}" == 1 ]]; then
    printf '[DRY_RUN] se correría:'
    printf ' %q' "$@"
    printf '\n'
  else
    "$@"
  fi
}

# Read-only eas query with --json. eas-cli prints a human-readable copy of the
# result on stderr, which is noise in a log; but stderr is also where auth and
# network errors go, so it is kept and shown when the command fails.
# Anything before the JSON is dropped: with stale node_modules, `pnpm exec`
# installs first and prints its progress on stdout (seen locally).
eas_json() {
  local err out status=0
  err=$(mktemp)
  out=$("${EAS[@]}" "$@" --json 2>"$err") || status=$?
  if [[ $status -ne 0 ]]; then
    cat "$err" >&2
  fi
  rm -f "$err"
  printf '%s\n' "$out" | sed -n '/^[[{]/,$p'
  return "$status"
}

# GitHub annotation in CI, plain stderr line in a terminal.
warn() {
  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
    echo "::warning::$*"
  else
    echo "Aviso: $*" >&2
  fi
}

# The channel comes from eas.json so the profile a build was made with and
# the channel its updates go to cannot drift apart.
channel_for_profile() {
  # shellcheck disable=SC2016 # the ${...} is a JS template literal, not bash
  node -e '
    const eas = require("./eas.json");
    const build = eas.build[process.argv[1]];
    if (!build?.channel) throw new Error(`eas.json: ${process.argv[1]} no tiene channel`);
    console.log(build.channel);
  ' "$1"
}

# EAS environments are a fixed set (development/preview/production) while
# channels are free names: a "qa" channel already showed up once. Mapped by
# hand so a new channel fails here instead of loading the wrong variables.
environment_for_channel() {
  case "$1" in
    preview) echo preview ;;
    production) echo production ;;
    *) echo "No sé qué environment de EAS corresponde al canal '$1': agregalo en scripts/ota-lib.sh" >&2; return 1 ;;
  esac
}

# runtimeVersion policy "appVersion": the runtime is app.json "version".
runtime_version() {
  node -p 'require("./app.json").expo.version'
}

# Prints "<group>\t<gitCommitHash>" of the iOS update that is live on a
# channel for a runtime, or returns 1 with the reason on stderr. "Live" means
# the newest iOS group on the branch the channel points to; a roll back to the
# embedded bundle has no commit, so it counts as "unknown" too.
#
# Three read-only calls because no single one has everything: channel:view
# gives the branch (and only the newest group of any runtime), update:list
# filters by platform and runtime but has no commit, update:view has it.
live_update() {
  local channel=$1 runtime=$2 json branch latest group sha
  json=$(eas_json channel:view "$channel" --non-interactive) \
    || { echo "No pude leer el canal $channel de EAS." >&2; return 1; }
  # A channel mid branch-rollout points to two branches: there is no single
  # live update, so the caller takes the safe path.
  branch=$(jq -r '[.currentPage.updateBranches[].name] | if length == 1 then .[0] else empty end' <<< "$json")
  if [[ -z "$branch" ]]; then
    echo "El canal $channel no apunta a una sola rama." >&2
    return 1
  fi
  latest=$(eas_json update:list --branch "$branch" --platform ios --runtime-version "$runtime" \
    --limit 1 --non-interactive) \
    || { echo "No pude listar los updates de la rama $branch." >&2; return 1; }
  group=$(jq -r '.currentPage[0] // empty | select(.isRollBackToEmbedded != true) | .group' <<< "$latest")
  if [[ -z "$group" ]]; then
    if [[ $(jq -r '.currentPage[0].isRollBackToEmbedded // false' <<< "$latest") == true ]]; then
      echo "Lo último en $channel ($runtime) es una vuelta al bundle embebido." >&2
    else
      echo "No hay updates de iOS en $channel para el runtime $runtime." >&2
    fi
    return 1
  fi
  sha=$(eas_json update:view "$group" | jq -r '.[] | select(.platform == "ios") | .gitCommitHash // empty') \
    || { echo "No pude leer el update $group." >&2; return 1; }
  if [[ -z "$sha" ]]; then
    echo "El update $group no tiene commit asociado." >&2
    return 1
  fi
  printf '%s\t%s\n' "$group" "$sha"
}

# Like live_update, but only the commit, and only if this clone has it (the
# diff needs the object; a force-pushed-away commit is as good as unknown).
live_commit() {
  local line sha
  line=$(live_update "$1" "$2") || return 1
  sha=${line#*$'\t'}
  if ! git cat-file -e "$sha^{commit}" 2>/dev/null; then
    echo "El commit $sha (vivo en $1) no está en esta historia." >&2
    return 1
  fi
  echo "$sha"
}

# Files between <base> and HEAD that end up in the bundle, one per line.
# Everything counts except what is known not to ship: docs, CI, scripts,
# tests and the static site (site/). A new folder counts just
# in case, which is the cheap side of the error.
bundle_changes() {
  git diff --name-only "$1" HEAD \
    | grep -vE '\.md$' \
    | grep -vE '^(docs|scripts|site|\.github)/' \
    | grep -vE '(__tests__/|\.test\.[jt]sx?$|^jest\.)' \
    | grep -vE '^(fingerprint\.json|\.gitignore)$' || true
}

# Update message for a commit. A merge commit from GitHub reads
# "Merge pull request #9 from owner/branch", blank line, PR title: the title
# is what says what changed. Anything else (squash, direct commit) keeps its
# subject line.
update_message() {
  git log -1 --format=%B "${1:-HEAD}" | awk '
    NR == 1 && /^Merge pull request #[0-9]+ from / { merge = 1; subject = $0; next }
    NR == 1 { print; done = 1; exit }
    merge && NF { gsub(/^[[:space:]]+|[[:space:]]+$/, ""); print; done = 1; exit }
    END { if (!done && subject != "") print subject }
  '
}
