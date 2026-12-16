# Widevine (DRM)

Widevine is Google's closed module (the CDM) that plays DRM-protected video
and music: Netflix, Spotify, Disney+ and the like. Loafer builds Chromium's
open-source CDM *host* (`enable_widevine = true` in
`build/args/common.gni`), but **never ships the module itself**. The user
chooses whether to fetch it from Google
(LOAF-8).

## The choice

The choice is in Settings > Privacy and security, under the Chrome Web
Store block:

| Mode | What happens | What Google sees |
|---|---|---|
| **Off** (default) | Nothing is registered, checked or downloaded. A CDM downloaded earlier is removed; a restart finishes that. DRM content doesn't play. | Nothing |
| **On, with automatic updates** | Downloads the module now, then checks daily (the first check 2 minutes after start). | Your IP address and your Widevine version, once a day |
| **On, update when I ask** | Downloads the module now; after that it checks only when you press Check for updates. | The same, only when you ask |

The block shows the installed version, when it was last checked, and a
**Restart** button once an install or a removal needs one. A note says that
the module comes under Google's terms, not Loafer's.

## When a site needs it

A page that asks for Widevine (`navigator.requestMediaKeySystemAccess` with
`com.widevine.alpha`) may get one prompt under the search bar, where a
site's permission requests appear, in the space's colours:

- **While Off**, the prompt offers four choices:
  - **Download, with automatic updates**
  - **Download, update when I ask**
  - **Never on this site**: remembered per site. Settings shows how many
    sites won't ask, with **Let them ask**.
  - **Not now**: the page isn't asked again, but the next page that needs
    Widevine is.

  Either download button sets the mode and starts the download. The page's
  own answer isn't held up by the prompt: while Off, the page is refused,
  as it always was.
- **On request, installed, and unchecked for 30 days or more**, the prompt
  offers **Check for updates** or **Not now**, once per browser session.
- **Once a download or an update lands**, a prompt offers **Restart now** or
  **Later**.

At most one prompt per page: many sites probe several configurations.

**When an old module may be why it won't play**
(LOAF-168):

- **The module no longer fits Loafer.** After a Chromium upgrade, an old
  module can fail Chromium's version handshake (the manifest's
  `x-cdm-*-versions`). Chromium rejects it at start-up and deletes its
  folder, but its hint file (`WidevineCdm/latest-component-updated-widevine-cdm`)
  still names it. So a site asking gets "Widevine 4.10.3050.0 no longer
  works with this version of Loafer", with **Update now** / **Not now**.
  With no hint file, the download never finished: "Widevine hasn't finished
  downloading", with **Download now**. Not now lasts for the page, and
  Settings says the same.
- **The service refuses it.** Google revokes old versions, and a licence
  server then turns them down. The browser can't see why: the licence
  request is the page's own, and the answer is encrypted. It can see two
  things:
  - the module rejecting a licence (a failed `MediaKeySession.update()`);
  - a licence asked for and not answered within 20 s.

  Blink tells the browser about a Widevine session's licence events
  (`LoaferWidevineHost.EmeEvent`), and the browser keeps the time. When the
  last successful check is a week old or more, it says "it couldn't play,
  and Widevine was last checked for updates N days ago. An update may fix
  it", with **Check for updates** / **Not now**, once per session. Checked
  more recently, a failure is more likely the site's own, so it says
  nothing.
- **Tabs restored at start-up** that ask before the module's registration
  has settled are answered once it has, within ten seconds. Until then, "no
  version known" isn't the same as "none".

**How it's wired** (`scripts/lib/gen-widevine-prompt.py`, from
`gen-shell.sh`):
- **Blink:** `requestMediaKeySystemAccess` sends one message,
  `blink.mojom.LoaferWidevineHost.WidevineRequested`, a new mojom in
  `overrides/`. Nothing else goes with it, not the configurations and not
  whether Widevine is supported.
- **The browser side**, `chrome/browser/ui/loafer/widevine/widevine_prompt.*`,
  decides whether to ask.
- **The prompt** is a permission request of its own type, `kLoaferWidevine`.
  It has no content setting behind it, so the bubble gets two more text
  hooks on `PermissionRequest`: an "allow this time" label, which brings the
  three-button layout, and a "not now" button. For this type only, the
  bubble also uses the request's own allow and block labels in its
  two-button layout.

## How it works

ungoogled-chromium's `block-requests.patch` makes update_client's
`UpdateCheckerImpl::CheckForUpdates` return at once, so the component
updater never sends a check (measured in
LOAF-164: nothing reaches Google).
That block stays in place for every component but one. `gen-widevine.py`
(run by `gen-privacy.sh`) makes these edits:

- **The gate** (`overrides/components/update_client/loafer_widevine_gate.*`).
  A check may go out only when it names the Widevine CDM alone
  (`oimompecagnajdejgnnjijobebaeigek`), and only as the mode allows:
  Automatic, or On request for a check the user started (a foreground one).
  The component updater's own schedule asks about every component at once,
  so the gate always refuses it.
- **Blocked checks complete.** ungoogled's bare `return;` never ran the
  check's callback. update_client runs its tasks one at a time
  (`RunOrEnqueueTask`), so the first blocked check stalled every later one
  for good. A Widevine download the user asked for would have waited behind
  it forever. A blocked check now ends with an update-check error.
