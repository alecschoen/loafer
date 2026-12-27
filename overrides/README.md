# overrides/

Files here are copied verbatim into the Chromium source tree by
`scripts/patch-apply.sh`, mirroring the directory structure.

Use this for **new** files. Use `patches/` for **modifications** to files
Chromium already has.

Example: the sidebar's page is in
`overrides/chrome/browser/resources/loafer_sidebar/`, and the `BUILD.gn`
edits that register it are in `patches/20-ui/`.
