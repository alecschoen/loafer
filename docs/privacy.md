# Privacy stance

## What ships off by default (via GN args)

| Arg | Effect | Cost |
|---|---|---|
| `safe_browsing_mode = 0` | No URL hashes sent to Google | No phishing/malware warnings |
| `enable_reporting = false` | No crash/usage reporting | Harder to debug field crashes |
| `disable_fieldtrial_testing_config = true` | No variations/field-trial fetch | — |
| `google_api_key = ""` | Sync, Translate, geolocation disabled | Those features stop working |
| `enable_remoting = false` | No Chrome Remote Desktop | — |

Losing Safe Browsing is a real security trade, not a free win. The honest
mitigation is a local blocklist (see below), not pretending the risk is zero.

## Where the remaining work is

Chromium phones home from more places than GN args cover. Rather than
rediscovering them, start from **ungoogled-chromium**'s patch set, which
already removes:

- the variations/seed service
- DNS pre-resolution and preconnect on hover
- the omnibox treating typed domains as search queries
- Google Sync, Chrome Web Store integration, field trials
- the "network portal detection" beacon

Vendor those into `patches/10-privacy/` rather than writing your own. They
are maintained against every Chromium release, which is exactly the
maintenance burden you do not want to own.

## Deliberate additions

- **DoH by default** to a resolver you choose, set as a default pref.
- **Blocker**: port Brave's `adblock-rust` (Rust, MPL-2.0) rather than
  writing a filter engine. It already handles EasyList syntax and cosmetic
  filtering.
  Built in since 0.8 (LOAF-381): EasyList and EasyPrivacy ship with Loafer,
  and are kept current from **easylist.to** (LOAF-385, 2026-10-27):
  automatic by default, each list when it's due and at most once a day, a
  plain GET with no cookie; off and on request in Settings > Privacy.
  uBlock Origin's filters and quick fixes (LOAF-384) come the same way from
  GitHub, ublockorigin.github.io; those two hosts are the only ones it
  contacts. Not eyeo's mirror (easylist-downloads.adblockplus.org), the
  Acceptable Ads company's. uBO's scriptlets, which run in pages, only ever
  come with Loafer itself (third_party/ublock/resources.json, GPLv3).
- **Loafer's own updates** (LOAF-498), on Windows: Loafer asks GitHub for
  its latest release's `latest.json` twice a day, five to ten minutes after
  launch and then every twelve hours (an hour either way, so installs don't
  all ask at once), a plain GET with no cookie and nothing that tells one
  install from another. The file's Ed25519 signature is checked against the
  keys built into Loafer before anything is downloaded; the installer is
  then checked against the size and SHA-256 the signed file names, and only
  then run. Automatic by default, on request or off in Settings > About;
  off, Loafer never contacts GitHub by itself. On Linux only the Arch package
  from a GitHub release asks (LOAF-602), told apart by a marker file in it:
  the same request, checked the same way, but Loafer then only says that a
  newer version is out and downloads nothing. Any other Linux build never
  asks. The setting is the machine's: not exported, not synced.
- **Storage partitioning** on by default.
- **Sync**: Loafer's own, device to device, end-to-end encrypted; a
  self-hosted meeting point is optional (docs/sync-server.md).

---

# Evaluating ungoogled-chromium (findings, 2026-08-29)

Reference checkout: `$UNGOOGLED_CHECKOUT` (config.sh; not committed).

**It tags our exact pin: `152.0.7977.64-1`.** That means adopting it costs
no version skew today, and their release cadence tracks Chromium stable.

> **Held up (2026-09-22):** the M153 upgrade found `153.0.8010.52-1` waiting,
> matching stable exactly, and all 109 of its patches applied cleanly to the
> new milestone. The cadence claim above was right.

## What you'd get: 109 patches

| Group | Count |
|---|---|
| `extra/ungoogled-chromium` | 57 |
| `core/ungoogled-chromium` | 29 |
| `core/` + `extra/inox-patchset` | 10 |
| `extra/iridium-browser` + `core/` | 7 |
| `bromite` | 4 |
| `upstream-fixes`, `debian/disable` | 2 |

The `core/` set is the part that matters: disable crash reporter, GCM,
domain reliability, GAIA, the WebRTC log uploader, autofill download
manager, RLZ, update pings, `fonts.googleapis.com` references, webstore
URLs, Google host detection, untraceable URLs, profile avatar downloading.

Writing that ourselves is months of work and would need re-auditing every
release. Consuming it is a tag bump.

## Integration requirement: honour `patches/series`

ungoogled ships an explicit **`patches/series` file defining apply order**.
Our `patch-apply.sh` applies in lexical order, which is NOT the same thing
and will produce spurious conflicts.

Before vendoring, `patch-apply.sh` needs to read a series file when one is
present in a patch directory, falling back to lexical order otherwise.
**This is a prerequisite for milestone 2, not an afterthought.**

## GN args: adopted vs deliberately not

Adopted after confirming against their `flags.gn` at our pin:
`enable_hangout_services_extension`, `enable_service_discovery`,
`enable_mdns`, `chrome_pgo_phase`.

Not adopted, with reasons:

| Arg | Why not |
|---|---|
| `clang_use_chrome_plugins=false` | They build with system clang; we use Chromium's bundled clang, where the plugins work and add useful checks |
| `exclude_unwind_tables=true` | Smaller binary, but destroys crash backtraces. Wrong trade during development |
| `use_unofficial_version_number=false` | Branding concern — revisit at milestone 1 |
| `v8_drumbrake_bounds_checks=true` | Niche WASM interpreter hardening; no clear need |

## DRM (Widevine)

**Settled (LOAF-8, 2026-09-26): DRM is the user's choice.** `common.gni`
sets `enable_widevine = true`, as ungoogled does, which builds only
Chromium's open-source CDM host. Google's module isn't shipped. It is fetched
from Google only when the user picks it in Settings > Privacy and security:
off by default, then automatic updates or updates when asked. Nothing is
sent while it's off, and the component updater stays blocked for every
other component. See [widevine.md](widevine.md).

---

# Preloading / network prediction (decided 2026-08-29)

Our build inherits `NetworkPredictionOptions::kDefault = kDisabled` from
`extra/inox-patchset/0006-modify-default-prefs.patch`. That is the right
default and matches Brave.

## What Brave does

- Same default: network prediction off.
- **Goes further — removed the "Preload pages" toggle from settings entirely**
  (brave-core PR #9439), and cleared the pref for users who had enabled it.
  Brave does not let you turn this on from the UI at all.
- Also disables Speculation Rules even when preloading is on
  (brave-browser issue #41164).

> **Revisited 2026-09-23 — Loafer keeps the toggle, unlike Brave.** Through
> M152 Loafer followed Brave and hid it. The M153 upgrade dropped that patch
> (the speed page moved to a Lit template), which reopened the question, and
> the answer this time is to leave it visible: preloading stays **off by
> default**, the toggle shows that honestly and works, and a user who wants
> the speed can opt in. It is the same call ungoogled-chromium makes — change
> the default, keep the choice. Tracked in
> LOAF-52.

## A stale claim worth not repeating

It is widely repeated (originating around Chromium 51) that disabling
network prediction does NOT stop `<link rel=preconnect/prefetch/dns-prefetch>`
— that those always fire regardless. **That is no longer true in M152.**
Verified in this tree:

- `chrome/browser/predictors/loading_predictor_config.cc:19` —
  `IsPreconnectAllowed()` gates on `prefetch::IsSomePreloadingEnabled()`.
  With preloading off, no `preconnect_manager_` exists, so
  `NetworkHintsHandlerImpl::Preconnect()` returns early.
- `content/browser/preloading/prefetch/prefetch_service.cc:814` — the
  prefetch service checks `IsSomePreloadingEnabled()` via its delegate.

So with our default, page-declared preconnect and prefetch are suppressed
too, not just Chrome's own speculative connections.

Chromium's own comment in `network_hints_handler_impl.cc` is worth keeping
in mind for the opposite direction: *"Think about enabling cross-site
preconnects, though that will result in at least some cross-site
information leakage."*

## Open decision for milestone 1

Follow Brave and remove the toggle, or keep it available but off?
Keeping it costs nothing and lets the user trade privacy for latency
knowingly. Removing it prevents a foot-gun. Currently: keep it, default off.

---

# DNS over HTTPS (added 2026-08-30)

ungoogled-chromium sets the DoH default to **off** — weaker than stock
Chromium's "automatic". Every lookup went in cleartext to whatever resolver
DHCP supplied, so an ISP had the full browsing history by hostname despite
every page being HTTPS. That was the largest remaining leak in the build.

Now defaulted in `config.sh`:

| Setting | Value |
|---|---|
| `DOH_MODE` | `secure` |
| `DOH_TEMPLATE` | `https://dns.quad9.net/dns-query` |

**Why `secure` and not `automatic`.** Automatic falls back to cleartext when
the resolver is unreachable — silently. Secure fails the lookup instead. A
visible failure you can fix beats an invisible leak you cannot see.

**The cost.** Captive portals (hotel, airport wifi) will not work until the
mode is changed in Settings > Privacy > Use secure DNS. This is a real
usability trade and the reason most browsers ship `automatic`.

**Local names: retry without private DNS (LOAF-9, 2026-10-10).** Names only
your own network knows (a NAS, a router, a work intranet on split-horizon
DNS) don't exist at Quad9, so they fail too. Their error page offers
**Retry without private DNS**: one click lists that host, for this profile,
until Loafer quits, and reloads it through the network's own resolver. Every
other name stays on DoH. Nothing is decided behind your back: in secure mode
a typo and a local name fail the same way, and checking the local resolver
first would leak the name, so the page offers it on every such failure and
you choose. A listed host's pages load their subresources without DoH too;
a private window has its own, empty list. How: a request throttle sets
`disable_secure_dns`, the captive-portal window's mechanism
(`scripts/lib/gen-dns-retry.py`, `chrome/browser/ui/loafer/dns/`).

**Why Quad9.** Swiss non-profit, no query logging, and it blocks known-
malicious domains — which partially restores what `safe_browsing_mode = 0`
gave up, without sending a single URL to Google. Alternatives are listed in
`config.sh`; changing resolver is one line plus `scripts/gen-privacy.sh`.

It is a *default*, not a forced value (`SetDefaultPrefValue`), so it stays
user-overridable in Settings.
