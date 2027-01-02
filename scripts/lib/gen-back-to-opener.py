#!/usr/bin/env python3
"""Back on a tab opened from a link closes it and shows the tab it came
from (LOAF-184).

  gen-back-to-opener.py <chromium work tree>

The maintainer's rules (2026-09-29): a link opens tab B from tab A; back walks
through B's pages; on B's first page one more back closes B and shows A. It ends
when B is moved to another space or pinned, and can't apply once A is
closed. Every way of going back does it: the sidebar's arrow and menu,
Alt+Left, the mouse's back button, the touchpad's swipe.

Chromium 154 has most of this, off: BackToOpenerController
(chrome/browser/ui/tabs/back_to_opener), which records the opener when a
user's navigation from one tab creates another, and chrome::GoBack /
CanGoBack in browser_commands.cc already use it -- the Back command, so the
sidebar and Alt+Left. Here:

  - features.cc: kBackToOpener on.
  - the controller drops the link when A navigates away from the page it was
    on. The maintainer's rules don't: A is returned to wherever it is now. And two
    small public accessors for Loafer (SpacesService): forget the link --
    a space move or a pin ends it for good -- and the opener itself, for the
    sidebar's tooltip.
  - The mouse's back button and the touchpad's swipe go back inside content
    (WebContentsImpl::HandleMouseEvent, GestureNavSimple), asking only the
    tab's own history. They now also ask the delegate, which for a tab is
    BrowserWebContentsDelegate and answers from the controller. The close is
    posted: both callers go on using the tab after going back.
  - LOAF-345: the swipe's slide (LoaferSwipeNav, gen-swipe-nav.py) shows the
    opener tab underneath, so the delegate also names it.

Also here, as this file's one generator: LOAF-301. A window a page opens
without an opener (noopener, target=_blank) keeps the page's storage when
that isn't the default -- a space's profile's (space_storage.h) -- as a
guest's does. It came up in a new SiteInstance of the default partition,
signed in as the default profile.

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
        sys.exit("usage: gen-back-to-opener.py <chromium_src_root>")
    root = sys.argv[1]

    edit(root + "/chrome/browser/ui/tabs/features.cc",
         "BASE_FEATURE(kBackToOpener, base::FEATURE_DISABLED_BY_DEFAULT);\n",
         "// Loafer (LOAF-184): back on a tab opened from a link returns to its\n"
         "// opener.\n"
         "BASE_FEATURE(kBackToOpener, base::FEATURE_ENABLED_BY_DEFAULT);\n",
         "features: back to opener on")

    ctl = root + "/chrome/browser/ui/tabs/back_to_opener/back_to_opener_controller."
    edit(ctl + "h",
         "  void OnPinnedStateChanged(tabs::TabInterface* tab, bool pinned);\n",
         "  void OnPinnedStateChanged(tabs::TabInterface* tab, bool pinned);\n"
         "\n"
         "  // Loafer (LOAF-184): the tab moved to another space or bound to a\n"
         "  // pin is its own from then on (SpacesService).\n"
         "  void LoaferForgetOpener() { ClearOpenerRelationship(); }\n"
         "  // The tab back returns to, or null (the sidebar's tooltip).\n"
         "  content::WebContents* loafer_opener_web_contents() const {\n"
         "    return opener_web_contents_.get();\n"
         "  }\n",
         "controller: Loafer's accessors")
    edit(ctl + "cc",
         "  GURL current_url = navigation_handle->GetURL();\n"
         "\n"
         "  // Clear relationship if the opener navigated to a different URL.\n",
         "  // Loafer (LOAF-184): the opener moving on to another page keeps the\n"
         "  // link -- back returns to the opener tab wherever it is now. Only\n"
         "  // its closing (WebContentsDestroyed), a space move or a pin ends it.\n"
         "  if (navigation_handle) {\n"
         "    return;\n"
         "  }\n"
         "  GURL current_url = navigation_handle->GetURL();\n"
         "\n"
         "  // Clear relationship if the opener navigated to a different URL.\n",
         "controller: kept when the opener navigates")

    # The delegate's two questions, for content's own back paths.
    d = root + "/content/public/browser/web_contents_delegate."
    edit(d + "h",
         "  virtual bool CanOverscrollContent();\n",
         "  virtual bool CanOverscrollContent();\n"
         "\n"
         "  // Loafer (LOAF-184): |source| has no earlier page but was opened\n"
         "  // from a link in another tab, and back would close it and show that\n"
         "  // one. Asked by the mouse's back button and the touchpad's swipe\n"
         "  // back, which go back here in content, not through the browser's\n"
         "  // Back command. GoBackToOpener() may close |source|: not at once.\n"
         "  virtual bool CanGoBackToOpener(WebContents* source);\n"
         "  virtual void GoBackToOpener(WebContents* source);\n"
         "  // The tab back would show, for the swipe's picture of it (LOAF-345);\n"
         "  // null when back doesn't go to an opener.\n"
         "  virtual WebContents* GetBackToOpenerContents(WebContents* source);\n",
         "delegate: back-to-opener questions")
    edit(d + "cc",
         "bool WebContentsDelegate::CanOverscrollContent() {\n"
         "  return false;\n"
         "}\n",
         "bool WebContentsDelegate::CanOverscrollContent() {\n"
         "  return false;\n"
         "}\n"
         "\n"
         "bool WebContentsDelegate::CanGoBackToOpener(WebContents* source) {\n"
         "  return false;\n"
         "}\n"
         "\n"
         "void WebContentsDelegate::GoBackToOpener(WebContents* source) {}\n"
         "\n"
         "WebContents* WebContentsDelegate::GetBackToOpenerContents(\n"
         "    WebContents* source) {\n"
         "  return nullptr;\n"
         "}\n",
         "delegate: defaults")

    edit(root + "/content/browser/web_contents/web_contents_impl.cc",
         "    if (event.button == blink::WebPointerProperties::Button::kBack &&\n"
         "        outermost->GetController().CanGoBack()) {\n"
         "      outermost->GetController().GoBack();\n"
         "      return true;\n"
         "    } else if (",
         "    if (event.button == blink::WebPointerProperties::Button::kBack &&\n"
         "        outermost->GetController().CanGoBack()) {\n"
         "      outermost->GetController().GoBack();\n"
         "      return true;\n"
         "    } else if (event.button ==\n"
         "                   blink::WebPointerProperties::Button::kBack &&\n"
         "               outermost->GetDelegate() &&\n"
         "               outermost->GetDelegate()->CanGoBackToOpener(outermost)) {\n"
         "      // Loafer (LOAF-184): back to the tab this one came from.\n"
         "      outermost->GetDelegate()->GoBackToOpener(outermost);\n"
         "      return true;\n"
         "    } else if (",
         "mouse back button: back to opener")

    edit(root + "/content/browser/web_contents/web_contents_impl.cc",
         "    } else {\n"
         "      site_instance = SiteInstance::Create(GetBrowserContext());\n"
         "    }\n"
         "  } else {\n"
         "    site_instance = source_site_instance;\n",
         "    } else if (!partition_config.is_default()) {\n"
         "      // Loafer (LOAF-301): a page in a space's profile's storage opens\n"
         "      // its noopener windows in the same storage.\n"
         "      site_instance = SiteInstance::CreateForFixedStoragePartition(\n"
         "          GetBrowserContext(), params.target_url, partition_config);\n"
         "    } else {\n"
         "      site_instance = SiteInstance::Create(GetBrowserContext());\n"
         "    }\n"
         "  } else {\n"
         "    site_instance = source_site_instance;\n",
         "noopener window: keep a space profile's storage")

    g = root + "/content/browser/web_contents/aura/gesture_nav_simple.cc"
    edit(g,
         '#include "content/public/browser/preloading.h"\n',
         '#include "content/public/browser/preloading.h"\n'
         '#include "content/public/browser/web_contents_delegate.h"\n',
         "swipe back: include")
    edit(g,
         "bool ShouldNavigateBack(NavigationController* controller, OverscrollMode mode) {\n"
         "  return mode == (base::i18n::IsRTL() ? OVERSCROLL_WEST : OVERSCROLL_EAST) &&\n"
         "         controller->CanGoBack();\n"
         "}\n",
         "// Loafer (LOAF-184): an earlier page, or the tab this one was opened\n"
         "// from, which back closes this one for.\n"
         "bool CanGoBackOrToOpener(WebContentsImpl* web_contents) {\n"
         "  return web_contents->GetController().CanGoBack() ||\n"
         "         (web_contents->GetDelegate() &&\n"
         "          web_contents->GetDelegate()->CanGoBackToOpener(web_contents));\n"
         "}\n"
         "\n"
         "bool ShouldNavigateBack(WebContentsImpl* web_contents, OverscrollMode mode) {\n"
         "  return mode == (base::i18n::IsRTL() ? OVERSCROLL_WEST : OVERSCROLL_EAST) &&\n"
         "         CanGoBackOrToOpener(web_contents);\n"
         "}\n",
         "swipe back: counts the opener")
    edit(g,
         "  } else if (ShouldNavigateBack(&controller, overscroll_mode)) {\n"
         "    controller.GoBack();\n",
         "  } else if (ShouldNavigateBack(web_contents_, overscroll_mode)) {\n"
         "    if (controller.CanGoBack()) {\n"
         "      controller.GoBack();\n"
         "    } else {\n"
         "      // Loafer (LOAF-184): closes this tab, posted (the delegate's).\n"
         "      web_contents_->GetDelegate()->GoBackToOpener(web_contents_);\n"
         "    }\n",
         "swipe back: goes back to the opener")
    edit(g,
         "      !ShouldNavigateBack(&controller, mode_)) {\n",
         "      !ShouldNavigateBack(web_contents_, mode_)) {\n",
         "swipe back: starts for the opener")
    edit(g,
         "  if (ShouldNavigateBack(&controller, mode_)) {\n",
         "  if (ShouldNavigateBack(web_contents_, mode_)) {\n",
         "swipe back: back likely")

    bwcd = root + "/chrome/browser/ui/browser_web_contents_delegate/browser_web_contents_delegate."
    edit(bwcd + "h",
         "  bool CanOverscrollContent() override;\n",
         "  bool CanOverscrollContent() override;\n"
         "  // Loafer (LOAF-184): the mouse's back button and the swipe.\n"
         "  bool CanGoBackToOpener(content::WebContents* source) override;\n"
         "  void GoBackToOpener(content::WebContents* source) override;\n"
         "  content::WebContents* GetBackToOpenerContents(\n"
         "      content::WebContents* source) override;\n",
         "browser delegate: declarations")
    edit(bwcd + "cc",
         "bool BrowserWebContentsDelegate::CanOverscrollContent() {\n",
         "bool BrowserWebContentsDelegate::CanGoBackToOpener(\n"
         "    content::WebContents* source) {\n"
         "  return back_to_opener::BackToOpenerController::CanGoBackToOpener(source);\n"
         "}\n"
         "\n"
         "void BrowserWebContentsDelegate::GoBackToOpener(\n"
         "    content::WebContents* source) {\n"
         "  // Posted: the caller -- the mouse's back button, the swipe -- goes on\n"
         "  // using |source| after asking, and this closes it.\n"
         "  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(\n"
         "      FROM_HERE, base::BindOnce(\n"
         "                     [](base::WeakPtr<content::WebContents> contents) {\n"
         "                       if (contents) {\n"
         "                         back_to_opener::BackToOpenerController::\n"
         "                             GoBackToOpener(contents.get());\n"
         "                       }\n"
         "                     },\n"
         "                     source->GetWeakPtr()));\n"
         "}\n"
         "\n"
         "content::WebContents* BrowserWebContentsDelegate::GetBackToOpenerContents(\n"
         "    content::WebContents* source) {\n"
         "  if (!back_to_opener::BackToOpenerController::CanGoBackToOpener(source)) {\n"
         "    return nullptr;\n"
         "  }\n"
         "  const back_to_opener::BackToOpenerController* controller =\n"
         "      back_to_opener::BackToOpenerController::From(\n"
         "          tabs::TabInterface::MaybeGetFromContents(source));\n"
         "  return controller ? controller->loafer_opener_web_contents() : nullptr;\n"
         "}\n"
         "\n"
         "bool BrowserWebContentsDelegate::CanOverscrollContent() {\n",
         "browser delegate: answers")
    edit(bwcd + "cc",
         '#include "chrome/browser/ui/tabs/tab_strip_model.h"\n',
         '#include "base/functional/bind.h"\n'
         '#include "base/task/sequenced_task_runner.h"\n'
         '#include "chrome/browser/ui/tabs/back_to_opener/back_to_opener_controller.h"\n'
         '#include "chrome/browser/ui/tabs/tab_strip_model.h"\n',
         "browser delegate: includes")
    # LOAF-217 (here, as this script owns the delegate's edits): a tab asked
    # to come forward -- picture-in-picture's "back to tab", a page's
    # window.focus(), a notification -- in another space brings its space
    # first. The delegate's target can't depend on SpacesService (a cycle),
    # so a plain function pointer that SpacesService sets.
    edit(bwcd + "h",
         "#endif  // CHROME_BROWSER_UI_BROWSER_WEB_CONTENTS_DELEGATE_BROWSER_WEB_CONTENTS_DELEGATE_H_",
         "// Loafer (LOAF-217): called as a tab is asked to come forward\n"
         "// (ActivateContents), before it does: its space comes first. Set by\n"
         "// SpacesService; null otherwise.\n"
         "using LoaferActivateContentsHook =\n"
         "    void (*)(BrowserWindowInterface* browser, content::WebContents* contents);\n"
         "void SetLoaferActivateContentsHook(LoaferActivateContentsHook hook);\n"
         "\n"
         "#endif  // CHROME_BROWSER_UI_BROWSER_WEB_CONTENTS_DELEGATE_BROWSER_WEB_CONTENTS_DELEGATE_H_",
         "browser delegate: activate hook declared")
    edit(bwcd + "cc",
         "void BrowserWebContentsDelegate::ActivateContents(\n"
         "    content::WebContents* contents) {\n"
         "  // A WebContents can ask to activate after it's been removed from the\n"
         "  // TabStripModel. See https://crbug.com/40679349\n"
         "  int index = browser_->GetTabStripModel()->GetIndexOfWebContents(contents);\n"
         "  if (index == TabStripModel::kNoTab) {\n"
         "    return;\n"
         "  }\n",
         "namespace {\n"
         "LoaferActivateContentsHook g_loafer_activate_contents_hook = nullptr;\n"
         "}  // namespace\n"
         "\n"
         "void SetLoaferActivateContentsHook(LoaferActivateContentsHook hook) {\n"
         "  g_loafer_activate_contents_hook = hook;\n"
         "}\n"
         "\n"
         "void BrowserWebContentsDelegate::ActivateContents(\n"
         "    content::WebContents* contents) {\n"
         "  // A WebContents can ask to activate after it's been removed from the\n"
         "  // TabStripModel. See https://crbug.com/40679349\n"
         "  int index = browser_->GetTabStripModel()->GetIndexOfWebContents(contents);\n"
         "  if (index == TabStripModel::kNoTab) {\n"
         "    return;\n"
         "  }\n"
         "  // Loafer (LOAF-217): its space on screen first.\n"
         "  if (g_loafer_activate_contents_hook) {\n"
         "    g_loafer_activate_contents_hook(&browser_.get(), contents);\n"
         "    index = browser_->GetTabStripModel()->GetIndexOfWebContents(contents);\n"
         "    if (index == TabStripModel::kNoTab) {\n"
         "      return;\n"
         "    }\n"
         "  }\n",
         "browser delegate: activate hook called")
    edit(root + "/chrome/browser/ui/browser_web_contents_delegate/BUILD.gn",
         '      "//chrome/browser/ui/location_bar",\n',
         '      "//chrome/browser/ui/location_bar",\n'
         '      "//chrome/browser/ui/tabs/back_to_opener",  # Loafer (LOAF-184)\n',
         "browser delegate: dep")


if __name__ == "__main__":
    main()
