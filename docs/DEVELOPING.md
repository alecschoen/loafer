# Developing Loafer

How the repository works, how to build and change Loafer, and the machinery
around it. For what Loafer *is*, see the [README](../README.md); for its
parts and where their code is, [architecture.md](architecture.md); for how a
change is made and the rules it keeps, [CONTRIBUTING.md](../CONTRIBUTING.md);
for the checks, [testing.md](testing.md); for how Loafer looks,
[design.md](design.md); for the reasoning behind the decisions, the other
files in `docs/` (see "Further reading" at the end).

## How this repo works

It contains **no Chromium source**. It holds patches, new files, build
arguments and scripts; Chromium itself is fetched fresh by `depot_tools` and
treated as a disposable build input.

That constraint is the whole design. Chromium ships every ~4 weeks with
security fixes landing weekly, and a fork that lags is *less* safe than stock
Chrome. Every line of C++ we touch is a merge conflict we pay for forever, so
the discipline is: **minimise patch surface**. Prefer, in order:

1. A GN arg (`build/args/`) — free, survives upgrades
2. A default pref override — nearly free
3. A new file or asset in `overrides/` — cheap, never conflicts
4. A patch in `patches/` — expensive, conflicts on upgrade

Most of our edits to Chromium's own files aren't hand-written patches: they
are **generated** by scripts in `scripts/lib/` from small anchored edits, so
when upstream moves code, the generator fails loudly by name and one anchor
is updated instead of a patch rebased. A Chromium file has exactly one
generator: the one of the last layer that edits it.

## Layout

```
config.sh              Chromium pin + product identity + paths. Start here.
build/args/*.gni       GN args, concatenated into out/<dir>/args.gn
patches/               one patch per Chromium file, applied in layers:
  00-branding/           name, icons, bundle id
  05-ungoogled/          vendored ungoogled-chromium (its whole series, in order)
  05-ungoogled-win/      the 8 of ungoogled-chromium-windows' patches Loafer takes
  06-branding-strings/   rebranded strings and their translations (generated)
  10-privacy/            our privacy changes (mostly generated)
  20-ui/                 the Loafer shell's hooks into Chromium (generated)
  30-linux/              edits to files only Linux compiles (generated)
  31-win/                edits to files only Windows compiles (generated)
overrides/             our own files, copied verbatim into the tree
scripts/               sync · build · run · upgrade · generators · verify-*
  lib/                   the generators behind the generated layers
  win/                   the Windows test VM's tooling
  watch/                 Chromium bugs re-tested on each upgrade
packaging/             the desktop entry and the Arch package
server/sync/           the sync meeting point, a small server you can run yourself
server/cancelled-certificates/  the job that copies Mozilla's lists to GitHub
brand/                 mark development, the asset renderer, and its proofs
docs/                  how to build and test, and the reasoning behind the decisions
```

The base is pinned in `config.sh` (`CHROMIUM_VERSION`, with ungoogled-chromium's
matching tag). Several hundred patches apply clean: about 110 from ungoogled-chromium, the rest ours —
most generated, including some 320 translation patches that are regenerated
rather than stored.

Paths come from `config.sh`: `CHROMIUM_ROOT` is where `fetch chromium` put
the checkout (its default is under your home folder; set it in the
environment to use another), and `CHROMIUM_SRC` is `$CHROMIUM_ROOT/src`, the
tree the patches apply to. Out dirs are `$CHROMIUM_SRC/out/<dir>`.

## Building (Arch)

```bash
sudo pacman -S --needed base-devel git python nodejs npm ccache gperf jdk-openjdk pkgconf nss alsa-lib gtk3 libxss libcups libgcrypt
```

```bash
export CHROMIUM_ROOT=/path/for/chromium   # keep it set when running the scripts
mkdir -p "$CHROMIUM_ROOT" && cd "$CHROMIUM_ROOT" && fetch --nohooks --no-history chromium
```

