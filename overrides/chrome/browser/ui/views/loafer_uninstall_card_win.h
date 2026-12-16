// Loafer (LOAF-496): the card that asks before Loafer is uninstalled.
//
// Settings > Apps > Loafer > Uninstall runs setup.exe, which starts the
// browser with --uninstall to ask the question (chrome_browser_main_win.cc's
// DoUninstallTasks, ShowUninstallBrowserPrompt). Chromium's answer is a
// small views dialog; Loafer's is this card, in the installer card's look
// (LOAF-512): navy, centred, "Uninstall Loafer?", a line saying the spaces,
// tabs and settings stay, "Also delete them", and Cancel / Uninstall.

#ifndef CHROME_BROWSER_UI_VIEWS_LOAFER_UNINSTALL_CARD_WIN_H_
#define CHROME_BROWSER_UI_VIEWS_LOAFER_UNINSTALL_CARD_WIN_H_

namespace loafer {

// Shows the card and waits for the answer, into |result|:
// content::RESULT_CODE_NORMAL_EXIT to uninstall,
// CHROME_RESULT_CODE_UNINSTALL_DELETE_PROFILE with the box ticked,
// CHROME_RESULT_CODE_UNINSTALL_USER_CANCEL to keep Loafer -- what setup's
// IsChromeActiveOrUserCancelled reads. False if the card couldn't be shown
// (no GDI+, no window): Chromium's own dialog asks instead.
bool ShowUninstallCard(int* result);

}  // namespace loafer

#endif  // CHROME_BROWSER_UI_VIEWS_LOAFER_UNINSTALL_CARD_WIN_H_
