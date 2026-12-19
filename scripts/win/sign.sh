#!/usr/bin/env bash
# Signs a Windows Release build with Loafer's code-signing certificate
# (LOAF-522): every program file the installer packs, setup.exe, then the
# installer itself, each with an RFC 3161 timestamp, so a signature outlives
# the certificate that made it.
#
#   scripts/win/sign.sh [Win-Release]           sign, pack the installer again, sign it, check
#   scripts/win/sign.sh --check [Win-Release]   the checks alone: no card, no PIN
#   scripts/win/sign.sh --vm [Win-Release]      the checks in the win11 VM (scripts/win/vm.sh):
#                                               the installer and an installed Loafer signed,
#                                               Loafer starting and closing
#   scripts/win/sign.sh --card                  exit 0 when the card answers, 1 when not:
#                                               for a caller waiting for it to be put in
#
# The certificate and its key are on Certum's card (Open Source Code
# Signing), reached through the card's PKCS#11 driver by OpenSSL's pkcs11
# provider; osslsigncode signs. The maintainer types the card's PIN once, at
# a hidden prompt. It stays in this script's memory until the last file is
# signed and goes to each osslsigncode through a pipe -- never on a command
# line, in a file or in a log. A wrong PIN stops the run at the first file,
# saying what the card reports; nothing tries it again. Run where no one
# is at a terminal (the Release chain, detached), SIGN_PIN_COMMAND names a
# command whose output is the PIN -- a password box on the desktop -- run
# once, when the PIN is needed, its output read through a pipe as well.
#
# Nothing here names the card or the certificate: the card is asked for its
# one valid code-signing certificate, and the key with the same ID. Certum's
# intermediate comes from the address in the certificate, and the chain is
# checked before anything is signed, so a renewed certificate or a new card
# needs no edit. The one machine setting is the card driver:
#
#   ${XDG_CONFIG_HOME:-$HOME/.config}/loafer-release/sign.conf
#     SIGN_PKCS11_MODULE=<the card's PKCS#11 driver, a .so>
#
# The provider falls back to the system's p11-kit modules when it isn't told
# the driver by environment as well as on osslsigncode's command line, and
# those don't know Certum's card (found in the first test signing).
#
# Files that already carry someone else's signature (Microsoft's
# d3dcompiler_47.dll) keep it: re-signing would put Loafer's name on the
# maker's file. Files already signed with this certificate are skipped, so a
# run that stopped part-way can be run again. The installer is packed again
# by scripts/win/repack-installer.py, the build's own three packing steps and
# nothing else, which also checks the new archive against the old one.
#
# Working files (the certificate, the chain, the log) are in
# <out>/loafer_sign/. Settings, all optional:
#   SIGN_TIMESTAMP_URL  the timestamp server (Certum's)
#   SIGN_DESCRIPTION    the signature's description (Loafer)
#   SIGN_URL            the signature's link (the project's page)
#   SIGN_PIN_COMMAND    a command that prints the PIN, in place of the prompt
set -euo pipefail
cd "$(dirname "$0")/../.."
source ./config.sh

MODE=sign
case "${1:-}" in
  --check) MODE=check; shift ;;
  --vm) MODE=vm; shift ;;
  --card) MODE=card; shift ;;
  -h|--help) sed -n '2,45p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
esac
OUT_NAME="${1:-Win-Release}"
OUT="$CHROMIUM_SRC/out/$OUT_NAME"
WORK="$OUT/loafer_sign"
INSTALLER=mini_installer.exe
TS_URL="${SIGN_TIMESTAMP_URL:-http://time.certum.pl}"
DESCRIPTION="${SIGN_DESCRIPTION:-Loafer}"
SIGN_URL="${SIGN_URL:-https://github.com/alecschoen/loafer}"
SEVEN="$CHROMIUM_SRC/third_party/lzma_sdk/bin/host_platform/7za"
CONF="${XDG_CONFIG_HOME:-$HOME/.config}/loafer-release/sign.conf"

die() { echo "sign: $*" >&2; exit 1; }
if [[ "$MODE" == card ]]; then
  [[ -f "$CONF" ]] && source "$CONF"
  [[ -f "${SIGN_PKCS11_MODULE:-}" ]] || die "no card driver: set SIGN_PKCS11_MODULE in $CONF"
  pkcs11-tool --module "$SIGN_PKCS11_MODULE" -O --type cert 2>/dev/null | grep -q 'uri: *pkcs11:'
  exit
