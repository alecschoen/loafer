# macOS

**Status: planned, not built.** There is no Mac to build and test on yet, so
the macOS build (milestone 5) waits until there is one. What's below is the
plan for it.

## You need a Mac

Chromium cannot be practically cross-compiled to macOS from Linux — the
build needs a real Xcode SDK. Same repo, same patches, different machine.

Requirements: Apple Silicon Mac, Xcode + Command Line Tools, ~100 GB free.
An M-series Mac will out-build a Ryzen 7 3700X comfortably; it may end up
being the primary development machine.

## Setup

```bash
export CHROMIUM_ROOT=/path/for/chromium
mkdir -p "$CHROMIUM_ROOT" && cd "$CHROMIUM_ROOT" && fetch --nohooks --no-history chromium
cd <this repository> && ./scripts/sync.sh && ./scripts/build.sh
```

`build.sh` detects Darwin and uses `build/args/mac.gni` automatically.
Output is an app bundle, and `run.sh` knows where to find it.

## Universal binaries

`mac.gni` pins `target_cpu = "arm64"`. For a universal build, build twice
into separate out dirs and `lipo` the binaries together. Not worth doing
until you're distributing.

## Signing and notarization

Unsigned builds run fine on your own machine. For anyone else's machine,
Gatekeeper blocks them — you need an **Apple Developer account ($99/yr)**,
a Developer ID certificate, `codesign` over the bundle, then `notarytool`
submission and stapling. This is a hard requirement for distribution.

## CI

GitHub's hosted macOS runners have ~14 GB of disk and cannot build
Chromium. You need a self-hosted Mac (a mac mini is the usual answer) or a
paid build service. It comes after the first Mac build.
