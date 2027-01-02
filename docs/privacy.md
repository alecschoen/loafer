# Privacy

What Loafer sends, what it doesn't, and what that costs you.

Nobody is watching how you use Loafer. There's no account, no usage reports and
no crash reports, and nobody makes money from what you do in it.

## What Loafer contacts by itself

Four things, and you can change each one in Settings.

| What for | Who | When | What they see |
|---|---|---|---|
| **Finding the site you asked for** | [Quad9](https://quad9.net), a Swiss non-profit | When you open a site | The site's name and your IP address. Quad9 says it doesn't keep your address. |
| **Keeping the ad blocker current** | easylist.to and GitHub | At most once a day for each list | Your IP address |
| **Knowing which sites' certificates were cancelled** | GitHub | Twice a day | Your IP address |
| **Looking for a new Loafer** | GitHub | Twice a day | Your IP address |

None of these carries a cookie, or anything that tells one Loafer from another.
On Linux, only the package from GitHub looks for a new version.

An extension you got from another site than the Chrome Web Store asks that site
for updates, a few times a day, for as long as you have it. The site sees your
IP address, the extension and its version, and your system, browser version and
language. It gets no cookies.

Loafer itself never contacts Google, unless you switch on the Chrome Web Store
or Widevine below, or search with Google. If some part of it tries, Loafer stops
that. Websites can still use Google: that is between you and the site.

## What waits for your yes

These are off until you choose them.

- **Search suggestions**: your search engine sees what you type as you type it.
- **Extensions from the Chrome Web Store**: Google sees which ones you have and
  your IP address. If the store says one of them is malware, Loafer switches it
  off and tells you.
- **Protected films and music**: Netflix, Spotify and others need Widevine,
  which is Google's. If you say yes, Loafer downloads it from Google.
  [More about Widevine](widevine.md)
- **Sync**: your devices talk to each other directly, encrypted. To find each
  other away from home they use a small server you run yourself, which can't
  read what you sync. [How to set it up](sync-server.md)
- **Reporting a problem**: this opens a form on GitHub, which then sees your
  Loafer version and your system. Nothing is posted until you send it.

## What it blocks from the start

- **Ads and trackers**, with EasyList, EasyPrivacy and uBlock Origin's lists.
  This includes frames, small pages from another site built into the one you're
  on.
- **Sites whose certificate was cancelled**. A certificate proves a site is the
  real one, and is cancelled when it was stolen, for example. The same goes
  when an authority that vouches for it was cancelled. Loafer keeps Mozilla's
  lists of them on your computer and looks there, so nobody hears which site you
  open. Not every cancelled certificate is on them.
- **Links that go through a tracker**: Loafer warns you first, and you decide.
- **Tracking in links you copy**: Loafer leaves out the parts that only say
  where you got a link, such as `utm_source` and `fbclid`. The page you're on
  keeps its address, and you can turn it off in Settings.
- **Programs you didn't ask for**: Loafer asks where to save each file. If you
  turn that off in Settings, a program still waits for your yes when a page
  starts it by itself, or when you first opened that site today. Photos, films,
  PDFs, Office files and zips don't.
- **Cookies from other sites** in the page you're on.
- **Loading pages ahead**: a site hears from you when you open it, not when you
  point at a link.

Something not working on a site? You can allow ads or cookies for that site
alone, beside the search bar.

## What stays on your device

Your history, passwords, bookmarks, spaces and settings. They only leave it if
you sync or export them. A private window saves no history or cookies, and
Loafer can clear cookies every time you quit, except for the sites you choose.

## What it costs you

Taking Google out has a price, and you should know it.

- **No warnings from Google about dangerous sites.** Quad9 refuses many known
  bad ones, but that isn't the same protection.
- **Hotel and airport wifi** may not show its login page. Change Secure DNS in
  Settings, log in, and change it back.
- **Names only your own network knows**, like a NAS, don't open at first. The
  error page has a button for that.
- **Protection that needs updates.** Two lists inside Loafer, of the public logs
  that certificates have to be in and of Google's own keys, stop counting 70
  days after they were made. Sites open as before, with that check gone. Each
  new version brings new lists, and an old Loafer tells you when there is one.
- **Windows may ask Microsoft.** On Windows, a file you download gets Windows'
  own mark that it came from the internet, without the address it came from.
  When you open a program with that mark, Windows may ask Microsoft about it.
- **No Google Translate** built in, and no sync with a Google account.
- **Sites can't find your location** on Linux, as that lookup is Google's.
- **Sites can't turn your speech into text** with the browser, for the same
  reason. Calls and recordings aren't affected.
- **Notifications from a site** only arrive while the site is open.

## What Loafer can't do

- **It doesn't make you anonymous.** Sites still see your IP address, and what
  you do while you're logged in.
- **Your internet provider can't read the names you look up**, but can often
  still tell which sites you connect to.
- **Sites can still use Google themselves**, for a login, a map or a video.
- **Sites can still try to recognise your browser** by how it behaves, called
  fingerprinting. Blocking trackers helps, but doesn't stop it. "Make Loafer
  harder to recognise", in Settings > Privacy, helps a little more: what a site
  reads back of a picture it had your browser draw is then different on every
  site, and after every restart. It is off until you turn it on, as a drawing
  or a photo editor can save slightly different colours with it, and each
  site's controls can turn it off for that site.
- **It doesn't warn you about a leaked or reused password.** Chromium
  asks Google which ones have leaked, so Loafer leaves its check out.
- **It can't stop another program on your computer** from reading its files. On
  Windows, Chrome guards its cookies a little more when it's installed for the
  whole computer; Loafer installs just for you.

## For developers

Loafer starts from
[ungoogled-chromium](https://github.com/ungoogled-software/ungoogled-chromium),
which takes the Google services out of Chromium, and changes what it sees
differently: secure DNS is on, and the Chrome Web Store and Widevine are a
choice.

- The build's switches are in `build/args/common.gni`, the DNS settings in
  `config.sh`, and Loafer's own changes in `patches/10-privacy/`.
- `scripts/verify-network.mjs` reads what an idle Loafer contacted, and fails if
  it was Google or anyone unexpected.

Found something here that isn't true? That's a bug:
[tell me](https://github.com/alecschoen/loafer/issues). For a security problem,
see [SECURITY.md](../SECURITY.md).
