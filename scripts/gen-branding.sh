#!/usr/bin/env bash
# Generate every branding patch from config.sh -- WITHOUT touching the tree
# except for files whose content actually changes.
#
# Two layers, because layering is not a style choice:
#
#   patches/00-branding/          code identity (BRANDING file, scheme,
#                                 omnibox, internal-URL presentation) --
#                                 files no other layer touches, diffed
#                                 against pristine. The Linux-only names are
#                                 gen-linux.sh's (patches/30-linux).
#   patches/06-branding-strings/  everything that must be diffed against the
#                                 POST-UNGOOGLED baseline because ungoogled
#                                 edits the same file: the Chromium->product
#                                 string rewrite (remove-uneeded-ui.patch edits
#                                 settings_chromium_strings.grdp), and the two
#                                 code files ungoogled also patches.
#
# Baseline reconstruction, patch saving and the guarded tree sync live in
# scripts/lib/gen-layer.sh (shared with gen-privacy.sh). The tree is written
# only where content changes -- see docs/patching.md, "regeneration tax".
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh
source ./scripts/lib/gen-layer.sh
layer_init "$@"
SRC="$CHROMIUM_SRC"

# Files no other layer touches: diffed against pristine.
CODE_FILES=(
  chrome/app/theme/chromium/BRANDING
  chrome/common/chrome_content_client.cc
  chrome/browser/autocomplete/chrome_autocomplete_provider_client.cc
  ui/webui/resources/cr_elements/icons.html.ts
  components/omnibox/browser/builtin_provider.cc
  # internal URL presentation (docs/internal-urls.md)
  components/url_formatter/BUILD.gn
  components/omnibox/browser/omnibox_text_util.cc
  chrome/browser/ui/bookmarks/bookmark_utils.cc
  chrome/browser/autocomplete/BUILD.gn
  chrome/browser/profiles/profile_io_data.cc
  chrome/browser/ui/incognito_allowed_url.cc
  chrome/browser/extensions/extension_tab_util.cc
  chrome/browser/ui/webui/chrome_urls/chrome_urls_handler.cc
  components/webui/chrome_urls/resources/app.html.ts
  components/webui/chrome_urls/resources/app.ts
  # the names the desktop sees (LOAF-179); the Linux-only ones are
  # gen-linux.sh's (patches/30-linux)
  chrome/common/chrome_constants.cc
  components/crash/core/app/BUILD.gn
  # LOAF-495: GN's full version string is Loafer's on Windows
  chrome/version.gni
)
# Files ungoogled ALSO edits: diffed against the post-ungoogled baseline and
# applied after it. gen-layer.sh enforces this -- a 00 file touched by 05
# is a hard error, not a comment.
STRING_FILES=(
  chrome/app/chromium_strings.grd
  chrome/app/settings_chromium_strings.grdp
  components/components_chromium_strings.grd
  components/url_formatter/url_formatter.cc
  components/url_formatter/url_fixer.cc
  chrome/browser/history/history_utils.cc
  # LOAF-179: ungoogled patches chrome/BUILD.gn, and its domain substitution
  # covers the other two.
  chrome/BUILD.gn
  # LOAF-495: kChromeVersion's own header on Windows (Loafer's version); ungoogled
  # adds a dependency here.
  chrome/common/BUILD.gn
  base/files/file_util_posix.cc
  chrome/browser/process_singleton_posix.cc
  # chrome/browser/chrome_content_browser_client.cc is gen-shell's
  # (patches/20-ui) since its middle-click autoscroll pref (LOAF-103): one
  # generator per file, the last layer's, or this script can't run. The
  # scheme handler this script put there is installed by gen-shell.sh.
)

layer_target patches/00-branding          "${CODE_FILES[@]}"
layer_target patches/06-branding-strings  "${STRING_FILES[@]}"
# The translations of those strings (LOAF-6): rewriting the English changed
# each message's id, which is what a translation is found by, so they are
# carried over to the new ids -- gen-translations.py, after gen-identity.py.
mapfile -t XTB_FILES < <(git -C "$CHROMIUM_SRC" ls-files \
  'chrome/app/resources/chromium_strings_*.xtb' \
  'components/strings/components_chromium_strings_*.xtb')
layer_target patches/06-branding-strings  "${XTB_FILES[@]}"

echo ">> BRANDING"
cat > "$WORK/chrome/app/theme/chromium/BRANDING" <<EOF
COMPANY_FULLNAME=$COMPANY_NAME
COMPANY_SHORTNAME=$COMPANY_NAME
PRODUCT_FULLNAME=$PRODUCT_NAME
PRODUCT_SHORTNAME=$PRODUCT_NAME
PRODUCT_INSTALLER_FULLNAME=$PRODUCT_NAME Installer
PRODUCT_INSTALLER_SHORTNAME=$PRODUCT_NAME Installer
COPYRIGHT=Copyright @LASTCHANGE_YEAR@ $COMPANY_NAME. All rights reserved.
MAC_BUNDLE_ID=$BUNDLE_ID
MAC_CREATOR_CODE=Cr24
MAC_TEAM_ID=
EOF

