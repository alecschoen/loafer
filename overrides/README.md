# overrides/

Files here are copied verbatim into the Chromium source tree by
`scripts/patch-apply.sh`, mirroring the directory structure.

Use this for **new** files. Use `patches/` for **modifications** to files
Chromium already has.

Example: a new WebUI page lives at
`overrides/chrome/browser/resources/loafer/app.ts`, and the one-line
`BUILD.gn` edit that registers it lives in `patches/20-ui/`.
