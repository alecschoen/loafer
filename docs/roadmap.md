# Roadmap

| # | Goal | Gate |
|---|---|---|
| 0 | ~~Vanilla Chromium builds and runs~~ **DONE** | Toolchain proven |
| 1 | ~~Patch overlay + rebrand (name, icons, UA)~~ **DONE** 2026-09-25 | The sync/upgrade loop works |
| 2 | ~~ungoogled patches, privacy args~~ **DONE** (DoH default outstanding) | **Shippable privacy browser** |
| 3 | Loafer shell: WebUI sidebar, spaces, command bar — see `milestone-3.md` (A, B, C done and verified 2026-09-02 evening; C1b shortcuts done; D0 command bar and E0 toolbar-hidden and F favorites/auto-archive green 2026-09-02) | The architectural bet |
| 4 | Everyday browsing: split view, a downloads panel, Loafer's own Settings and Extensions pages, picture-in-picture, private windows (added 2026-09-25; the old 4 was merged into 3 on 2026-08-31 -- native vertical tabs exist upstream) | What Arc/Zen users reach for daily |
| 5 | macOS build from the same tree | Second platform |
| 6 | CI + auto-rebase against Chromium stable | Survival |
| 7 | Windows build from the same tree (added 2026-09-25) | Third platform |
| 8 | First public release: Linux packaging, licences and credits, gated on 6 (added 2026-09-25) | **Someone else installs it** |

Milestone 2 is already a useful browser. Everything after is optional.

The issue tracker (the LOAF-n numbers) is the plan of record; each milestone
there is an initiative with its issues.

## Everyday browsing (milestone 4, added 2026-09-25)

With the shell (3) and the sidebar redesign nearly done, the next product
work is what an Arc or Zen user reaches for every day that Loafer still lacks
or still takes from Chromium's own pages:

- **Split view**, two tabs on screen at once, on Chromium 153's own split
  tabs (LOAF-110, in four steps).
- **A downloads panel** of Loafer's own
  (LOAF-83).
- **Loafer's own Settings and Extensions pages**, replacing Chromium's
  (LOAF-92).
- **Picture-in-picture** for a playing video on a tab switch
  (LOAF-116).
- **Private windows** of Loafer's own: black, one window-only space, pins
  and folders off, nothing saved, no Chromium incognito page
  (LOAF-140).

## First public release (milestone 8, added 2026-09-25)

Everything that has to be true before anyone else installs Loafer:
packaging for Linux (LOAF-132), and
licences, credits, codecs and a cleared name
(LOAF-135). Its gate is milestone 6:
a browser released to others has to follow Chromium's security fixes without
a manual upgrade each time. Windows (7) and macOS (5) are later releases.

## Build 1 (2026-08-29)

Chromium 152.0.7977.64 + 109 ungoogled patches. 3h38m on an 8-core
Ryzen 3700X (16 threads), 2.2 GB binary, exit 0, no failures.

Verified compiled in, not merely applied: `fingerprinting-canvas-image-data-
noise`, `disable-search-engine-collection`, `force-punycode-hostnames`,
`set-ipv6-probe-false` all present in the binary, and `GCMClientImpl::Start`
is an empty function in the built source.

Still open: DoH default pref, and whether the component updater fetches the
Widevine CDM on its own (docs/widevine.md).

## The UI bet (milestone 3)

Arc used native AppKit, which is why it stayed Mac-only. **Vivaldi** is the
proof point for the alternative: the entire browser UI as HTML/CSS/JS inside
the Chromium shell. One codebase, both platforms, and UI iteration without a
rebuild.

The mechanism: register a WebUI host, load a web app in it, and expose the
real tabstrip/navigation to JS over a **Mojo** interface. The Mojo plumbing
is the genuinely hard part of this project — budget months, not weekends,
and keep the C++ surface as thin as possible (one interface, not twenty).

## The thing that kills projects like this

Milestone 6. A fork that stops tracking upstream becomes a security liability
within one release cycle. If the upgrade loop isn't automated and boring, the
project is finished regardless of how good the UI got.


## Naming: keep the rename cheap (milestone 1 constraint)

"Loafer" is a placeholder. It may be renamed once there's an actual brand and
logo. It also happens to collide with Google's Loafer security-key line
(Chromium's own `chrome/browser/usb/usb_blocklist.cc` lists Google VID
`0x18d1` / PID `0x5026` as "Loafer"), so it is very unlikely to be the final
name.