fi
[[ -f "$OUT/$INSTALLER" ]] || die "no $INSTALLER in out/$OUT_NAME"
mkdir -p "$WORK"
LOG="$WORK/sign.log"

# ---------------------------------------------------------------------------
# The VM's checks are their own script's.
if [[ "$MODE" == vm ]]; then
  [[ -f "$WORK/leaf.pem" ]] || die "no certificate in out/$OUT_NAME/loafer_sign: sign it first"
  source scripts/win/vm.sh
  trap '[[ -n "${LOAFER_VM_KEEP:-}" ]] || vm_down' EXIT
  vm_up
  subject="$(openssl x509 -in "$WORK/leaf.pem" -noout -subject -nameopt RFC2253 | sed 's/^subject=//')"
  node scripts/win/check-signed.mjs "$OUT" "$subject"
  exit
fi

# ---------------------------------------------------------------------------
# The card: its driver, its one code-signing certificate, the key beside it.
MODULE=""; PROVIDER=""; URI=""
card_setup() {
  [[ -f "$CONF" ]] && source "$CONF"
  MODULE="${SIGN_PKCS11_MODULE:-}"
  [[ -n "$MODULE" ]] || die "no SIGN_PKCS11_MODULE in $CONF: set it to the card's PKCS#11 driver"
  [[ -f "$MODULE" ]] || die "the card's driver $MODULE isn't there"
  local dir; dir="$(openssl version -m | sed -n 's/^MODULESDIR: "\(.*\)"/\1/p')"
  PROVIDER="$dir/pkcs11.so"
  [[ -f "$PROVIDER" ]] || die "no pkcs11 provider for OpenSSL ($PROVIDER): install pkcs11-provider"
  local t; for t in osslsigncode pkcs11-tool curl; do
    command -v "$t" >/dev/null || die "$t isn't installed"
  done
}

