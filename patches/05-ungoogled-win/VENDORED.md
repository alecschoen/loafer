Vendored from ungoogled-chromium-windows `159.0.8154.112-1.1` by
`scripts/vendor-ungoogled-win.sh` (LOAF-466). Do not edit by hand.

**Taken** (8): privacy, and building without Safe Browsing.
- `windows-disable-encryption.patch`
- `windows-disable-machine-id.patch`
- `windows-compile-mini-installer.patch`
- `windows-disable-event-log.patch`
- `windows-disable-rlz.patch`
- `windows-fix-building-without-safebrowsing.patch`
- `windows-fix-remove-unused-preferences-fields.patch`
- `windows-fix-missing-includes.patch`

**Left out** (17): Loafer cross-compiles from Linux with Chromium's own tools.
- `windows-disable-reorder-fix-linking.patch`: building on Windows; rewrites chrome/BUILD.gn under Loafer's branding edit, so can't go onto every tree
- `windows-disable-win-build-output.patch`: building on Windows
- `windows-disable-rcpy.patch`: building on Windows (Microsoft's resource compiler)
- `windows-fix-building-gn.patch`: building on Windows (gn bootstrap)
- `windows-no-unknown-warnings.patch`: ungoogled's own clang
- `windows-fix-rc.patch`: building on Windows (Microsoft's resource compiler)
- `windows-fix-clang-format-exe.patch`: building on Windows
- `windows-fix-command-ids.patch`: turns the Linux and Android blocks of chrome_command_ids.h into #if (0): can't go onto every tree
- `windows-disable-download-warning-prompt.patch`: marks every download as safe, on Linux too; a decision for the Windows ports step
- `windows-fix-rc-terminating-error.patch`: building on Windows (Microsoft's resource compiler)
- `windows-disable-clang-version-check.patch`: ungoogled's own clang
- `windows-fix-licenses-gn-path.patch`: building on Windows
- `windows-fix-building-with-rust.patch`: ungoogled's own Rust
- `windows-fix-complex-builtins.patch`: ungoogled's own clang
- `windows-fix-unsupported-llvm-flags.patch`: ungoogled's own clang
- `windows-fix-python.patch`: building on Windows
- `windows-fix-typescript-lib-dom.patch`: building on Windows
