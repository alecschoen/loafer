# Installing Loafer

## Windows

For 64-bit Windows. Download `Loafer-<version>-setup.exe` from the
[latest release](https://github.com/alecschoen/loafer/releases/latest).
It installs for your own account, so it needs no administrator. From then on
Loafer keeps itself up to date: it looks for a new version twice a day,
checks that it's really Loafer's, and a card in the sidebar says when to
restart. Settings > About can change that to on request, or off.

The downloads are signed, but Loafer is still new to Windows, so the first
time it may show "Windows protected your PC". More info names the publisher,
and Run anyway installs it. The `.zip` beside the installer is the same
program, to run from a folder without installing it, and `SHA256SUMS.txt`
has the hash of every file.

## Arch Linux

For 64-bit Arch. Download
`loafer-<version>-1-x86_64.pkg.tar.zst` from the
[latest release](https://github.com/alecschoen/loafer/releases/latest), then,
in the folder it's in:

```bash
sudo pacman -U loafer-*-x86_64.pkg.tar.zst
```

When a newer version is out, a small card in the sidebar says so and opens
its page; download and install that package the same way. Loafer asks GitHub
twice a day, downloads nothing by itself, and Settings, under About, switches
it off. An AUR package, which updates with the rest of your system, and a
download for other distros are next.

## Other Linux distros

Until there is a download, Loafer is built from source. The build is made on
Arch Linux; with Chromium's checkout in place ([DEVELOPING.md](DEVELOPING.md)
has the setup), from this repository's folder:

```bash
./scripts/sync.sh && ./scripts/build.sh --release
```

Then `./scripts/install-desktop.sh --out Release` puts it in your app menu,
and `./scripts/package-arch.sh` makes a pacman package for your other
machines. A build takes 3–4 hours the first time. Windows builds come from
the same tree, cross-compiled on Linux, with an installer
([DEVELOPING.md](DEVELOPING.md), "Build for Windows").

## macOS

A macOS version is planned, not built yet: Chromium only builds for macOS on a
Mac. The build scripts already know the Mac target ([macos.md](macos.md)).