- **The installer** (`widevine_cdm_component_installer.*`).
  `registration.cc` calls `StartLoaferWidevine` instead of registering the
  CDM unconditionally. The CDM is registered only once it's chosen, and
  Loafer's own timers do the Automatic checks. Loafer's checks go through
  `OnDemandUpdater::OnDemandUpdate`, which is private; the friend class
  `LoaferWidevineOnDemand` is added in `component_updater_service.h`. The
  mode and the last check live in Local State: `loafer.widevine.mode` and
  `loafer.widevine.last_check`.

**On Linux the CDM loads with the zygote, before the sandbox closes.** A
sandboxed process can't load a library from disk, so a CDM downloaded while
the browser runs works only after a restart; the Settings block asks for
one. Removal is the same: the CDM's hint file
(`latest-component-updated-widevine-cdm`) would load it again at the next
start, so Off deletes the whole `WidevineCdm/` folder in the user data
directory.

## Checked

- **`verify-widevine.mjs`**, run by `verify-sidebar.sh`, points the
  component updater at a stand-in update service
  (`--component-updater=url-source=…`). CUP signs Google's answers, so the
  stand-in refuses every check; it records what was sent and when. It
  checks each mode:
  - Off: no check, and a CDM left from before is removed.
  - Choosing On request: one foreground check, straight away.
  - On request, relaunched: no check on its own, and one when asked.
  - Automatic: background checks on Loafer's schedule, and again at launch.
  - Off again: nothing.
  - In every mode: no check ever names another component, and no Google
    host appears in any launch's net log.
- **`verify-widevine-prompt.mjs`**, also run by `verify-sidebar.sh`, uses
  the same stand-in plus two stand-in sites, and reads and clicks the prompt
  over UI DevTools. It checks:
  - While Off: the four buttons, the page's refusal not held up, one prompt
    per page, Not now asking again on the next page, and Never per site,
    with Settings' Let them ask.
  - Each download button's mode and its foreground check.
  - On request at 31 days: the update prompt, once per session. At 29 days:
    none. It uses `--loafer-widevine-test-version` for this, since the suite
    never downloads the real module.
  - The restart prompt after a real download is checked by hand.
  - LOAF-168, case A: a fake module whose manifest claims an unsupported
    interface version, plus its hint file. The browser starts; Settings
    and the prompt say it needs an update; Not now asks again on reload;
    Update now sends a check. With no hint file, "hasn't finished
    downloading".
  - LOAF-168, case B: Clear Key stands in for Widevine
    (`--loafer-widevine-test-key-system`).
    - Nothing for a session the page closes itself.
    - A licence the module turns down: the prompt and its check at 8 days,
      once per session, and nothing at 3 days.
    - A licence never answered: the prompt after a timeout shortened by
      `--loafer-widevine-licence-timeout-secs`.
- **`verify-network.mjs`** checks that a fresh profile contacts no Google
  host (Widevine is off by default).
- **No CDM in a build or a package:** `verify-sidebar.sh` fails if the out
  dir holds a `WidevineCdm/` or a `libwidevinecdm*`. `package-arch.sh`
  refuses to build a package whose stage has either.
- **The real download, checked by hand on 2026-09-26** on a throwaway
  profile against Google's service:
  - While Off, the only host was `dns.quad9.net`.
  - Choosing On request downloaded CDM 4.10.3050.0 from
    `update.googleapis.com` and `edgedl.me.gvt1.com`, and the block asked
    for a restart.
  - After the restart, `requestMediaKeySystemAccess('com.widevine.alpha')`
    was granted, and nothing contacted Google on its own.

  Google serves the module to an unbranded build.

## Licence

The CDM's own licence says it may not be used, modified or distributed
without a separate licence agreement with Google. Loafer therefore never
bundles it or puts it in a package. Fetching it on the user's own choice is
what Zen does on Linux. It is fine for personal use; **a public Loafer
release needs an agreement with Google first.** Brave has one.

## Where the CDM can live

`chrome/common/chrome_paths.cc` resolves two locations:

| Constant | Location | Who fills it |
|---|---|---|
| `DIR_BUNDLED_WIDEVINE_CDM` | next to the binary, `WidevineCdm/` | a packager (never Loafer's) |
| `DIR_COMPONENT_UPDATED_WIDEVINE_CDM` | user data dir, `WidevineCdm/` | the component updater, as chosen above |

### By hand, as a fallback

If Google's service is unreachable, a copy from a Google Chrome install
works. The `google-chrome` AUR package has it at
`/opt/google/chrome/WidevineCdm/`. Copy that folder next to the binary:

    cp -r /opt/google/chrome/WidevineCdm "$CHROMIUM_SRC/out/Dev/"

Chromium expects this layout:

    WidevineCdm/
      manifest.json
      _platform_specific/linux_x64/libwidevinecdm.so

A CDM much older than the Chromium it runs in can be rejected at the
version handshake. Copy it again from a current Chrome if DRM stops working
after an upgrade.

## How Brave does it

Brave faces the same problem and solves it with a licence:

- It builds with the bundling flags and ships a placeholder library.
- It asks the first time a page needs DRM.
- On a yes, `BraveWidevineBundleManager` downloads the real CDM over the
  placeholder, and a restart makes it work.
- On Windows and macOS the ordinary component updater handles it.

Loafer borrows the prompt; see "When a site needs it" above. Its
restart-free alternative doesn't exist on Linux: the CDM loads with the
zygote.