**Therefore milestone 1 branding must not hardcode the product name.**
Every branded string — window title, `chrome/app/theme` strings, user agent,
the macOS bundle identifier, the WebUI host name, resource directory names —
must be generated from the variables in `config.sh`:

    PRODUCT_NAME  PRODUCT_NAME_LOWER  COMPANY_NAME  BUNDLE_ID

If a branding patch contains a literal "Loafer", the rename stops being one
edit and becomes a hunt through `.patch` files, where a missed instance
shows up as a mismatched bundle ID or a broken resource path months later.

The same applies to any resource directory named after the product — the
path should be derived from `PRODUCT_NAME_LOWER`, not committed under a
literal name.

**Resolved 2026-08-30:** the product is Loafer. `scripts/gen-branding.sh`
generates the branding patch from `config.sh`, so this constraint is met —
a rename is one edit plus a regenerate.

## Internal URLs: loafer:// as the displayed scheme (2026-09-02)

Root cause and design in `internal-urls.md`. chrome:// stays the internal
identity; loafer:// is the presentation. Generated by
`scripts/lib/gen-internal-urls.py`, verified by
`scripts/verify-internal-urls.sh`. Follow-ups, in order of visibility:

| Item | Where | State |
|---|---|---|
| Vector icons (omnibox chip, suggestion icon, app-menu row) from the kit mark | `svg2icon.py` -> `overrides/**/*.icon` | done (in every build since 2026-09-02) |
| `loafer://version` tab favicon, and the page's logo (the lockup, light and dark) | `gen-branding.sh` -> `overrides/components/resources` | done 2026-09-25 (LOAF-2) |
| "Your Chromium" profile name on pre-rebrand profiles | data in Local State / Preferences; optional one-time migration | rename by hand for now |
| `loafer://chrome-urls` page lists hosts with a literal `chrome://` prefix in its TS | `gen-internal-urls.py`, the debug commands too | done 2026-09-25 (LOAF-4) |
| "You and Google" section title and the "Google services" row + `/googleServices` subpage (stock Chromium, left by ungoogled) | `gen-degoogle-settings.py` via `gen-privacy.sh`: row, view, route and handler removed; title "You" | generated, awaiting the `.grd` batch build |
| Translations of rebranded strings (they fell back to English, not "Chromium") | `gen-translations.py`, patches regenerated, not in git | done 2026-09-25 (LOAF-6) |

## Rebindable shortcuts (Phase C1b, built and green 2026-09-02)

All browser shortcuts flow through one table (`accelerator_table.cc`) that
`BrowserView` registers per window and menus read for their key text. A
prefs-backed override layer plus a Shortcuts section in `loafer://settings`
(key recorder copied from the extensions shortcuts page) makes every command
rebindable at runtime. Design in `milestone-3.md`.

## Build chain and approvals (2026-09-02)

Long builds run detached and report when done. Steps that need a
hands-on check wait for the maintainer's approval before the chain goes on.
Verification before the
ping is `scripts/verify-internal-urls.sh`; tree changes are synced by the
generators and `scripts/sync-overrides.sh`, never while a build is running.

## DoH fallback consent (queued after phase B/C)

Secure-mode DoH fails closed by design; Chromium offers no "ask me" middle
ground between that and automatic's silent cleartext fallback. Loafer will
add per-incident consent -- it fits the brand pillar ("honest and legible")
better than either stock behavior. The per-request plumbing already exists
upstream: `net::SecureDnsPolicy::kDisable`, used by captive-portal probes.

Trigger only on secure-DNS resolution errors (distinct error code), never on
ordinary NXDOMAIN. Popup: "Couldn't resolve <host> privately -- it may be
local to your network. [Retry without private DNS] [Cancel]".

Three tiers, shipped in order of need:

| # | Tier | Scope | Effort |
|---|---|---|---|
| 1 | Timed global fallback | pref flips to automatic, timer restores secure after 5 min; popup must say every lookup may go cleartext meanwhile | ~a day |
| 2 | **Per-hostname session allowlist** (the one to build) | clicked hosts resolve with kDisable for this session only; everything else stays secure | days |
| 3 | Persistent per-site exceptions | tier 2 + storage + a settings surface to review/revoke | later polish |

Tier 2 touches the network-service boundary: read the in-tree reference
(how captive-portal probes pass the policy through) before writing, per the
phase-boundary docs rule. Independent of the sidebar work -- safe to
parallelize. Priority drops if local network names turn out to resolve
publicly.