From this repository:

```bash
./scripts/sync.sh && ./scripts/build.sh && LOAFER_OUT=Dev ./scripts/run.sh
```

A build from scratch takes about 3–4 hours on a Ryzen 7 3700X, Dev or Release
alike (measured on Chromium 154: Release 3h18m). `./scripts/build.sh
--release` builds the LTO+PGO browser in `out/Release`, noticeably faster to
use. What differs is rebuilding: a small change is minutes in the Dev
(component) build -- resource-only changes are ~20s; touching
`chrome_command_ids.h` or similar is ~10 minutes -- and about 15 minutes
incremental in Release.

The build itself, as the everyday loop runs it:
`OUT_DIR=Dev ./scripts/build-driver.sh --dev` (or `--release` with
`OUT_DIR=Release`).

To put Loafer in your app menu: `./scripts/install-desktop.sh --out <dir>`.

## How the tree is made

- `./scripts/gen-*.sh` regenerate the generated layers;
  `./scripts/sync-overrides.sh` copies our own files in. **Never hand-edit
  the Chromium tree**: everything is regenerated from `config.sh` plus the
  generators in `scripts/lib/`.
- The `patches/20-ui/*` patches for files Chromium already has are
  **generated by `scripts/lib/gen-shell.py`** from anchored string edits.
  Edit the generator, not the patch. `vertical_tab_strip_region_view.cc` is
  the exception — hand-written, saved with `./scripts/patch-save.sh`.
