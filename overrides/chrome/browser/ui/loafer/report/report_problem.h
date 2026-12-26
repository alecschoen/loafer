// "Report a problem" and "Suggest an idea" (LOAF-518): the forms for them on
// Loafer's GitHub page, in a new tab. Loafer sends nothing itself: the person
// reads the form, changes it and sends it with their own account.
#ifndef CHROME_BROWSER_UI_LOAFER_REPORT_REPORT_PROBLEM_H_
#define CHROME_BROWSER_UI_LOAFER_REPORT_REPORT_PROBLEM_H_

#include <string>

class BrowserWindowInterface;

namespace loafer::report {

// "Loafer 1.0.1 (a7e7f28) · Chromium 158.0.8127.107", as Settings > About
// shows it.
std::u16string VersionText();

// The form for a problem, its version (VersionText()) and system ("Arch
// Linux, KDE Plasma on Wayland") filled in from the address -- so GitHub has
// those two as the form opens, before it is sent. Nothing else goes in it.
void OpenProblemForm(BrowserWindowInterface* browser);

// The form for an idea, nothing filled in.
void OpenIdeaForm(BrowserWindowInterface* browser);

}  // namespace loafer::report

#endif  // CHROME_BROWSER_UI_LOAFER_REPORT_REPORT_PROBLEM_H_
