# Credits and licences

## Loafer

Loafer's own work is licensed under the **Mozilla Public License 2.0**: see
[LICENSE](LICENSE). That is:

- everything in `overrides/`, `scripts/`, `packaging/`, `build/args/`,
  `server/` and `docs/`, and the code in `brand/` (`brand/scripts/`,
  `brand/kit/scripts/`, the tokens);
- the files at the top of the repository (`config.sh` and the rest);
- our patches in `patches/00-branding/`, `06-branding-strings/`,
  `10-privacy/`, `20-ui/`, `30-linux/` and `31-win/` (the changes; the
  Chromium files they modify keep their own licences);

**except** the files below, which keep their own licences or aren't licensed
at all.

**The name "Loafer" and its logo are not licensed.** They identify this
project; a fork or a product built on this code has to use a name and a mark
of its own. The logo files are not covered by LICENSE:

- `brand/kit/`'s artwork: `svg/`, `png/`, `platform/`, `web/` and
  `reference/`;
- the copies in Chromium's places for its icons:
  `overrides/chrome/app/theme/chromium/` (all of it),
  `overrides/chrome/app/theme/default_100_percent/` and
  `default_200_percent/`'s `chromium/product_logo*` and
  `common/favicon_settings.png`,
  `overrides/components/resources/default_*/chromium/` (`product_logo*`,
  `favicon_product.png`),
  `overrides/components/vector_icons/chromium/product*.icon`,
  `overrides/chrome/app/vector_icons/chrome_product.icon`,
  `overrides/ui/webui/resources/images/chrome_logo_dark.svg` and
  `overrides/chrome/installer/mini_installer/mini_installer.ico`.

Not Loafer's:

| Path | What | Licence |
|---|---|---|
| `overrides/chrome/browser/ui/loafer/adblock/third_party/easylist/` | EasyList and EasyPrivacy | CC BY-SA 3.0 (or GPLv3), see its `LICENSE` |
| `overrides/chrome/browser/ui/loafer/adblock/third_party/ublock/` | uBlock Origin's lists and scriptlets | GPLv3 or later, see its `LICENSE` and `README.chromium` |
| `overrides/ui/webui/resources/fonts/loafer/` | Archivo Black, Atkinson Hyperlegible Next, Caveat, DM Serif Display, Fredoka, Instrument Serif, Inter, Inter Tight, JetBrains Mono, Nunito, Open Sans, Source Sans 3 | SIL Open Font License 1.1, `OFL.txt` beside each |
| `overrides/chrome/browser/resources/loafer_{commandbar,history,settings,sidebar,sitecontrols}/lucide_icons.ts`, `overrides/chrome/browser/ui/loafer/shell/lucide_icons.h`, `scripts/lib/devtools-panel-icons.json` | Lucide's icons, generated from lucide-static by `scripts/gen-space-icons.py` | ISC; the ones derived from Feather (about 115 of Lucide's, listed there) MIT. Both in the `LICENSE.lucide` beside each `.ts` file, which the `.h` points to; the JSON carries both |
| `overrides/chrome/browser/resources/loafer_commandbar/engines/*.png` | the search engines' icons | their owners' trademarks, used only to identify each engine; see the `README.md` there |
| `overrides/components/certificate_transparency/data/log_list.json`, `overrides/net/http/transport_security_state_static{.pins,_pins.json}` | Chromium's list of certificate logs and its key pins, newer copies of its own files | Chromium's, see [Built on](#built-on) |
| `overrides/third_party/rust/chromium_crates_io/patches/*/0001-Add-upstream-LICENSE.patch` | the licence files of the flatbuffers and seahash crates | Apache-2.0 and MIT, their own |
| `docs/screenshots/` | pictures of Loafer, on made-up websites | see [In the screenshots](#in-the-screenshots) |
| `patches/05-ungoogled/`, `patches/05-ungoogled-win/` | ungoogled-chromium's patches | see [Built on](#built-on) |
| `licenses/` | other projects' licence texts | their own |

## Built on

- **[Chromium](https://www.chromium.org)** — © The Chromium Authors,
  BSD 3-Clause licence
  ([licenses/LICENSE.chromium](licenses/LICENSE.chromium)). Chromium bundles
  several hundred third-party libraries, each under its own licence (MIT,
  BSD, Apache-2.0, LGPL, MPL and others); their notices are compiled into the
  browser and shown at **`loafer://credits`**.
- **[ungoogled-chromium](https://github.com/ungoogled-software/ungoogled-chromium)** —
  © 2015-2026 The ungoogled-chromium Authors, BSD 3-Clause licence
  ([patches/05-ungoogled/LICENSE](patches/05-ungoogled/LICENSE)). Its
  patches are vendored unchanged in `patches/05-ungoogled/`. Some of them
  come from other projects, as their directories say:
  - the Inox patchset and Iridium;
  - **Bromite**, by csagan5: `core/bromite/` and `extra/bromite/` — three
    patches of theirs, and one based on a Bromite patch. Bromite's patches
    were published under the **GNU GPL v3**;
  - **Debian**: `extra/debian/disable/google-api-warning.patch`, by Michael
    Gilbert of Debian's Chromium packaging.
- **[ungoogled-chromium-windows](https://github.com/ungoogled-software/ungoogled-chromium-windows)** —
  © 2022 The ungoogled-chromium Authors, BSD 3-Clause licence
  ([patches/05-ungoogled-win/LICENSE](patches/05-ungoogled-win/LICENSE)).
  Eight of its patches are vendored unchanged in `patches/05-ungoogled-win/`;
  its `VENDORED.md` says which, and why the others aren't.
- **[adblock-rust](https://github.com/brave/adblock-rust)** — © Brave
  Software, Mozilla Public License 2.0. The engine of Loafer's ad and tracker
  blocker; it and the crates it needs are fetched from crates.io at build
  time (the version is pinned in `scripts/lib/gen-crates.py`), not kept in
  this repository. Their notices are in `loafer://credits`.
- **[clubcard-crlite](https://github.com/mozilla/clubcard-crlite)** — by
  Mozilla, Mozilla Public License 2.0. Reads Mozilla's list of cancelled
  certificates ([CRLite](https://github.com/mozilla/crlite)); fetched from
  crates.io in the same way. The list itself isn't in this repository:
  Loafer downloads an unchanged copy of it. Mozilla has no part in Loafer.
- **OneCRL** — by Mozilla. Their list of cancelled certificates of
  authorities, as Firefox uses it. It isn't in this repository either: Loafer
  downloads an unchanged copy of it in the same way.

## Bundled

- **[EasyList and EasyPrivacy](https://easylist.to)** — by the EasyList
  authors, dual licensed under GPLv3 and CC BY-SA 3.0; Loafer uses them under
  CC BY-SA 3.0. The blocker's lists of ads and trackers.
- **[uBlock Origin](https://github.com/gorhill/uBlock)** — © Raymond Hill
  and the uBlock Origin contributors, GNU GPL v3 or later. Its "uBlock
  filters" lists, and its scriptlets and redirect resources
  (`resources.json`). Two of those resources come from elsewhere:
  `google-ima.js` is based on Mozilla's webcompat shim (MPL-2.0), and
  `google-ima-dai.js` comes from
  [AdGuard Scriptlets](https://github.com/AdguardTeam/Scriptlets) (GPLv3).
- **The interface fonts**, each under the SIL Open Font License 1.1:
  - [Archivo Black](https://github.com/Omnibus-Type/ArchivoBlack) — © 2017
    The Archivo Black Project Authors;
  - [Atkinson Hyperlegible Next](https://github.com/googlefonts/atkinson-hyperlegible-next) —
    © 2020-2024 The Atkinson Hyperlegible Next Project Authors;
  - [Caveat](https://github.com/googlefonts/caveat) — © 2014 The Caveat
    Project Authors;
  - [DM Serif Display](https://github.com/googlefonts/dm-fonts) — © 2014-2017
    Adobe, with Reserved Font Name "Source", and © 2019 Google LLC;
  - [Fredoka](https://github.com/hafontia/Fredoka-One) — © 2016 The Fredoka
    Project Authors;
  - [Instrument Serif](https://github.com/Instrument/instrument-serif) — ©
    2022 The Instrument Serif Project Authors;
  - [Inter](https://github.com/rsms/inter) — © The Inter Project Authors;
  - [Inter Tight](https://github.com/rsms/inter-tight) — © 2022 The Inter
    Project Authors;
  - [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) — © 2020 The
    JetBrains Mono Project Authors;
  - [Nunito](https://github.com/googlefonts/nunito) — © 2014 The Nunito
    Project Authors;
  - [Open Sans](https://github.com/googlefonts/opensans) — © 2020 The Open
    Sans Project Authors;
  - [Source Sans 3](https://github.com/adobe-fonts/source-sans) — © 2010-2020
    Adobe, with Reserved Font Name "Source"; Adobe's own release 3.052R,
    unmodified (`SourceSans3VF-Upright.ttf.woff2`).
- **[Lucide](https://lucide.dev)** — © 2026 Lucide Icons and Contributors,
  ISC licence: the icons of the sidebar, the command bar, Settings, history,
  the site controls, the native views and DevTools' panel menu. About 115 of
  Lucide's icons, listed in its licence file, are derived from
  **[Feather](https://feathericons.com)**, © 2013-present Cole Bemis, MIT
  licence; Loafer uses some of them. Both licences are in
  [LICENSE.lucide](overrides/chrome/browser/resources/loafer_sidebar/LICENSE.lucide).
- **The search engines' icons** in the quick start — each engine's own
  trademark, used only to identify it; Loafer isn't affiliated with any of
  them.

## In the screenshots

The pictures in `docs/screenshots/` are of Loafer itself, made with a demo
profile (`scripts/screenshots.sh`). The people, websites and pages in them are
made up and drawn for them (`scripts/lib/demo/`). What isn't:

- The names of the ad and tracker addresses in `adblock.webp` and
  `tracker-warning.webp` are real services', never reached, and blocked.
- The names of the browsers, search engine and sites Loafer itself lists.

Names and logos belong to their owners.

## Inspired by

Loafer's way of browsing — spaces, pins, a sidebar instead of a tab strip, a
command bar instead of an address bar — is inspired by
[Arc](https://arc.net) and [Zen](https://zen-browser.app). No code, icons or
other material of theirs is used, and neither is affiliated with Loafer.
