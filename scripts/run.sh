#!/usr/bin/env bash
# Launch the build with a dedicated profile so it never touches your daily
# browser's data. Extra args are passed through.
#
#   scripts/run.sh                       the build config.sh names
#   LOAFER_OUT=Dev scripts/run.sh        the Dev build, on its own profile
#   LOAFER_OUT=Dev scripts/run.sh --copy-profile
#                                        ...first copied from the daily one
#
# The profiles (LOAF-274): the installed launcher runs through this script,
# so its default, ~/.local/share/loafer-dev, is the daily profile, whatever
# its name says. The Dev build defaults to one of its own,
# ~/.local/share/loafer-devbuild: Chromium allows one browser per profile,
# so on a shared one a Dev launch beside a running Release only opened a
# window in the Release. LOAFER_PROFILE overrides both.
#
# --copy-profile (this script's own, not passed on) replaces the Dev
# profile with a copy of the daily one -- spaces, pins, tabs, settings --
# and refuses while a browser runs on either: a profile copied mid-write can
# be corrupt. A reflink copy on btrfs, so instant and free until files
# change; caches are left out.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh

COPY=0
if [[ "${1:-}" == "--copy-profile" ]]; then
  COPY=1
  shift
fi

# Which build to run: LOAFER_OUT=Release|Dev|Default overrides config.sh's
# OUT_DIR. The desktop entry launches through this script, so switching the
# build the taskbar icon starts is an env var, not a reinstall.
OUT="${LOAFER_OUT:-$OUT_DIR}"
case "$(uname -s)" in
  Darwin) BIN="$CHROMIUM_SRC/out/$OUT/Chromium.app/Contents/MacOS/Chromium" ;;
  *)      BIN="$(loafer_bin "$CHROMIUM_SRC/out/$OUT")" ;;
esac

[[ -x "$BIN" ]] || { echo "error: no binary at $BIN -- run scripts/build.sh" >&2; exit 1; }

DAILY="$HOME/.local/share/$PRODUCT_NAME_LOWER-dev"
if [[ "$OUT" == "Dev" ]]; then
  DEFAULT_PROFILE="$HOME/.local/share/$PRODUCT_NAME_LOWER-devbuild"
else
  DEFAULT_PROFILE="$DAILY"
fi
PROFILE="${LOAFER_PROFILE:-$DEFAULT_PROFILE}"

# Whether a browser holds |dir|: Chromium's lock is a symlink to
# "<host>-<pid>"; a stale one (a crash) names a pid that is gone.
profile_in_use() {
  local target host pid
  target="$(readlink "$1/SingletonLock" 2>/dev/null)" || return 1
  host="${target%-*}"; pid="${target##*-}"
  [[ "$host" == "$(uname -n)" && "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null
}

if (( COPY )); then
  if [[ "$PROFILE" == "$DAILY" ]]; then
    echo "error: --copy-profile copies the daily profile into another one; this run uses the daily profile itself ($PROFILE)" >&2
    exit 1
  fi
  [[ -d "$DAILY" ]] || { echo "error: no daily profile at $DAILY" >&2; exit 1; }
  for p in "$DAILY" "$PROFILE"; do
    if profile_in_use "$p"; then
      echo "error: a browser is running on $p -- quit it first: a profile copied mid-write can be corrupt" >&2
      exit 1
    fi
  done
  echo ">> copying the daily profile ($DAILY) to $PROFILE"
  TMP="$PROFILE.copy-$$"
  rm -rf "$TMP"
  cp -a --reflink=auto "$DAILY" "$TMP"
  # Its lock files are the daily profile's, and caches only cost room.
  rm -f "$TMP"/Singleton{Lock,Cookie,Socket}
  rm -rf "$TMP"/{GrShaderCache,GraphiteDawnCache,ShaderCache}
  for d in "$TMP"/Default "$TMP"/Profile\ *; do
    [[ -d "$d" ]] || continue
    rm -rf "$d"/{Cache,"Code Cache",GPUCache,DawnGraphiteCache,DawnWebGPUCache}
  done
  rm -rf "$PROFILE"
  mv "$TMP" "$PROFILE"
fi

mkdir -p "$PROFILE"
echo ">> out/$OUT on $PROFILE"

exec "$BIN" \
  --user-data-dir="$PROFILE" \
  --disable-features=OptimizationHints,MediaRouter \
  --no-default-browser-check \
  --no-first-run \
  "$@"
