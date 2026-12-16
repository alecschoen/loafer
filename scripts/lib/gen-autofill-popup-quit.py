#!/usr/bin/env python3
"""Quitting with an autofill drop-down open no longer crashes (LOAF-254).

  gen-autofill-popup-quit.py <chromium work tree>

A Chromium bug, with or without Loafer's shell: a page's datalist or
autofill drop-down is open and the browser closes synchronously -- DevTools'
Browser.close, a relaunch or restart. The popup's DoHide() stops observing
the browser widget but keeps |parent_widget_|, then asks its own widget to
close, which happens later; in the same task the browser widget is freed,
and the popup, no longer observing, never hears it. Widget::CloseAllWidgets()
then destroys the popup, and ~PopupBaseView's RemoveWidgetObservers() calls
RemoveObserver() on the freed widget: SIGSEGV in Release, the dangling-
pointer check in Dev. Found by verify-autofill-popup.mjs, confirmed under
gdb.

The fix is upstream's own, from an unmerged change that makes it in passing
(crrev.com/c/8465585): forget the parent once its observer is removed. Every
later use of |parent_widget_| checks it, or runs only while observing. When
upstream lands it, this anchor is gone and this script errors: drop it then.

Every edit is anchored on the post-ungoogled text; a missing anchor is an
error, not a silent skip.
"""
import sys


def edit(path, old, new, what, count=1):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != count:
        sys.exit("error: anchor for %s found %d times in %s (want %d)"
                 % (what, src.count(old), path, count))
    open(path, "w", encoding="utf-8").write(src.replace(old, new))
    print("   %s: done" % what)


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-autofill-popup-quit.py <chromium_src_root>")
    root = sys.argv[1]
    edit(root + "/chrome/browser/ui/views/autofill/popup/popup_base_view.cc",
         "void PopupBaseView::RemoveWidgetObservers() {\n"
         "  if (parent_widget_) {\n"
         "    parent_widget_->RemoveObserver(this);\n"
         "  }\n",
         "void PopupBaseView::RemoveWidgetObservers() {\n"
         "  if (parent_widget_) {\n"
         "    parent_widget_->RemoveObserver(this);\n"
         "    // Loafer (LOAF-254): no longer observed, it may be freed unseen, as\n"
         "    // a synchronous quit frees the browser widget after DoHide().\n"
         "    parent_widget_ = nullptr;\n"
         "  }\n",
         "popup_base_view.cc: the parent forgotten with its observer")


if __name__ == "__main__":
    main()
