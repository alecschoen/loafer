<p align="center">
  <img src="brand/kit/png/app-icon/loafer-256.png" width="112" alt="Loafer icon">
</p>

<h1 align="center">Loafer</h1>

<p align="center">
<strong>One browser. Everything in its place.</strong><br>
A simple, organised browser for Windows and Linux.<br>
No ads, and nobody watching.
</p>

<p align="center">
<a href="https://github.com/alecschoen/loafer/releases/latest"><strong>Download for Windows</strong></a> ·
<a href="https://github.com/alecschoen/loafer/releases/latest"><strong>Download for Arch Linux</strong></a> ·
<a href="docs/tour.md">Take the full tour</a>
</p>

<p align="center">
  <img src="docs/screenshots/readme/main.png" width="860" alt="Loafer: a sidebar with favourites, pinned sites, a folder and the open tabs, beside an email">
</p>

Forty tabs open, and the one you need is in there somewhere. In Loafer, every
tab has a place, in a sidebar you can read: **what you use** every day at the
top, **what you keep** below it, and **what's open** under the line.

## A space for everything

Home. Work. Lisbon. Dad's 60th. Each space has its own colour and its own
tabs, and its own logins if you want them. Swipe, and the whole window changes
with you.

<p align="center">
  <img src="docs/screenshots/readme/spaces.png" width="860" alt="The sidebars of five spaces, each in its own colour: home, work, Lisbon, Dad's 60th and film night">
</p>

## Everything you need, side by side

Drag a tab to the edge of the page, and you have two. Press Ctrl+L to find a
page, a tab or a setting. And when you leave a film to answer a message, it
keeps playing in the corner.

<p align="center">
  <img src="docs/screenshots/readme/split.png" width="860" alt="A chat and a pizza recipe side by side in one window">
</p>

## Keep it simple. Or make it yours.

It's calm as it comes. When you want more, there are six themes, each with its
own font, corners and character. Or make your own, and share it as a file.

<p align="center">
  <img src="docs/screenshots/readme/themes.png" width="860" alt="The same window in all six themes: Loafer, Oxford, Slipper, Plimsoll, Clog and Brogue">
</p>

## No ads. Nobody watching.

- **Ads and trackers are blocked**, with nothing to install.
- **Google is taken out**, not switched off: no Google account, no usage
  reports, nothing sent to Google about the pages you visit.
- **Your devices sync directly** with each other, encrypted, with no account.

Everything Loafer does and doesn't send, and what that costs you:
[Privacy](docs/tour.md#privacy).

## Why it exists

Arc showed that a browser can be calm and organised, but it never came to
Linux. Loafer started there: the same kind of order, on Linux and Windows, in
a browser that's open source and doesn't make money from what you do in it.
It's built on Chromium, so your sites and Chrome extensions work, and it gets
Chromium's security fixes.

**[See everything it can do →](docs/tour.md)**

## Get Loafer

| | |
|---|---|
| **Windows** | [Download the installer](https://github.com/alecschoen/loafer/releases/latest). Signed, no administrator needed, and it keeps itself up to date. |
| **Arch Linux** | [Download the package](https://github.com/alecschoen/loafer/releases/latest), then `sudo pacman -U loafer-*-x86_64.pkg.tar.zst` |
| **Other Linux** | [Build it from source](docs/installing.md#other-linux-distros), for now. |
| **macOS** | Planned. |

Windows may warn you the first time, as Loafer is still new to it:
[what to expect](docs/installing.md#windows).

## More

[What's new](CHANGELOG.md) · [Roadmap](docs/roadmap.md) ·
[How Loafer fits together](docs/architecture.md) ·
[Building and developing](docs/DEVELOPING.md) ·
[How changes are made](CONTRIBUTING.md)

Found a bug, or a site that breaks? [Open an
issue](https://github.com/alecschoen/loafer/issues), or use **Report a
problem** in Loafer. Pull requests aren't accepted for now
([why](CONTRIBUTING.md#reporting-problems-and-contributions)).

## Credits and licence

Built on [Chromium](https://www.chromium.org) and
[ungoogled-chromium](https://github.com/ungoogled-software/ungoogled-chromium)
(both BSD 3-Clause) and some of ungoogled-chromium-windows' patches (BSD
3-Clause); among ungoogled-chromium's patches are some from Bromite (GPLv3) and
one from Debian. The ad blocker is Brave's adblock-rust (MPL-2.0) with the
EasyList, EasyPrivacy and uBlock Origin lists (CC BY-SA 3.0 and GPLv3); the list
of cancelled certificates is Mozilla's, read with their clubcard-crlite
(MPL-2.0); the interface fonts are under the SIL Open Font License; the icons
are [Lucide](https://lucide.dev)'s (ISC, some from Feather, MIT). Its way of
browsing is inspired by [Arc](https://arc.net) and
[Zen](https://zen-browser.app); neither is affiliated with Loafer. The licences
of Chromium's third-party libraries are in the browser at `loafer://credits`;
everything else, file by file, is in [CREDITS.md](CREDITS.md).

Loafer's own code is licensed under the
[Mozilla Public License 2.0](LICENSE); CREDITS.md lists the files that aren't
Loafer's. The name "Loafer" and its logo are not covered by the licence, and
neither are the search engines' icons, which belong to their owners.

<sub>The pictures show the real browser on a demo profile. The people and
websites in them are made up.</sub>
