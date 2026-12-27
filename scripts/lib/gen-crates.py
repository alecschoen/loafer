#!/usr/bin/env python3
"""Loafer's settings for the Rust crates it adds to Chromium (LOAF-381).

  gen-crates.py <chromium src>

Run by scripts/gen-crates.sh after `run_gnrt.py add`, before `vendor` and
`gen`. Edits, in place and idempotently, the two files that describe
Chromium's crates:

  third_party/rust/chromium_crates_io/Cargo.toml
    adblock, pinned, without its "single-thread" feature: the engine is then
    `Send`, built on a worker and handed to the UI thread (adblock_service.cc).
  third_party/rust/chromium_crates_io/gnrt_config.toml
    - regex: Chromium keeps it to tests ('test'); adblock-rust needs it in
      the browser (Alec, 2026-10-27: "allow regex");
    - aho-corasick: unsafe allowed, regex's fast literal search as adblock
      builds it;
    - thiserror: per version. adblock needs v1, whose build script writes no
      private.rs; v2 keeps Chromium's setting.

Every edit is anchored on Chromium's own text; a missing anchor is an error,
never a silent skip. The licence patches and the flatbuffers build.rs patch
are files in overrides/third_party/rust/chromium_crates_io/patches/.
"""
import re
import sys

ADBLOCK = ('# Loafer (LOAF-381): without "single-thread", so the engine can be built\n'
           '# on a worker and handed to the UI thread.\n'
           'adblock = { version = "=0.13.3", default-features = false, '
           'features = ["embedded-domain-resolver", "full-regex-handling"] }\n')


CRLITE = ('# Loafer (LOAF-614): Mozilla\'s reader for CRLite. Without "sha2": BoringSSL\n'
          '# hashes. "bincode" reads the format Mozilla publishes today, v3.\n'
          'clubcard-crlite = { version = "=0.6.2", default-features = false, features = ["bincode"] }\n')


def read(path):
    return open(path, encoding="utf-8").read()


def write(path, text):
    open(path, "w", encoding="utf-8").write(text)


def edit(text, old, new, what):
    if new in text:
        return text, f"{what}: already"
    if text.count(old) != 1:
        sys.exit(f"gen-crates: anchor for '{what}' found {text.count(old)} times, want 1")
    return text.replace(old, new), f"{what}: done"


def main():
    root = sys.argv[1]
    io = f"{root}/third_party/rust/chromium_crates_io"

    cargo = f"{io}/Cargo.toml"
    text = read(cargo)
    if ADBLOCK not in text:
        line = re.search(r'^adblock = .*\n', text, re.M)
        if not line:
            sys.exit("gen-crates: Cargo.toml has no adblock line (run_gnrt.py add first)")
        text = text.replace(line.group(0), ADBLOCK)
        print("   Cargo.toml adblock: done")
    else:
        print("   Cargo.toml adblock: already")
    if CRLITE not in text:
        line = re.search(r'^clubcard-crlite = .*\n', text, re.M)
        if not line:
            sys.exit("gen-crates: Cargo.toml has no clubcard-crlite line (run_gnrt.py add first)")
        text = text.replace(line.group(0), CRLITE)
        print("   Cargo.toml clubcard-crlite: done")
    write(cargo, text)

    config = f"{io}/gnrt_config.toml"
    text = read(config)
    for old, new, what in (
        ("[crate.regex]\ngroup = 'test'\n",
         "[crate.regex]\n# Loafer (LOAF-381): adblock-rust needs it in the browser process.\n"
         "group = 'safe'\n",
         "regex in the browser"),
        ("[crate.aho-corasick]\ngroup = 'safe'\nallow_first_party_usage = false\n"
         "extra_kv = { allow_unsafe = false }\n",
         "[crate.aho-corasick]\ngroup = 'safe'\nallow_first_party_usage = false\n"
         "# Loafer (LOAF-381): regex's fast literal search, as adblock-rust builds it.\n"
         "extra_kv = { allow_unsafe = true }\n",
         "aho-corasick unsafe"),
        ("[crate.thiserror]\nbuild_script_outputs = [ \"private.rs\" ]\n"
         "extra_kv = { allow_unsafe = false }\n",
         "# Loafer (LOAF-381): v1 for adblock-rust, whose build script writes no\n"
         "# private.rs; v2 as before.\n"
         "[crate.\"thiserror@v1\"]\nextra_kv = { allow_unsafe = false }\n\n"
         "[crate.\"thiserror@v2\"]\nbuild_script_outputs = [ \"private.rs\" ]\n"
         "extra_kv = { allow_unsafe = false }\n",
         "thiserror per version"),
        ("[crate.bincode]\ngroup = 'test'\nallow_first_party_usage = false\n"
         "extra_kv = { allow_unsafe = true }\n",
         "# Loafer (LOAF-614): v1 for Mozilla's CRLite reader; v2 as before.\n"
         "[crate.\"bincode@v1\"]\ngroup = 'safe'\nallow_first_party_usage = false\n"
         "extra_kv = { allow_unsafe = true }\n\n"
         "[crate.\"bincode@v2\"]\ngroup = 'test'\nallow_first_party_usage = false\n"
         "extra_kv = { allow_unsafe = true }\n",
         "bincode per version"),
    ):
        text, said = edit(text, old, new, what)
        print("   " + said)
    write(config, text)


if __name__ == "__main__":
    main()