# Every certificate on every token the driver offers; the one that signs
# code and is valid now is ours.
card_cert() {
  local listing uris=() u id der found=()
  listing="$(pkcs11-tool --module "$MODULE" -O --type cert 2>/dev/null)" \
    || die "the card doesn't answer: is it in the reader?"
  mapfile -t uris < <(sed -n 's/^ *uri: *\(pkcs11:.*type=cert\)$/\1/p' <<<"$listing")
  der="$WORK/card.der"
  for u in "${uris[@]}"; do
    id="$(sed -n 's/.*;id=\([^;]*\).*/\1/p' <<<"$u" | tr -d '%')"
    local token; token="$(sed -n 's/.*;token=\([^;]*\).*/\1/p' <<<"$u")"
    token="$(printf '%b' "${token//%/\\x}")"
    pkcs11-tool --module "$MODULE" --token-label "$token" --read-object --type cert \
      --id "$id" -o "$der" >/dev/null 2>&1 || continue
    openssl x509 -inform DER -in "$der" -noout -checkend 0 >/dev/null 2>&1 || continue
    openssl x509 -inform DER -in "$der" -noout -ext extendedKeyUsage 2>/dev/null \
      | grep -q 'Code Signing' || continue
    found+=("$u")
    openssl x509 -inform DER -in "$der" -out "$WORK/leaf.pem"
  done
  rm -f "$der"
  (( ${#found[@]} == 1 )) || die "${#found[@]} valid code-signing certificates on the card, not one"
  # The same object's address, less its label and type: the key is found by
  # its ID.
  URI="$(sed -e 's/;object=[^;]*//' -e 's/;type=cert$//' <<<"${found[0]}")"
}

# Certum's intermediate, from the address the certificate names, and the
# chain up to a root this machine trusts.
chain() {
  local ca
  ca="$(openssl x509 -in "$WORK/leaf.pem" -noout -ext authorityInfoAccess \
    | sed -n 's/.*CA Issuers - URI:\(http[^ ]*\).*/\1/p' | head -1)"
  [[ -n "$ca" ]] || die "the certificate names no issuer to fetch"
  curl -fsS --max-time 30 -o "$WORK/ica.cer" "$ca" || die "couldn't fetch the intermediate from $ca"
  openssl x509 -inform DER -in "$WORK/ica.cer" -out "$WORK/ica.pem" 2>/dev/null \
    || openssl x509 -in "$WORK/ica.cer" -out "$WORK/ica.pem" \
    || die "the intermediate from $ca isn't a certificate"
  openssl verify -purpose any -untrusted "$WORK/ica.pem" "$WORK/leaf.pem" >/dev/null \
    || die "the certificate's chain doesn't verify"
  if ! openssl x509 -in "$WORK/leaf.pem" -noout -checkend $((30 * 86400)) >/dev/null; then
    echo "sign: the certificate lapses within 30 days ($(openssl x509 -in "$WORK/leaf.pem" -noout -enddate | cut -d= -f2)): renew it"
  fi
}

SERIAL=""
leaf_serial() { SERIAL="$(openssl x509 -in "$WORK/leaf.pem" -noout -serial | cut -d= -f2 | tr a-f A-F)"; }

# ---------------------------------------------------------------------------
# What gets signed: each .exe and .dll the installer's archive holds, as the
# out dir has it, and setup.exe, which is packed beside the archive.
FILES=()
packed_files() {
  local p rel
  FILES=()
  while read -r p; do
    rel="$(sed -E 's#^Chrome-bin/([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+/)?##' <<<"$p")"
    [[ "$rel" == Installer/* ]] && continue
    [[ -f "$OUT/$rel" ]] || die "$p is packed, but out/$OUT_NAME has no $rel"
    FILES+=("$rel")
  done < <("$SEVEN" l -slt "$OUT/chrome.7z" | sed -n 's/^Path = //p' | tr '\\' / \
             | grep -iE '^Chrome-bin/.*\.(exe|dll)$')
  FILES+=(setup.exe)
  (( ${#FILES[@]} > 10 )) || die "only ${#FILES[@]} program files in the archive"
}

# ours / other:<signer> / none
signed_by() {
  local out
  out="$(osslsigncode verify -in "$OUT/$1" 2>&1 || true)"
  if grep -q '^No signature found' <<<"$out"; then echo none; return; fi
  local serial subject
  serial="$(awk '/^Signer.s certificate:/ {s = 1} s && /Serial :/ {print $3; exit}' <<<"$out" | tr a-f A-F)"
  subject="$(awk '/^Signer.s certificate:/ {s = 1} s && /Subject:/ {sub(/^[ \t]*Subject: /, ""); print; exit}' <<<"$out")"
  if [[ -n "$SERIAL" && "$serial" == "$SERIAL" ]]; then echo ours; else echo "other:${subject:-unknown}"; fi
}

# ---------------------------------------------------------------------------
# Signing one file. The PIN reaches osslsigncode on fd 3, a pipe from bash's
# own printf: no process's arguments or environment ever hold it.
PIN=""
token_flags() {
  pkcs11-tool --module "$MODULE" -L 2>/dev/null | sed -n 's/^ *token flags *: //p' | head -1
}
sign_one() {
  local rel="$1" f="$OUT/$1" tmp="$OUT/$1.signing" try
  for try in 1 2; do
    rm -f "$tmp"
    local ok=0
    PKCS11_PROVIDER_MODULE="$MODULE" osslsigncode sign \
      -provider "$PROVIDER" -pkcs11module "$MODULE" \
      -pkcs11cert "$URI;type=cert" -key "$URI;type=private" -readpass /dev/fd/3 \
      -ac "$WORK/ica.pem" -h sha256 -n "$DESCRIPTION" -i "$SIGN_URL" -ts "$TS_URL" \
      -in "$f" -out "$tmp" 3< <(printf '%s' "$PIN") >"$WORK/last.log" 2>&1 && ok=1
    { echo "== $rel (try $try)"; cat "$WORK/last.log"; } >>"$LOG"
    if (( ok )); then
      chmod --reference="$f" "$tmp"
      mv -f "$tmp" "$f"
      return 0
    fi
    rm -f "$tmp"
    # The PIN: stop at once, whatever else failed.
    local flags; flags="$(token_flags)"
    if grep -qi 'PIN' "$WORK/last.log" || grep -qiE 'count low|final try|locked' <<<"$flags"; then
      PIN=""
      echo "sign: the card turned the PIN down signing $rel. Nothing more was tried."
      echo "sign: the card says: ${flags:-nothing}"
      grep -qi 'final try' <<<"$flags" && echo "sign: ONE TRY LEFT before the card locks its PIN"
      grep -qi 'locked' <<<"$flags" && echo "sign: the PIN is locked: unblock it with the PUK in Certum's CardManager"
      exit 1
    fi
    # A timestamp server that didn't answer is tried once more; anything
    # else stops.
    if (( try == 1 )) && grep -q "Connecting to $TS_URL" "$WORK/last.log"; then
      echo "   the timestamp server didn't answer for $rel, once more"
      sleep 5
      continue
    fi
    die "couldn't sign $rel: see $LOG"
  done
  die "couldn't sign $rel: the timestamp server failed twice (see $LOG)"
}

# ---------------------------------------------------------------------------
# The checks, here: every packed file and the installer either ours --
# verified with its chain, its timestamp and the revocation lists -- or
# signed by its maker; and the archive holding the signed files.
check() {
  local f what out problems=0 ours=() kept=0
  for f in "${FILES[@]}" "$INSTALLER"; do
    what="$(signed_by "$f")"
    case "$what" in
      ours)
        out="$(osslsigncode verify -in "$OUT/$f" 2>&1)" \
          || { echo "  FAIL $f: osslsigncode verify failed"; problems=$((problems + 1)); continue; }
        if ! grep -q '^Signature verification: ok' <<<"$out"; then
          echo "  FAIL $f: the signature doesn't verify"; problems=$((problems + 1))
        elif ! grep -q 'Timestamp time:' <<<"$out"; then
          echo "  FAIL $f: no timestamp"; problems=$((problems + 1))
        fi
        [[ "$f" != "$INSTALLER" ]] && ours+=("$f") ;;
      other:*) kept=$((kept + 1)); echo "  kept $f, signed by ${what#other:}" ;;
      none) echo "  FAIL $f isn't signed"; problems=$((problems + 1)) ;;
    esac
  done
  python3 scripts/win/repack-installer.py --check "$OUT" "${ours[@]}" | sed 's/^/  /' \
    || problems=$((problems + 1))
  if (( problems )); then
    echo "sign: $problems problems in out/$OUT_NAME"; return 1
  fi
  echo "sign: ok: the installer and ${#ours[@]} files signed, timestamped and verified;" \
       "$kept kept as their makers signed them"
}

# ---------------------------------------------------------------------------
if [[ "$MODE" == check ]]; then
  [[ -f "$WORK/leaf.pem" ]] || { card_setup; card_cert; }
  leaf_serial
  packed_files
  check
  exit
fi

card_setup
card_cert
chain
leaf_serial
echo ">> signing out/$OUT_NAME ($(cat "$OUT/loafer_version.txt" 2>/dev/null || echo '?'))"
echo "   as: $(openssl x509 -in "$WORK/leaf.pem" -noout -subject -nameopt RFC2253 | sed 's/^subject=//')"
echo "   until: $(openssl x509 -in "$WORK/leaf.pem" -noout -enddate | cut -d= -f2)"
packed_files

todo=(); ours=()
for f in "${FILES[@]}"; do
  what="$(signed_by "$f")"
  case "$what" in
    none) todo+=("$f") ;;
    ours) ours+=("$f") ;;
    other:*) echo "   kept $f, signed by ${what#other:}" ;;
  esac
done
installer_done=0; [[ "$(signed_by "$INSTALLER")" == ours ]] && installer_done=1
echo "   ${#todo[@]} to sign, ${#ours[@]} signed already"

if (( ${#todo[@]} )) || (( ! installer_done )); then
  trap 'PIN=""' EXIT
  if [[ -n "${SIGN_PIN_COMMAND:-}" ]]; then
    echo "   the PIN: asked by SIGN_PIN_COMMAND"
    PIN="$(bash -c "$SIGN_PIN_COMMAND")" || PIN=""
    [[ -n "$PIN" ]] || die "no PIN given: the box was cancelled or timed out"
  else
    { : </dev/tty; } 2>/dev/null || die "the PIN is typed at a terminal: run this in one"
    read -rsp "The card's PIN (Certum, the common profile): " PIN </dev/tty; echo
    [[ -n "$PIN" ]] || die "no PIN given"
  fi
  : >"$LOG"
  for f in "${todo[@]}"; do
    printf '   %s\n' "$f"
    sign_one "$f"
    ours+=("$f")
  done
  echo ">> packing the installer again"
  python3 scripts/win/repack-installer.py "$OUT" "${ours[@]}" 2>&1 | sed 's/^/   /' \
    || die "packing the installer again failed"
  echo "   $INSTALLER"
  sign_one "$INSTALLER"
  PIN=""
  rm -f "$WORK/last.log"
fi

echo ">> checking"
check