- **Platform layers** (LOAF-464): edits to files only one platform compiles
  live in their own layer, generated by that platform's script:
  `patches/30-linux` from `gen-linux.sh` and `scripts/lib/linux/` (the
  frame's `*_linux.cc`, Wayland's ozone host, Linux's font fallback, the
  Linux desktop's names), `patches/31-win` from `gen-win.sh` and
  `scripts/lib/win/` (the names and install mode Windows sees, the frame's
  `*_win.cc` and caption strip, Windows' font fallback and menu font); later
  `32-mac`. Every patch still applies on every tree, so the shared tree
  builds every platform. A Linux-only file's edit goes in the Linux
  generator, never in gen-shell.py or gen-identity.py.
- **One generator per file.** A Chromium file has one generator: the one of
  the last layer that edits it. A second one in an earlier layer makes that
  layer's generator refuse to run: `gen-branding.sh` couldn't run for days
  once gen-shell started editing `chrome_content_browser_client.cc`. Move
  the edit to the file's owner. A file ungoogled-chromium also edits must
  live in a layer after 05 (`scripts/lib/gen-layer.sh` enforces it).
- **Translations** (`.xtb`) of rebranded strings are carried to their new
  message ids by `scripts/lib/gen-translations.py` (LOAF-6). Their patches
  (`patches/*/*.xtb.patch`, ~20 MB) are **not in git**: `gen-branding.sh`
  and `gen-privacy.sh` recreate them whenever they run, and `patch-apply.sh`
  runs both on a fresh tree.
- **Rust crates** (LOAF-381): adblock-rust, clubcard-crlite (Mozilla's reader
  for its list of cancelled certificates, LOAF-614) and what they need come in
  through Chromium's own crate tool, not git. `scripts/gen-crates.sh`, run
  at the end of `patch-apply.sh`, runs `tools/crates/run_gnrt.py
  --rust-sysroot /usr` add, vendor and gen with Loafer's settings
  (`scripts/lib/gen-crates.py`: the pinned crate line, regex allowed in the
  browser, aho-corasick's unsafe, thiserror per version) and the crates'
  patches in `overrides/third_party/rust/chromium_crates_io/patches/`. It
  needs Arch's `cargo` (Chromium's wants Debian's libcurl-gnutls), and
  crates.io the first time; out/gnrt keeps what it fetched. Rerun it after
  changing those patches; it's a no-op otherwise.
- **uBlock Origin's scriptlet library** (LOAF-384) is
  `overrides/chrome/browser/ui/loafer/adblock/third_party/ublock/resources.json`,
  regenerated only with a Loafer release, never downloaded by the browser:
  from a pinned uBO release's source (README.chromium names it),
  `node scripts/gen-ubo-scriptlets.mjs <uBO dir> scriptlets.json` -- it
  imports uBO's own modules, so it runs uBO's code, and is run by hand by a
  person on that checked source, never by an automated tool -- then
  `scripts/gen-ubo-resources.py <uBO dir> scriptlets.json resources.json`,
  which only reads files. Check that every `+js(...)` name in the uBO lists
  is in it, as the README's generation did.

## Everyday loop

| Task | Command |
|---|---|
| Change one of our own files | edit `overrides/**`, then `./scripts/sync-overrides.sh` |
| Change a generated edit | edit its generator in `scripts/lib/`, then `./scripts/gen-shell.sh` (or `gen-branding.sh`, `gen-privacy.sh`, `gen-linux.sh` for `scripts/lib/linux/`, `gen-win.sh` for `scripts/lib/win/`, `gen-ui-defaults.sh`) |
| Change a hand-written patch | edit in `$CHROMIUM_SRC`, then `./scripts/patch-save.sh <layer> <path>` |
| Compile-check C++ without a build | `./scripts/syntax-check.sh <tree-relative .cc>` |
| Build (Dev) | `OUT_DIR=Dev ./scripts/build-driver.sh --dev` |
| Build for another platform | `./scripts/build-driver.sh --target mac --dev` (or `LOAFER_TARGET=mac`): `build/args/<target>.gni`, in its own `out/Mac-Dev`; Linux is the default (LOAF-465) |
| Build for Windows | `--target win`, cross-compiled into `out/Win-Dev` with Microsoft's compiler and SDK from a package made once on Windows (the folder `DEPOT_TOOLS_WIN_TOOLCHAIN_BASE_URL` names, `WIN_TOOLCHAIN_HASH` in `config.sh`), unpacked by the tree's own hook on sync (LOAF-466) |
| Run | `LOAFER_OUT=Dev ./scripts/run.sh` |
| The checks (some 4,200, about an hour) | `LOAFER_OUT=Dev ./scripts/verify-sidebar.sh`, `LOAFER_OUT=Dev ./scripts/verify-internal-urls.sh` -- see [testing.md](testing.md) |
| Windows' checks | `./scripts/verify-win.sh [Win-Dev\|Win-Release] [verify-x.mjs ...]` -- see testing.md, "Windows checks" |
| Return the tree to pristine | `./scripts/reset-tree.sh` |
| Check GN args still valid | `./scripts/verify-args.sh` |
| Re-cut icons from the brand kit | `./brand/scripts/render-icons.sh` |
| Retake the tour's and the themes' pictures | `./scripts/screenshots.sh` |
| Redraw the guides' drawings | `./scripts/lib/demo/draw-design.py` |

Patches apply to a **pristine** tree, as an all-or-nothing set. `reset-tree.sh`
handles the parts `git checkout` does not: staged changes, submodule working
trees, and files previous patch runs created. The rules learned the hard way
are in CONTRIBUTING.md, "Traps already paid for", and in
[testing.md](testing.md).

### Before building

- **C++**: `./scripts/syntax-check.sh <tree-relative .cc files>` compiles
  `-fsyntax-only` with the Dev build's real command line. It cannot see Mojo
  headers for *new* mojom methods until one build has run. Count the files
  it actually checked against the count asked for (CONTRIBUTING.md, on zsh).
- **TS/CSS**: run the build's own stylelint/eslint/tsc configs from
  `out/Dev/gen/<target>/`. Stylelint catches duplicate
  selectors and quote style; the WebUI ESLint forbids inline arrow handlers
  in Lit templates and enforces `on<Context>Click_` names.
- **Sync into the tree** (only changed files are written, so builds stay
  small): `./scripts/gen-branding.sh && ./scripts/gen-privacy.sh &&
  ./scripts/gen-shell.sh && ./scripts/gen-linux.sh && ./scripts/gen-win.sh
  && ./scripts/sync-overrides.sh`. Never while a build is running (they
  refuse).

**The pictures** in the [tour](tour.md) and in [themes.md](themes.md) come
from `scripts/screenshots.sh`: the installed build on a nested KWin, on a demo
profile whose websites are made up and served from `scripts/lib/demo/`, each
one Spectacle's picture of a window, set on its space's colour and written to
`docs/screenshots/tour/`. Name some to take only those. Rerun it after a UI
change. The two drawings in [design.md](design.md) and
the one in [sync-server.md](sync-server.md) are
`scripts/lib/demo/draw-design.py`'s, with the guides' values typed into it:
change one there and here together, then run it.

## The binary and running it

- **The binary is `loafer`** since 0.2 (LOAF-179), the build target still
  `chrome`; out dirs built before hold `chrome`, and a rebuild leaves the
  old file beside the new. Scripts take an out dir's binary from
  `loafer_bin` (config.sh), the newer of the two.
- **Run**: `LOAFER_OUT=Dev ./scripts/run.sh`. The Dev build has its own
  profile, `~/.local/share/loafer-devbuild`, so it runs beside the installed
  Release, which keeps the daily one, `~/.local/share/loafer-dev`, whatever
  its name says (LOAF-274). `--copy-profile` first replaces the Dev profile
  with a copy of the daily one, refusing while a browser runs on either.
  `LOAFER_PROFILE` picks any other. The desktop entry from
  `scripts/install-desktop.sh` uses the same launcher.
- A second Dev launch against a live Dev instance still just opens a window
  in the *old* binary: quit it fully before relaunching after a build, or
  you test the previous build -- and never rebuild out/Dev under a running
  one.
- **Debugging over DevTools** (`--remote-debugging-port` or `-pipe`) needs a
  profile folder of its own, `--user-data-dir=<folder>`: on the default one,
  `~/.config/loafer`, Loafer says so on stderr and opens nothing, as Chrome
  does (LOAF-697). The same goes for the daily `~/.local/share/loafer-dev`.
- **The switches that point a check at its own server**
  (`--loafer-update-url`, `--loafer-certs-url`, `--loafer-adblock-lists-url`)
  take http or https on localhost, 127.x.x.x or [::1], in every build; any
  other address is as if not given, and so is the key or root that goes with
  it (LOAF-698).

## Memory and leaks

Results and screenshots from these tools go to `$LOAFER_LOG_DIR`
(default `$HOME/src/.logs`, made if missing).

- **Memory** (LOAF-230): `node scripts/measure-memory.mjs <Release binary>
  <port> [--baseline] [--compare old.json]` measures PSS per process over
  four fixed workloads (empty, 10 tabs, 30 over 3 spaces, a heavy page),
  labelled browser / GPU / utility / top-chrome WebUI (Loafer's sidebar
  lives there) / page renderers; `--baseline` is the same binary with
  `--disable-features=LoaferShell`. Release builds only. Before and after a
  memory change, run it and `--compare`; keep a run's JSON to compare
  against later. The 2026-10-12 baseline put Loafer's UI at ~10-15 MB of
  ~300-800.
- Each process is read twice (LOAF-230, 2026-10-20): PSS, and **own**
  (Pss_Anon + Pss_Shmem + SwapPss). PSS splits the binary's shared code
  across every process mapping it, so it reads tens of MB lower while
  another Loafer (a daily one, say) runs from the same out/Release; own
  doesn't, and `--compare` goes by it when both runs have it.
- **Leaks** (LOAF-234): `node scripts/soak-memory.mjs <Release binary>
  <port> [--minutes 90]` repeats a round of use -- tabs in two spaces, a
  pin, a split, a second window with a pulled tab and its picture, the
  command bar -- and after each, at the same rest point, reads the
  browser's, top-chrome's and GPU's own memory, the sidebar's JS heap and
  nodes, and the frozen pictures left; a summary of first against last
  minutes and a slope per hour, heap snapshots of the sidebar at both ends.
  The 2026-10-28 two hours (0.7.36): flat, no leak.

## Upgrading Chromium

Tested end to end on the M152 → M153 upgrade (2026-09-22, LOAF-47, which has
the full ledger).

1. `./scripts/upgrade.sh <version> [ungoogled-tag]` — bumps the Chromium pin
   **and** the ungoogled pin, re-vendors the ungoogled series, and re-syncs.
   It checks the ungoogled tag exists before touching anything; their
   release trails stable by a few days, so "no tag yet" is a normal stop.
2. Read the failure list only from a **properly reset tree**. `sync.sh`
   uses `reset-tree.sh`; a plain `git reset --hard` leaves files earlier
   patch runs created and inflated one run from 10 real failures to 52.
3. **Failures in generated layers** (00, 06, 10, most of 20-ui, 30-linux,
   31-win) are not fixed by hand: rerun `gen-branding.sh`, `gen-privacy.sh`,
   `gen-shell.sh`, `gen-linux.sh`, `gen-win.sh`. When an anchor moved
   upstream they fail loudly by name — update the generator. Their tree-sync
   guard cannot tell new generated content from a hand edit, so after a
   generator change they need `--force`.
4. A patch whose file upstream deleted is removed, and the loss tracked as
   an issue — do not leave it failing.
5. **Syntax-check every C++ file we own or patch before building**, one call
   per file, under bash (see CONTRIBUTING.md on zsh), and confirm the count
   of files checked matches the count asked for. A clean patch apply says
   nothing about API changes; on M153 four of them were in three files.
6. Build, then both verifiers ([testing.md](testing.md)). The verifiers can
   break too — check the harness before blaming Loafer.

### Automatic upgrades

A browser that falls behind Chromium's security fixes stops being safe, so
on the maintainer's build machine upgrades run by themselves (LOAF-19). The
tooling for this is not part of this repository; what it does:

- **A new stable** is noticed within hours, once ungoogled-chromium has
  tagged it, and gets a LOAF issue ("Upgrade to Chromium …").
- **Overnight**, on its own branch `upgrade/<version>`: `upgrade.sh`, the
  generators, every patch re-applied from a reset tree. Patches that no
  longer apply, and later compile errors, are fixed on that branch in
  Loafer's own files (generators, patches and `overrides/`), round after
  round within a time budget; the patch check and the build judge the fix,
  never its own claims, and what each upstream change needed is filed as a
  child issue of the version's issue. The builds carry on past errors
  (`-k 0`), so a round sees every error that doesn't depend on another
  (LOAF-374).
- **Then the Dev build** (first: faster, so compile errors surface sooner),
  **the Release build and the full checks** against Release, and every
  watch against Dev. Failing checks get rounds of their own, from the same
  budget: a wrong check is fixed in the check, with no rebuild; a real
  break in Loafer's files, both builds rebuilt before the checks run again
  (LOAF-553). Green, it waits for the maintainer's approval, which
  merges, pushes and switches the installed browser. Nothing reaches `main`
  without that approval.
- **A weekly heartbeat** says the loop is alive.

The first version jump through it, 153 → 154, fixed 15 broken patches and
generators, and two rounds of compile errors, unattended (LOAF-147).

## Versions

Loafer has its own version, shown in Settings > About beside the Chromium
version it's built on (LOAF-418): a Release is **MAJOR.MINOR.PATCH**, "Loafer
1.0.1 (a7e7f28) · Chromium 158.0.8127.107", and a build after it says how
far after: "1.0.1+47 (c0ffee1)", 47 built commits since 1.0.1. The commit
hash says exactly what's in a build, and a `+` after it means it had
uncommitted changes.

- **The count** (+47) is of the commits since the last Release that change
  what goes into the browser (`scripts/version.sh`'s `NOT_BUILT` list
  leaves out the checks, docs and the build's tooling). It exists to tell
  two builds apart, and says nothing about the next Release's number,
  which is only decided at that Release.
- **PATCH** (1.0.**1**) goes up for a Release whose What's new notes are
  only Better and Fixed, or that only moves to a newer Chromium.
- **MINOR** (1.**1**.0) goes up for a Release with any New note.
- **MAJOR** (**1**.0.0) goes up rarely, only for a change people have to
  notice or adapt to:
  - a change that can't be undone, such as a storage format an older Loafer
    can't read;
  - something relied on being removed, or behaving very differently;
  - a redesign of the whole interface;
  - optionally, a new kind of Loafer, such as the first macOS release.

  New features that only add are minors, and a new Chromium version is a
  patch.

**At a Release** the version is proposed from the notes
(`scripts/release-notes.py propose`) and confirmed by the maintainer; a
MAJOR, or any other pick, is named instead. The Release then writes it to
`VERSION` and opens its section in [CHANGELOG.md](../CHANGELOG.md), the
notes' own titles and words (`release-notes.py changelog`), in a commit of
its own, "Loafer 1.0.1", which is the commit it builds; once installed, that
commit is tagged `v1.0.1`. Releases before 0.9.0 counted differently --
0.MINOR.BUILD, MINOR raised by hand -- and are tagged `release-0.8.66` and so on.

Where each goes:

| Where | Release | A build after it |
|---|---|---|
| Settings > About, `loafer_version.txt` | 1.0.1 (a7e7f28) | 1.0.1+47 (c0ffee1) |
| Windows' version (the installer, the updater) | 1.0.1.0 | 1.0.1.47 |
| The Arch package's pkgver | 1.0.1 | 1.0.1.r47.gc0ffee1 |

Each orders the same way: 1.0.1 before 1.0.1+47 before 1.0.2.

How it's made: `VERSION` holds the last Release's version, and
`scripts/version.sh` prints the full one. `build.sh` writes it into a
generated header, `chrome/browser/ui/loafer/loafer_version.h`, which is in
neither repository. The user agent, and everything else sites see, keeps
Chromium's version: a made-up one would make Loafer stand out.

## Packaging

`./scripts/package-arch.sh` wraps a Release build into a pacman package
(about 155 MB; nothing is compiled), for `sudo pacman -U` on another 64-bit
Arch machine: `/opt/loafer`, the `loafer` command, the desktop entry, and the
profile in `~/.config/loafer` (LOAF-156). It is versioned by Loafer's
version, `loafer-1.0.1-1`, the build's own as `build.sh` recorded it, with
Chromium's version and the commit in its description (LOAF-220).

`--release` makes the package a GitHub release carries (LOAF-584): packed in
an empty Arch container, as makepkg otherwise writes the folder it worked in
and the machine's list of packages into it, and refused if it still names the
home folder. It carries a small marker file, `/opt/loafer/loafer_from_github`,
and only a Loafer with it looks for a newer release and says so in the sidebar
(LOAF-602). A package without it, one of your own or a package manager's, never
asks. Other ways to install Loafer on Linux are next (LOAF-132).

### Signing the Windows build

A Windows build is signed with the maintainer's Certum Open Source Code
Signing certificate, whose key never leaves its smart card (LOAF-522):
`./scripts/win/sign.sh Win-Release`, after the build, on the machine the
card is in. The card's PIN is typed once, at the script's prompt, and goes
to the card's driver over a pipe -- never on a command line, in a file or
in the environment; a refused PIN stops the run at once, as the card locks
after a few. What it does:

- finds the one code-signing certificate on the card that hasn't expired,
  and checks it against Certum's intermediate, fetched from the address
  the certificate names;
- signs, with a Certum timestamp, every program the installer's archive
  holds (`loafer.exe`, `chrome.dll`, ...) and `setup.exe`, in the out dir;
  a file another maker already signed (Microsoft's `d3dcompiler_47.dll`) is
  kept as it is, and one signed already is skipped, so a run that stopped
  can be run again;
- packs the installer again around the signed files
  (`scripts/win/repack-installer.py`): only the build's own three packing
  steps, run as the build runs them -- never the build, which could relink
  a signed file -- with the version of the archive it replaces, not the
  tree's. The archive before and after is compared file by file: only the
  signed files may differ, each the same as the out dir's;
- signs `mini_installer.exe`, then checks every signature.

The card's driver is named in `~/.config/loafer-release/sign.conf`
(`SIGN_PKCS11_MODULE=`, the PKCS#11 library from Certum's proCertum
SmartSign); it needs OpenSSL 3 with pkcs11-provider, and osslsigncode.
`sign.sh --check <out>` checks again, without the card once a signing run
has kept its certificate; `sign.sh --vm <out>`
installs the signed installer in the Windows VM (testing.md, "Windows
checks") and has Windows itself say each signature is Valid, signed by the
certificate and timestamped, then starts and closes Loafer and uninstalls
it (`scripts/win/check-signed.mjs`). Working files go in
`<out>/loafer_sign/`. Run where no one is at a terminal, `SIGN_PIN_COMMAND`
names a command that prints the PIN -- a password box on the desktop --
read through a pipe as well; `sign.sh --card` only says whether the card
answers, for a caller waiting for it.

### A Windows Release on GitHub

Each Release's GitHub release carries the Windows download (LOAF-497), made
on the maintainer's machine after the Release's own build and checks: the
Windows build from the same commit, Windows' checks in the VM, the signing
above and its check in the VM, then:

- `Loafer-<version>-setup.exe`, the signed installer;
- `Loafer-<version>-win-x64.zip`, the same program to unpack and run from
  a folder: `scripts/win/make-zip.sh <out> <zip>`, the out dir's runtime
  files as GN lists them;
- `loafer-<version>-1-x86_64.pkg.tar.zst`, the Arch package
  (`scripts/package-arch.sh --release`), after it installed and started in a
  second empty Arch;
- `latest.json` and `latest.json.sig`, what an installed Loafer checks for
  updates (LOAF-498), from `node scripts/sign-update.mjs` with the release
  key, which is the maintainer's alone and never in a repository; `node
  scripts/sign-update.mjs --check <dir> --keys-from <update_service.cc>`
  then checks them as Loafer will, against the keys the Release was built
  with, before anything is published;
- `SHA256SUMS.txt`.

Nothing is published without the maintainer's yes for that Release; the
release is made with `gh release create` once the source and its tag are
pushed.

## The plan

The live plan — what is open, what is next — is the **LOAF** project in the
maintainer's issue tracker, which is not public; the `LOAF-<n>` numbers in
commits, docs and code comments are its issues. What's next, in short, is in
[roadmap.md](roadmap.md).

## Further reading

| What | Where |
|---|---|
| How Loafer fits together | [architecture.md](architecture.md) |
| How Loafer looks | [design.md](design.md) |
| The themes, and how one is made | [themes.md](themes.md) |
| What's next | [roadmap.md](roadmap.md) |
| Why internal pages are loafer:// | [internal-urls.md](internal-urls.md) |
| Patching Chromium | [patching.md](patching.md) |
| What Loafer sends, and what it doesn't | [privacy.md](privacy.md) |
| Widevine | [widevine.md](widevine.md) |
| macOS | [macos.md](macos.md) |
| Interrupted builds | [interrupted-builds.md](interrupted-builds.md) |
| The sync meeting point | [sync-server.md](sync-server.md) |