echo ">> identity (omnibox, strings x3, process names)"
python3 ./scripts/lib/gen-identity.py \
  "$WORK" "$PRODUCT_NAME_LOWER" "$PRODUCT_NAME_LOWER" "$PRODUCT_NAME" "$BUNDLE_ID"

echo ">> translations of the branded strings (LOAF-6)"
python3 ./scripts/lib/gen-translations.py -- "$BASE" "$WORK" "$CHROMIUM_SRC" "$PRODUCT_NAME" \
  chrome/app/chromium_strings.grd components/components_chromium_strings.grd

echo ">> $PRODUCT_NAME_LOWER:// scheme"
python3 ./scripts/lib/gen-scheme.py \
  "$WORK/chrome/common/chrome_content_client.cc" - \
  "$PRODUCT_NAME_LOWER" "$PRODUCT_NAME"

echo ">> $PRODUCT_NAME_LOWER:// as the displayed scheme for internal pages"
python3 ./scripts/lib/gen-internal-urls.py \
  "$WORK" "$PWD/overrides" "$PRODUCT_NAME_LOWER"
layer_override components/url_formatter/product_scheme.h

echo ">> Skia vector icons (omnibox chip, suggestion icon, app-menu row)"
# Tracked files replaced wholesale, so they ship as overrides, not patches.
MARK="brand/kit/svg/loafer-mark-one-color-light.svg"
gen_icon() {   # gen_icon <tree-relative path> <canvas px>
  local rel="$1" px="$2"
  mkdir -p "overrides/$(dirname "$rel")"
  python3 ./scripts/lib/svg2icon.py "$MARK" "$px" > "$LAYER_TMP/icon"
  cmp -s "$LAYER_TMP/icon" "overrides/$rel" 2>/dev/null || cp "$LAYER_TMP/icon" "overrides/$rel"
  layer_override "$rel"
  printf '   %-52s %spx\n' "$rel" "$px"
}
gen_icon components/vector_icons/chromium/product.icon         24
gen_icon components/vector_icons/chromium/product_refresh.icon 24
gen_icon chrome/app/vector_icons/chrome_product.icon           16

echo ">> product logo: $PRODUCT_NAME_LOWER://version (LOAF-2)"
# The version page's logo, IDR_PRODUCT_LOGO(_WHITE), was still Chromium's
# wordmark: only the small favicons had been replaced. The kit's horizontal
# lockup -- the icon and the lowercase wordmark -- at the page's 171px width,
# above the brand guide's 140px minimum for it (the page shows it at its own
# size, right-aligned in a 180px box). _white is for a dark page: the same,
# its wordmark white. Rendered with rsvg-convert (librsvg).
LOCKUP="brand/kit/svg/loafer-lockup-horizontal.svg"
command -v rsvg-convert >/dev/null || { echo "error: rsvg-convert (librsvg) is needed for the product logo" >&2; exit 1; }
python3 - "$LOCKUP" > "$LAYER_TMP/lockup-white.svg" <<'PY'
import re, sys
svg = open(sys.argv[1]).read()
# The wordmark is the group placed right of the icon; only its fill changes.
head, sep, tail = svg.partition('<g transform="translate(450 85)')
assert sep, "lockup SVG changed shape: no wordmark group"
tail, n = re.subn(r'fill="#1C314E"', 'fill="#FFFFFF"', tail, count=1)
assert n == 1, "lockup SVG changed shape: wordmark fill not found"
sys.stdout.write(head + sep + tail)
PY
gen_logo() {   # gen_logo <scale dir> <width px> <svg> <name>
  local rel="components/resources/$1/chromium/$4.png"
  mkdir -p "overrides/$(dirname "$rel")"
  rsvg-convert --width "$2" --keep-aspect-ratio --background-color none \
    "$3" -o "$LAYER_TMP/logo.png"
  cmp -s "$LAYER_TMP/logo.png" "overrides/$rel" 2>/dev/null || cp "$LAYER_TMP/logo.png" "overrides/$rel"
  layer_override "$rel"
  printf '   %-52s %spx wide\n' "$rel" "$2"
}
gen_logo default_100_percent 171 "$LOCKUP"                    product_logo
gen_logo default_200_percent 342 "$LOCKUP"                    product_logo
gen_logo default_100_percent 171 "$LAYER_TMP/lockup-white.svg" product_logo_white
gen_logo default_200_percent 342 "$LAYER_TMP/lockup-white.svg" product_logo_white

layer_save
layer_sync
