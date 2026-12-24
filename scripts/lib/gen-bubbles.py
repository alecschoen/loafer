#!/usr/bin/env python3
"""Loafer's bubbles: their outline in their own window's colours (LOAF-181),
the command bar's following its window (LOAF-258), and a site's prompts
growing out of their anchor (LOAF-343).

  gen-bubbles.py <chromium work tree>

BubbleBorder caches its border-and-shadow paint flags process-wide, keyed by
the shadow's elevation, its base colour and type -- but the flags also carry
the border's stroke, kColorBubbleBorder. In Chromium that colour hardly
varies; in Loafer every window's bubbles take their space's colours, so the
first bubble drawn fixed the outline of every later one with the same
shadow: the quick start's card kept the first space's blue outline after a
green was picked, and a private window's black command bar wore the last
space's outline.

The cache's key gains the border colour.

The command bar's popup -- the bar and the quick start -- hangs from a rect
over the page, not a view, and stayed where it opened when the window was
resized. WebUIBubbleDialogView keeps that rect in a copy of its own
(bubble_anchor_), which GetAnchorRect() returns, so the base class's
SetAnchorRect() didn't move it: SetBubbleAnchorRect() sets both, and
LoaferCommandBarHost calls it as its window's bounds change.

Extension popups (LOAF-299): Chromium 155 makes them square on purpose --
ExtensionPopup's constructor turns its bubble's rounding off -- so
Proton Pass and the rest looked square beside Loafer's rounded bubbles and
menus. The line goes: the bubble takes their corner radius, and
ExtensionPopup::AddedToWidget, which already clips the extension's page to
the frame's corners, finally has corners to clip to.

An extension popup also keeps its raised priority until its page is on screen
(LOAF-575), not just until its bubble is: kPMWithheldFromViewVoter, turned on
in gen-memory.py, covers only the load up to onload.

A site's prompts grow out of where they point (LOAF-343): a permission
prompt's widget -- Widevine's and an extension's asking for the site among
them -- is handed to loafer::motion::AnimatePrompt as it's made, before it
shows (extension dialogs are, in gen-shell.py's ShowLoaferDialog). It grows
from its anchor and fades out once closed, Chromium's own drop on the bubble
switched off (shell/prompt_motion.h).

The command bar's Esc (LOAF-347): a WebUI bubble closes on Esc before its
page sees the key (esc_closes_ui, fixed when the wrapper is made), so a real
Esc in the bar always closed it -- never taking a site search's pill off or
stepping out of @tabs, as its page does first. The setting becomes settable,
and the bar's host turns it off; the page decides, and closes the bar itself
when there's nothing to step back from. A page that's hung still closes on
Esc.

Quitting with an off-the-record profile open (a private window, or a
DevTools browser context) crashed now and then (158 upgrade, LOAF-457):
the profile's destruction resets every WebUIContentsWrapper's page first
(OnProfileWillBeDestroyed), its browsers close after, and a bubble still
showing -- the command bar over an empty window -- called WasHidden() on the
page that was gone. ClearContentsWrapper skips it then.

Shown without the focus (LOAF-479): Windows activates a widget inside
Widget::Show(), and refuses when Loafer isn't the foreground app; a bubble
that closes on deactivation -- the command bar -- then closes inside Show(),
its page taken out of its WebView, and ShowUI() focused the page that was
gone. It checks again after Show(). Linux activates later, so never hit it.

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
        sys.exit("usage: gen-bubbles.py <chromium_src_root>")
    root = sys.argv[1]
    edit(root + "/ui/views/bubble/bubble_border.cc",
         "  static base::NoDestructor<std::map<ShadowCacheKey, cc::PaintFlags>> flag_map;\n"
         "  ShadowCacheKey key(elevation.value_or(-1),\n"
         "                     color_provider->GetColor(ui::kColorShadowBase),\n"
         "                     shadow_type);\n",
         "  // Loafer (LOAF-181): keyed by the border's colour too, which the flags\n"
         "  // carry -- each Loafer window's bubbles have their space's.\n"
         "  using BorderFlagsKey =\n"
         "      std::tuple<int, SkColor, BubbleBorder::Shadow, SkColor>;\n"
         "  static base::NoDestructor<std::map<BorderFlagsKey, cc::PaintFlags>> flag_map;\n"
         "  BorderFlagsKey key(elevation.value_or(-1),\n"
         "                     color_provider->GetColor(ui::kColorShadowBase),\n"
         "                     shadow_type,\n"
         "                     color_provider->GetColor(ui::kColorBubbleBorder));\n",
         "bubble_border.cc: the border's colour in the flags' key")
    edit(root + "/chrome/browser/ui/views/bubble/webui_bubble_dialog_view.h",
         "  gfx::Rect GetAnchorRect() const override;\n",
         "  gfx::Rect GetAnchorRect() const override;\n"
         "  // Loafer (LOAF-258): a bubble hanging from a rect moves to |rect| --\n"
         "  // the command bar, its window resized. GetAnchorRect() returns this\n"
         "  // class's own copy, which SetAnchorRect() alone leaves as it was.\n"
         "  void SetBubbleAnchorRect(const gfx::Rect& rect) {\n"
         "    bubble_anchor_ = rect;\n"
         "    SetAnchorRect(rect);\n"
         "  }\n",
         "webui_bubble_dialog_view.h: a rect-anchored bubble can move")

    edit(root + "/chrome/browser/ui/views/extensions/extension_popup.cc",
         "  SetButtons(static_cast<int>(ui::mojom::DialogButton::kNone));\n"
         "  set_use_round_corners(false);\n",
         "  SetButtons(static_cast<int>(ui::mojom::DialogButton::kNone));\n"
         "  // Loafer (LOAF-299): rounded as Loafer's other bubbles; AddedToWidget\n"
         "  // clips the extension's page to the corners.\n",
         "extension_popup.cc: rounded corners")

    # Loafer (LOAF-575): an extension's popup keeps its priority until its
    # page is on screen. Chromium marks the page as held back (its priority up)
    # while it loads, and drops the mark as the bubble is shown, at onload; but
    # the view inside is shown only once the page stops loading. In between
    # the page counted as hidden, at Windows' lowest priority, and a busy tab
    # could keep it there for five seconds: no popup.
    popup = root + "/chrome/browser/ui/views/extensions/extension_popup"
    edit(popup + ".h",
         "  void DocumentOnLoadCompletedInPrimaryMainFrame() override;\n",
         "  void DocumentOnLoadCompletedInPrimaryMainFrame() override;\n"
         "  void DidStopLoading() override;\n",
         "extension_popup.h: when the page stops loading")
    edit(popup + ".cc",
         "  // Show when the content finishes loading and its width is computed.\n"
         "  ShowBubble();\n"
         "  Observe(nullptr);\n"
         "}\n",
         "  // Show when the content finishes loading and its width is computed.\n"
         "  ShowBubble();\n"
         "  // Loafer (LOAF-575): still held back until DidStopLoading().\n"
         "  if (!withheld_from_view_) {\n"
         "    Observe(nullptr);\n"
         "  }\n"
         "}\n"
         "\n"
         "// Loafer (LOAF-575): `host_`, observing since before this, has shown\n"
         "// `extension_view_` by now: the page's visibility keeps its priority up.\n"
         "void ExtensionPopup::DidStopLoading() {\n"
         "  if (!GetWidget()->IsVisible()) {\n"
         "    return;  // Not shown yet: onload shows it.\n"
         "  }\n"
         "  withheld_from_view_.reset();\n"
         "  Observe(nullptr);\n"
         "}\n",
         "extension_popup.cc: held back until the page stops loading")
    edit(popup + ".cc",
         "  GetWidget()->Show();\n"
         "  withheld_from_view_.reset();\n",
         "  GetWidget()->Show();\n"
         "  // Loafer (LOAF-575): `extension_view_` is hidden until the page stops\n"
         "  // loading, and a hidden page gets background priority.\n"
         "  if (host_->has_loaded_once()) {\n"
         "    withheld_from_view_.reset();\n"
         "  }\n",
         "extension_popup.cc: the bubble shown isn't the page shown")

    ppb = root + "/chrome/browser/ui/views/permissions/permission_prompt_bubble_base_view.cc"
    edit(ppb,
         '#include "chrome/browser/ui/views/chrome_widget_sublevel.h"\n',
         '#include "chrome/browser/ui/loafer/shell/prompt_motion.h"\n'
         '#include "chrome/browser/ui/views/chrome_widget_sublevel.h"\n',
         "permission_prompt_bubble_base_view.cc: prompt motion include")
    edit(ppb,
         "  widget->SetZOrderSublevel(ChromeWidgetSublevel::kSublevelSecurity);\n"
         "}\n",
         "  widget->SetZOrderSublevel(ChromeWidgetSublevel::kSublevelSecurity);\n"
         "  // Loafer (LOAF-343): grows out of its anchor, and fades out closed.\n"
         "  loafer::motion::AnimatePrompt(widget);\n"
         "}\n",
         "permission_prompt_bubble_base_view.cc: a prompt grows and fades")

    wrapper = root + "/chrome/browser/ui/webui/top_chrome/webui_contents_wrapper"
    edit(wrapper + ".h",
         "  ~WebUIContentsWrapper() override;\n",
         "  ~WebUIContentsWrapper() override;\n"
         "\n"
         "  // Loafer (LOAF-347): whether Esc closes the UI before its page sees\n"
         "  // the key. The command bar's page steps back first -- a pill, a\n"
         "  // scope -- and closes itself; a hung page still closes on Esc.\n"
         "  void set_esc_closes_ui(bool closes) { esc_closes_ui_ = closes; }\n",
         "webui_contents_wrapper.h: Esc's closing settable")
    edit(wrapper + ".h",
         "  const bool esc_closes_ui_;\n",
         "  bool esc_closes_ui_;\n",
         "webui_contents_wrapper.h: Esc's closing not const")
    edit(wrapper + ".cc",
         "    if (esc_closes_ui_) {\n"
         "      host_->CloseUI();\n",
         "    // Loafer (LOAF-347): a page that takes Esc itself still closes on\n"
         "    // it when it's hung.\n"
         "    content::RenderFrameHost* frame = source->GetPrimaryMainFrame();\n"
         "    if (esc_closes_ui_ ||\n"
         "        (frame && frame->GetRenderWidgetHost()->IsCurrentlyUnresponsive())) {\n"
         "      host_->CloseUI();\n",
         "webui_contents_wrapper.cc: Esc to a page that takes it, unless it's hung")
    edit(wrapper + ".cc",
         "#include \"content/public/browser/render_frame_host.h\"\n",
         "#include \"content/public/browser/render_frame_host.h\"\n"
         "#include \"content/public/browser/render_widget_host.h\"\n",
         "webui_contents_wrapper.cc: render_widget_host.h")
    edit(root + "/chrome/browser/ui/views/bubble/webui_bubble_dialog_view.cc",
         "  web_view_->SetWebContents(nullptr);\n"
         "  contents_wrapper_->web_contents()->WasHidden();\n",
         "  web_view_->SetWebContents(nullptr);\n"
         "  // Loafer: an off-the-record profile going away resets its wrappers'\n"
         "  // pages (OnProfileWillBeDestroyed) before its browsers close, and\n"
         "  // a bubble still up there -- the command bar over an empty window --\n"
         "  // had no page left to hide: a crash at quit.\n"
         "  if (content::WebContents* contents = contents_wrapper_->web_contents()) {\n"
         "    contents->WasHidden();\n"
         "  }\n",
         "webui_bubble_dialog_view.cc: no page to hide once its profile went")
    # Shown without the focus (LOAF-479): Windows activates a widget inside
    # Show(), refuses it when Loafer isn't in front, and the bubble -- closing
    # on deactivation -- has lost its page by the time Show() returns.
    edit(root + "/chrome/browser/ui/views/bubble/webui_bubble_dialog_view.cc",
         "  GetWidget()->Show();\n"
         "  web_view_->GetWebContents()->Focus();\n",
         "  GetWidget()->Show();\n"
         "  // Loafer (LOAF-479): on Windows Show() activates at once, and a\n"
         "  // bubble refused the focus closes inside it, its page gone.\n"
         "  if (!contents_wrapper_ || !web_view_->web_contents() ||\n"
         "      GetWidget()->IsClosed()) {\n"
         "    return;\n"
         "  }\n"
         "  web_view_->GetWebContents()->Focus();\n",
         "webui_bubble_dialog_view.cc: ShowUI after a close inside Show()")


if __name__ == "__main__":
    main()
