#!/usr/bin/env bash
# Bump to a new Chromium release and report which patches broke.
#   ./scripts/upgrade.sh 153.0.1234.56            # ungoogled tag <version>-1
#   ./scripts/upgrade.sh 153.0.1234.56 153.0.1234.56-2
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh

NEW="${1:-}"
[[ -n "$NEW" ]] || { echo "usage: $0 <chromium-version> [ungoogled-tag]" >&2; exit 1; }
# Their tags track Chromium stable as <version>-<revision>; -1 is the first
# cut of a given version and the common case.
NEW_UG="${2:-$NEW-1}"

# The ungoogled series is authored against one Chromium version: applying the
# old set to a new tree fails in bulk, ~100 patches deep, with a cause that
# looks nothing like "the pin was not bumped". Check the tag exists before
# touching anything, so the upgrade stops here rather than halfway through.
echo ">> checking ungoogled-chromium tag $NEW_UG"
if ! git ls-remote --exit-code --tags "$UNGOOGLED_REPO" "refs/tags/$NEW_UG" >/dev/null 2>&1; then
  echo "error: ungoogled-chromium has no tag $NEW_UG" >&2
  echo "  Their release usually trails Chromium stable by a few days." >&2
  echo "  Available tags near this version:" >&2
  git ls-remote --tags --refs "$UNGOOGLED_REPO" 2>/dev/null |
    awk -F/ '{print "    " $NF}' | sort -V | tail -8 >&2
  echo "  Pass an explicit tag as the second argument once one exists." >&2
  exit 1
fi

echo ">> $CHROMIUM_VERSION -> $NEW  (ungoogled $UNGOOGLED_TAG -> $NEW_UG)"
sed -i.bak "s/^CHROMIUM_VERSION=.*/CHROMIUM_VERSION=\"$NEW\"/" config.sh
sed -i.bak "s/^CHROMIUM_MILESTONE=.*/CHROMIUM_MILESTONE=\"${NEW%%.*}\"/" config.sh
sed -i.bak "s/^UNGOOGLED_TAG=.*/UNGOOGLED_TAG=\"$NEW_UG\"/" config.sh
rm -f config.sh.bak

# Re-vendor before syncing: patch-apply.sh runs at the end of sync.sh and
# would otherwise apply the previous version's series.
echo ">> re-vendoring the ungoogled patch set"
./scripts/vendor-ungoogled.sh

# Windows' few (LOAF-466). Their repo tags each version later than the main
# one; a version it hasn't tagged yet keeps the previous pin, whose patches
# usually still apply (the patch check says if not). Never stops the upgrade.
NEW_UGW=$(git ls-remote --tags --refs "$UNGOOGLED_WIN_REPO" "refs/tags/$NEW-*" 2>/dev/null |
  awk -F/ '{print $NF}' | sort -V | tail -1)
if [[ -n "$NEW_UGW" ]]; then
  echo ">> ungoogled-chromium-windows $UNGOOGLED_WIN_TAG -> $NEW_UGW"
  sed -i.bak "s/^UNGOOGLED_WIN_TAG=.*/UNGOOGLED_WIN_TAG=\"$NEW_UGW\"/" config.sh
  rm -f config.sh.bak
  UNGOOGLED_WIN_TAG="$NEW_UGW"
else
  echo ">> ungoogled-chromium-windows has no $NEW tag yet; keeping $UNGOOGLED_WIN_TAG"
fi
./scripts/vendor-ungoogled-win.sh

# The certificate log list and the key pins (LOAF-672): the newest again, as the
# copies here may be older than the new version's own. Not to be had, its own.
echo ">> the newest certificate log list and key pins"
./scripts/refresh-lists.sh || {
  echo "   not taken; using the new version's own"
  rm -f overrides/components/certificate_transparency/data/log_list.json \
        overrides/net/http/transport_security_state_static.pins \
        overrides/net/http/transport_security_state_static_pins.json
}

echo ">> re-syncing (patch failures below are the upgrade cost)"
./scripts/sync.sh --discard || {
  echo
  echo "Upgrade needs manual work. For each failed patch:"
  echo "  1. cd $CHROMIUM_SRC && git apply --3way <repo>/patches/<...>.patch"
  echo "  2. resolve the conflict markers in the source file"
  echo "  3. ./scripts/patch-save.sh <category>   # regenerates the patch"
  echo
  echo "Generated layers (00, 06, 10, 30-linux and the 20-ui registrations) are"
  echo "rebuilt from their generators, not fixed by hand:"
  echo "  ./scripts/gen-branding.sh && ./scripts/gen-privacy.sh && ./scripts/gen-shell.sh && ./scripts/gen-linux.sh && ./scripts/gen-win.sh"
  exit 1
}
echo ">> upgrade clean. Rebuild with scripts/build.sh"
