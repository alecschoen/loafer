#!/bin/bash
# /usr/bin/loafer: starts the packaged Loafer in /opt/loafer (LOAF-156).
#
# The same flags as scripts/run.sh, with the profile in ~/.config/loafer
# (honouring XDG_CONFIG_HOME) instead of the development loafer-dev. Extra
# flags go in ~/.config/loafer-flags.conf, one or more per line, # for
# comments -- the convention of Arch's own chromium package.
CONFIG="${XDG_CONFIG_HOME:-$HOME/.config}"
FLAGS=()
if [[ -f "$CONFIG/loafer-flags.conf" ]]; then
  while read -r line; do
    line="${line%%#*}"
    read -ra words <<<"$line"
    FLAGS+=("${words[@]}")
  done <"$CONFIG/loafer-flags.conf"
fi

# Lets the browser know how it was started (Chromium's own wrapper does this).
export CHROME_WRAPPER="$(readlink -f "$0")"

exec /opt/loafer/loafer \
  --user-data-dir="$CONFIG/loafer" \
  --disable-features=OptimizationHints,MediaRouter \
  --no-default-browser-check \
  --no-first-run \
  "${FLAGS[@]}" "$@"
