# Widevine: playing Netflix, Spotify and the like

Netflix, Spotify, Disney+ and many others only play in a browser that has
Widevine, a copy-protection module made by Google. It is closed code, so
nobody but Google can see what it does. Loafer doesn't come with it. You
choose whether to get it, and until you do, nothing about it is downloaded or
sent.

## Your choice

In Settings > Privacy, under Widevine:

| Choice | What happens |
|---|---|
| **Off** (how Loafer starts) | Nothing is downloaded and Google isn't contacted. Protected video and music don't play. |
| **On, with automatic updates** | Loafer downloads Widevine from Google, then looks for updates every day. |
| **On, update when I ask** | Loafer downloads Widevine from Google, then only looks for updates when you press **Check for updates**. |

After a download or an update, Loafer asks for a restart, and Widevine works from
then on. Switching back to Off deletes it, and a restart finishes that too.

## What Google gets

While it's off: nothing.

While it's on, each look for updates sends Google:

- your IP address;
- which version of Widevine you have, and whether you pressed the button
  yourself;
- once it's installed, the checksum of the file it came in, which is the same
  for everyone with that version on the same system;
- the first number of the Chromium version your Loafer is built on, such as
  159;
- whether you're on Linux or Windows, and the kind of processor your Loafer is
  made for: 64-bit Intel or AMD.

That is what Google needs to pick the right file. It doesn't get your system's
version, your language, how much memory you have, when you last checked, whether
a download worked, cookies, an account, or the sites you visit.

When something plays, Widevine makes a request that the site passes on to the
streaming service. It comes out of Google's closed code, so we can't say what is
in it.

## When a site asks for it

If Widevine is off and a site needs it, Loafer asks once, under the search bar:

- **Download, with automatic updates**
- **Download, update when I ask**
- **Not now**: Loafer asks again on the next page that needs it.
- **Never on this site**: Settings shows how many sites you chose this for,
  and **Let them ask** undoes it.

## When something won't play

- **Loafer asks for a restart.** Widevine works once you've done that.
- **Widevine is old.** Streaming services can refuse an old version, and a new
  Loafer can need a newer one. Loafer tells you when that is likely, with a
  button to update.
- **You're on Windows.** There, a service can ask for proof that Google has
  approved the browser itself. Loafer doesn't have that, so some may refuse to
  play, or play in lower quality. What it would take is on the [roadmap](roadmap.md).

---

## For developers

Loafer builds Chromium's open-source half (`enable_widevine` in
`build/args/common.gni`) and never the module. Its licence doesn't allow
passing it on without an agreement with Google, so no build or package may
contain it: `verify-sidebar.sh` and `package-arch.sh` both refuse one that
does.

### How it's kept off

ungoogled-chromium stops every check Chromium's component updater would send.
Loafer lets one through, in edits made by `scripts/lib/gen-widevine.py`:

- **The gate**, `overrides/components/update_client/loafer_widevine_gate.*`,
  lets a check go only when it is for Widevine alone and the choice in Settings
  allows it. The component updater's own checks ask about everything at once,
  so they never pass.
- **A stopped check reports an error.** ungoogled's version never answered at
  all, and as checks wait for each other, the first one stopped would have held
  up a Widevine download for good.
- **A check that goes says only what Google needs** (LOAF-634): the gate's
  `TrimRequest()` takes the rest out of Chromium's request, and no message
  follows a download. `verify-widevine.mjs` holds the list of what may be in
  one, and fails on anything else, so a field a new Chromium adds is noticed.
- **Widevine is registered only once it's chosen**, and Loafer's own timer does
  the daily check, the first one two minutes after the start.

The choice and the last check are in Local State, as `loafer.widevine.mode` and
`loafer.widevine.last_check`.

### The question under the search bar

`scripts/lib/gen-widevine-prompt.py` makes the edits. A page asking for
Widevine makes Blink send the browser one message, with nothing else in it.
`overrides/chrome/browser/ui/loafer/widevine/widevine_prompt.cc` decides
whether to ask, at most once per page. The page gets its own answer without
waiting.

It also asks when an update may help:

- **The module doesn't fit this Chromium any more.** Chromium throws it away at
  the start. On Linux a small file still names it, so Loafer can say which
  version was lost.
- **A licence is refused, or not answered within 20 seconds**, and the last
  check was a week ago or more. The browser can't see the reason, so after a
  more recent check it stays quiet.
- **Updates are only on request, and the last check was 30 days ago or more.**

The last two ask once until Loafer is restarted.

### Why a restart

On Linux the module is loaded before the sandbox closes, as a sandboxed process
can't load a library from disk. The file that names it,
`latest-component-updated-widevine-cdm`, would load it again at the next start,
so Off deletes the whole `WidevineCdm` folder from the user data folder. Windows
loads the module when it's needed, but Loafer asks for a restart there too.

### Checking it

`verify-widevine.mjs` and `verify-widevine-prompt.mjs` use a stand-in for
Google's service, and `verify-network.mjs` checks that a new profile contacts
nobody at Google. None of them downloads the real module. After a change to the
download, check that by hand on a new profile: choose **On, update when I
ask**, restart, and play something protected.
