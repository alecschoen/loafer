#!/usr/bin/env bash
# The Rust crates Loafer adds to Chromium (LOAF-381: adblock-rust and its
# dependencies), brought in with Chromium's own tool, gnrt, as the maintainer chose
# (option A, 2026-10-27): nothing of them is kept in Loafer's repository but
# the settings (scripts/lib/gen-crates.py) and three patches to the crates
# (overrides/third_party/rust/chromium_crates_io/patches/: two upstream
# licences the packages lack, and flatbuffers' build script).
#
#   1. run_gnrt.py add adblock@0.13.3, if Cargo.toml hasn't got it: Cargo.toml,
#      Cargo.lock and gnrt_config.toml entries for it and what it needs;
#   2. gen-crates.py: Loafer's settings on those two files;
#   3. run_gnrt.py vendor: the sources into chromium_crates_io/vendor, with
#      the patches applied;
#   4. run_gnrt.py gen: the BUILD.gn files.
#
# Needs crates.io the first time; gnrt's own cargo home (out/gnrt) keeps
# what it fetched, so a rerun on the same versions needs no network. Run by
# patch-apply.sh after the patches and overrides; safe to run again.
#
# Chromium's bundled cargo wants Debian's libcurl-gnutls, which Arch hasn't
# got: gnrt runs with Arch's cargo (--rust-sysroot /usr), RUSTC_BOOTSTRAP=1
# letting it take gnrt's -Z flags. Only gnrt runs on it; the build uses
# Chromium's own rustc as ever.
set -euo pipefail
cd "$(dirname "$0")/.."
REPO="$PWD"
source ./config.sh
if pgrep -x siso >/dev/null 2>&1 || pgrep -x autoninja >/dev/null 2>&1; then
  echo "error: a build is running; gen-crates rewrites crate files it may be reading" >&2
  exit 2
fi
command -v cargo >/dev/null || { echo "error: gen-crates needs Arch's cargo (pacman -S rust)" >&2; exit 2; }
export PATH="$HOME/depot_tools:$PATH" RUSTC_BOOTSTRAP=1
# gnrt fetches crates with reqwest over openssl-sys 0.9.108, which refuses
# OpenSSL 4 (Arch moved to 4.1 in November 2026; the 157.0.8103.78 upgrade
# stopped on it). Build it against Arch's openssl-3 compat package instead.
if [[ -d /usr/include/openssl-3 && -d /usr/lib/openssl-3 ]]; then
  export OPENSSL_INCLUDE_DIR=/usr/include/openssl-3 OPENSSL_LIB_DIR=/usr/lib/openssl-3
fi
cd "$CHROMIUM_SRC"
GNRT=(vpython3 ./tools/crates/run_gnrt.py --rust-sysroot /usr)

# gnrt <args>...: one step, its output shown only on failure, but its
# telling lines always.
gnrt() {
  local out
  if ! out=$("${GNRT[@]}" "$@" 2>&1); then
    echo "$out" >&2
    echo "error: run_gnrt.py $* failed" >&2
    exit 1
  fi
  grep -E "Adding|Downloading|Applying|Deleting|Generating .BUILD" <<<"$out" || true
}

# Chromium patches some vendored crates' Cargo.toml, and the graph it locks
# holds only with those patches: 158 relaxed harfrust 0.14.0's
# icu_properties "=2.2.0" to "2.2.0" and locked 2.4.0. add and vendor's
# first step resolve against crates.io's unpatched manifests, which can't
# meet the lock ("failed to select a version for icu_properties"). For those
# two steps each such crate is a [patch.crates-io] to its vendored, patched
# copy; after them the patch goes and the crate's lock entry gets its
# registry source back, as Chromium has it. gen resolves offline against
# vendor/ and needs neither.
CRATES_IO=third_party/rust/chromium_crates_io
patched_manifests() {
  local d
  for d in "$CRATES_IO"/patches/*/; do
    grep -qs '^+++ .*/Cargo\.toml$' "$d"* || continue
    d=$(basename "$d")
    [[ -f $CRATES_IO/vendor/$d/Cargo.toml ]] && echo "$d"
  done
}
OVERRIDE_BEGIN="# Loafer gen-crates: patched manifests, for add and vendor only"
override_patched() {
  local dirs; dirs=$(patched_manifests)
  [[ -n $dirs ]] || return 0
  python3 - "$CRATES_IO" $dirs <<EOF
import re, sys, tomllib
root, dirs = sys.argv[1], sys.argv[2:]
# Since 159 Chromium's own Cargo.toml has the [patch.crates-io] section for
# its patched manifests; a second one is a TOML error ("duplicate key").
upstream = tomllib.load(open(f"{root}/Cargo.toml", "rb")).get("patch", {}).get("crates-io", {})
lines = ["", "$OVERRIDE_BEGIN", "[patch.crates-io]"]
for d in dirs:
    name = tomllib.load(open(f"{root}/vendor/{d}/Cargo.toml", "rb"))["package"]["name"]
    if name in upstream:
        print(f"   {name}: patched by Chromium's own Cargo.toml")
        continue
    if upstream:
        sys.exit(f"error: {name} needs its vendored manifest, and Chromium's Cargo.toml "
                 "already has a [patch.crates-io] section to add it to")
    lines.append(f'{name} = {{ path = "vendor/{d}" }}')
    print(f"   {name}: its vendored manifest, for now")
if len(lines) == 3:
    sys.exit(0)
open(f"{root}/Cargo.toml", "a").write("\n".join(lines) + "\n")
EOF
}
restore_patched() {
  python3 - "$CRATES_IO" <<EOF
import re, sys
root = sys.argv[1]
toml = open(f"{root}/Cargo.toml").read()
i = toml.find("\n$OVERRIDE_BEGIN\n")
if i < 0:
    sys.exit(0)
names = re.findall(r'^([\w-]+) = \{ path = "vendor/', toml[i:], re.M)
open(f"{root}/Cargo.toml", "w").write(toml[:i].rstrip("\n") + "\n")
lock = open(f"{root}/Cargo.lock").read()
for n in names:
    lock, k = re.subn(r'(\[\[package\]\]\nname = "%s"\nversion = "[^"]+"\n)(?!source = )' % re.escape(n),
                      r'\1source = "registry+https://github.com/rust-lang/crates.io-index"\n', lock)
    if k != 1:
        sys.exit(f"error: {n}'s lock entry not restored ({k} found)")
open(f"{root}/Cargo.lock", "w").write(lock)
EOF
}
restore_patched  # one left by a run that stopped half-way
trap restore_patched EXIT

echo "=== gen-crates ==="
override_patched
if ! grep -q '^adblock = ' "$CRATES_IO"/Cargo.toml; then
  echo ">> run_gnrt.py add adblock@0.13.3"
  gnrt add adblock@0.13.3
fi
if ! grep -q '^clubcard-crlite = ' "$CRATES_IO"/Cargo.toml; then
  echo ">> run_gnrt.py add clubcard-crlite@0.6.2"
  gnrt add clubcard-crlite@0.6.2
fi
python3 "$REPO/scripts/lib/gen-crates.py" "$CHROMIUM_SRC"
echo ">> run_gnrt.py vendor"
gnrt vendor
restore_patched
trap - EXIT
echo ">> run_gnrt.py gen"
gnrt gen
[[ -f third_party/rust/adblock/v0_13/BUILD.gn ]] || { echo "error: no BUILD.gn for adblock after gen" >&2; exit 1; }
echo ">> done"
