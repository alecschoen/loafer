# Loafer brand kit

Production-oriented identity assets for **Loafer**, a calm, spatial, privacy-focused Chromium browser by **alec.shoes**.

## Start here

- `BRAND_GUIDE.md` — complete identity, voice, messaging, and usage guidance.
- `ASSET_INDEX.md` — what every supplied file is for.
- `svg/` — editable vector masters.
- `png/` — common raster exports.
- `platform/` — macOS, Windows, and Linux application-icon packages.
- `web/` — favicon, touch icon, PWA icons, and web manifest.
- `reference/` — the approved Moonlit Blue source image used for the final trace.
- `tokens.css` and `tokens.json` — implementation-ready design tokens.

## Rebuild the raster and platform assets

Run `scripts/build-assets.sh` on macOS with Google Chrome installed. The script renders large master images first, downsamples them cleanly for every required size, builds the `.icns` and multi-resolution `.ico`, and prepares the Linux hicolor hierarchy.

## Approved artwork

The symbol and wordmark are fixed vector outlines traced from `reference/approved-moonlit-blue.png`. They no longer depend on an installed font and should not be redrawn from live text. `svg/loafer-lockup-approved.svg` is the closest production recreation of the selected reference composition.
