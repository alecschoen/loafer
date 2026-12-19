#!/usr/bin/env bash
# Single source of truth for the project. Rebranding = edit this file,
# then re-run scripts/gen-branding.sh to regenerate the branding patch.

# --- Identity -------------------------------------------------------------
PRODUCT_NAME="Loafer"
PRODUCT_NAME_LOWER="loafer"
COMPANY_NAME="alec.shoes"
# Reverse-DNS of alec.shoes: the macOS bundle identifier, and on Linux the
# app id systemd's scope and the desktop portals see, with a hidden
# $BUNDLE_ID.desktop installed beside $PRODUCT_NAME_LOWER.desktop (LOAF-179).
BUNDLE_ID="shoes.alec.Loafer"

# An out dir's browser (LOAF-179): "loafer" since 0.2, "chrome" in one built
# before; with both there, the newer (a rebuild leaves the other behind).
loafer_bin() {
  if [[ -x "$1/loafer" && ( ! -x "$1/chrome" || "$1/loafer" -nt "$1/chrome" ) ]]; then
    echo "$1/loafer"
  else
    echo "$1/chrome"
  fi
}

# --- Chromium pin ---------------------------------------------------------
# Bump this to upgrade. Find tags: https://chromiumdash.appspot.com/releases
CHROMIUM_VERSION="159.0.8154.112"
CHROMIUM_MILESTONE="159"

# --- ungoogled-chromium pin ----------------------------------------------
# Their tags track Chromium stable: <chromium-version>-<revision>.
# Keep this in lockstep with CHROMIUM_VERSION above.
UNGOOGLED_TAG="159.0.8154.112-1"
UNGOOGLED_REPO="https://github.com/ungoogled-software/ungoogled-chromium.git"
UNGOOGLED_CHECKOUT="${UNGOOGLED_CHECKOUT:-$HOME/src/vendor/ungoogled-chromium}"
# Windows' own patches (LOAF-466): a chosen few, vendored into 05-ungoogled-win
# by scripts/vendor-ungoogled-win.sh. Tagged <chromium-version>-<rev>.<winrev>,
# often a few days after the main repo; upgrade.sh moves it when one exists.
UNGOOGLED_WIN_TAG="159.0.8154.112-1.1"
UNGOOGLED_WIN_REPO="https://github.com/ungoogled-software/ungoogled-chromium-windows.git"
UNGOOGLED_WIN_CHECKOUT="${UNGOOGLED_WIN_CHECKOUT:-$HOME/src/vendor/ungoogled-chromium-windows}"

# --- DNS over HTTPS -------------------------------------------------------
# ungoogled-chromium sets the DoH default to OFF, which is weaker than stock
# Chromium's "automatic" -- every lookup goes to whatever resolver DHCP handed
# out, in cleartext. Your ISP then has your browsing history by hostname even
# though the pages are HTTPS.
#
# DOH_MODE:
#   secure    DoH only. If it fails, resolution fails -- loudly. No silent
#             downgrade to cleartext. This is the point of the exercise.
#   automatic DoH when available, cleartext fallback. Survives captive
#             portals; leaks silently when the resolver is unreachable.
#
# "secure" breaks captive portals (hotel/airport wifi) until you switch it in
# Settings > Privacy > Use secure DNS. That failure is visible and fixable;
# a silent cleartext fallback is neither.
DOH_MODE="secure"

# Quad9: Swiss non-profit, no query logging, and it blocks known-malicious
# domains -- which partially restores what safe_browsing_mode=0 gave up,
# without sending any URL to Google.
# Alternatives: https://dns.mullvad.net/dns-query  (no filtering, no logging)
#               https://cloudflare-dns.com/dns-query  (fastest, but Cloudflare)
#               https://dns.nextdns.io/<profile>  (configurable, account-based)
DOH_TEMPLATE="https://dns.quad9.net/dns-query"

# --- Paths ----------------------------------------------------------------
# Where `fetch chromium` put things. src/ lives underneath.
CHROMIUM_ROOT="${CHROMIUM_ROOT:-$HOME/src/chromium}"
CHROMIUM_SRC="$CHROMIUM_ROOT/src"

# Build output dir name under $CHROMIUM_SRC/out/
OUT_DIR="${OUT_DIR:-Default}"

# --- Windows toolchain (LOAF-466) ------------------------------------------
# Windows is cross-compiled here with Microsoft's compiler and SDK, packaged
# once from a Windows install (depot_tools' package_from_installed.py: VS 2026
# 18.12, MSVC 14.52, SDK 10.0.28000) and kept in ~/src/vendor/win-toolchain.
# The tree's win_toolchain hook and gn's Windows setup both read these; without
# them the hook asks Google's private bucket and fails the sync. The key names
# Chromium's own toolchain hash, read from the tree so an upgrade that moves it
# still maps to ours. When Chromium starts requiring a newer MSVC or SDK, the
# package is made again and WIN_TOOLCHAIN_HASH changes.
WIN_TOOLCHAIN_HASH="a6fd8dc589"
export DEPOT_TOOLS_WIN_TOOLCHAIN_BASE_URL="${DEPOT_TOOLS_WIN_TOOLCHAIN_BASE_URL:-$HOME/src/vendor/win-toolchain}"
# sync.sh calls it again after checking out a new version, before the hooks.
win_toolchain_env() {
  local h
  h=$(sed -n "s/^TOOLCHAIN_HASH = '\([0-9a-f]*\)'.*/\1/p" \
    "$CHROMIUM_SRC/build/vs_toolchain.py" 2>/dev/null) || true
  if [[ -n "$h" ]]; then export "GYP_MSVS_HASH_$h=$WIN_TOOLCHAIN_HASH"; fi
}
win_toolchain_env
