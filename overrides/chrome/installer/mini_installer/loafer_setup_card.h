// Loafer (LOAF-512): the installer's card.
//
// mini_installer showed nothing while it unpacked and setup.exe installed:
// a double-click, then a wait of half a minute with no sign of life. This is
// a small card in Loafer's navy, centred on the screen, with the logo,
// "Installing Loafer <version>", a bar and the step's words; at the end,
// what happened and what to do next. It runs on a thread of its own, so the
// install itself is untouched: mini_installer.cc tells it where it is, and
// setup.exe's own progress and result are read where setup writes them for
// an updater (InstallerProgress, InstallerError, HKCU\Software\Loafer).
//
// mini_installer links no C runtime: the card is Win32 and GDI+'s flat API,
// with no allocation beyond the heap's, no static constructors and no
// library calls the CRT would provide.

#ifndef CHROME_INSTALLER_MINI_INSTALLER_LOAFER_SETUP_CARD_H_
#define CHROME_INSTALLER_MINI_INSTALLER_LOAFER_SETUP_CARD_H_

#include <windows.h>

namespace mini_installer {
namespace loafer_card {

// Shows the card, unless |command_line| asks for a silent install
// (--silent: Loafer's own updater, or an administrator).
void Show(HMODULE module, const wchar_t* command_line, bool system_level);

// mini_installer has unpacked setup.exe and the archive and is starting
// setup: setup's results from an earlier run are cleared, and the bar
// follows setup's own progress from here.
void SetupStarting();

// The install is over, with mini_installer's exit code (setup's, when it
// ran): the card shows how it ended.
void Finish(DWORD exit_code);

// Waits until the card is gone: by itself after a first install (Loafer
// opens), or by the person's choice.
void WaitUntilClosed();

}  // namespace loafer_card
}  // namespace mini_installer

#endif  // CHROME_INSTALLER_MINI_INSTALLER_LOAFER_SETUP_CARD_H_
