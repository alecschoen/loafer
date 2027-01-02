#!/usr/bin/env python3
"""Picture-in-picture for a playing video when you switch away (LOAF-116).

  gen-pip.py <chromium work tree>

Chromium has it all in AutoPictureInPictureTabHelper, but only for sites
that ask (a Media Session "enterpictureinpicture" handler, which almost
none has), behind a permission that asks first and wants a history of
watching on the site. The maintainer's decisions (2026-09-24, 2026-09-28): on by
default for any playing, audible video, on a switch of tab or space; also
when Loafer is minimised or covered, but only if asked for; both switches
in Settings > Appearance (gen-shell.py, the prefs in shell_prefs.cc).

  - runtime_enabled_features.json5: BrowserInitiatedAutomaticPictureInPicture
    stable -- any playing video, not only a site's own handler.
  - content_settings_registry.cc: the permission's default Allow, so no
    prompt and no engagement history; per-site exceptions still work, in
    Chromium's Site settings.
  - The default Allow is for a video. A site can also answer the switch with
    a window of its own making (document picture-in-picture: any page, on
    top of everything), and that asks first, as Chromium does by default
    (own_window_asks, LOAF-673).
  - media_switches.cc: kAutoPictureInPictureOnWindowOccluded on, only so
    the tab helper watches the window at all; the pref decides.
  - auto_picture_in_picture_tab_helper.cc: nothing pops out for a tab on
    its way back to the window showing its picture (LOAF-386, LOAF-388);
    nothing pops out while
    loafer.pip_on_tab_switch is off; nothing on the window being covered
    while loafer.pip_when_covered is off. Read as each moment comes, so a
    switch applies at once, open tabs included.

The window itself (2026-09-28): rounded corners, the controls bigger
and on neutral dark glass (window_look), and on Wayland a resize keeps the
video's shape (linux/gen-pip.py, patches/30-linux). Staying on top under KDE is LOAF-178.

Prompts with a popped-out video open (LOAF-297): permission prompts and
the extension install dialog ignore clicks while a picture-in-picture
window overlaps them. On Wayland every top-level window's origin is 0,0,
so any open video "overlapped" the prompts near the top left -- all of
Loafer's -- wherever it really was (occlusion_where_positions_unknown).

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


def own_window_asks(root):
    """LOAF-673: a window a site draws itself asks before it stays."""
    pip = root + "/chrome/browser/picture_in_picture/"
    edit(pip + "picture_in_picture_window_manager.cc",
         "      base::BindOnce(&PictureInPictureWindowManager::ExitPictureInPictureSoon),\n"
         "      anchor_view, arrow);\n",
         "      base::BindOnce(&PictureInPictureWindowManager::ExitPictureInPictureSoon),\n"
         "      anchor_view, arrow,\n"
         "      /*loafer_own_window=*/GetChildWebContents() != nullptr);\n",
         "auto PiP: whose window it is")
    params = ("                                      views::View* anchor_view,\n"
              "                                      views::BubbleBorder::Arrow arrow);\n")
    edit(pip + "auto_picture_in_picture_tab_helper.h", params,
         params.replace("arrow);\n",
                        "arrow,\n"
                        "                                      bool loafer_own_window = false);\n"),
         "auto PiP: the tab helper's parameter")
    edit(pip + "auto_picture_in_picture_tab_helper.cc",
         "    base::OnceClosure close_pip_cb,\n"
         "    views::View* anchor_view,\n"
         "    views::BubbleBorder::Arrow arrow) {\n",
         "    base::OnceClosure close_pip_cb,\n"
         "    views::View* anchor_view,\n"
         "    views::BubbleBorder::Arrow arrow,\n"
         "    bool loafer_own_window) {\n",
         "auto PiP: the tab helper takes it")
    edit(pip + "auto_picture_in_picture_tab_helper.cc",
         "      std::move(close_pip_cb), auto_pip_trigger_reason_, GetUkmSourceId(),\n"
         "      anchor_view, arrow);\n",
         "      std::move(close_pip_cb), auto_pip_trigger_reason_, GetUkmSourceId(),\n"
         "      anchor_view, arrow, loafer_own_window);\n",
         "auto PiP: and hands it on")
    helper = pip + "auto_pip_setting_helper."
    edit(helper + "h",
         "      views::View* anchor_view,\n"
         "      views::BubbleBorder::Arrow arrow);\n",
         "      views::View* anchor_view,\n"
         "      views::BubbleBorder::Arrow arrow,\n"
         "      bool loafer_own_window = false);\n",
         "auto PiP: the question's parameter")
    edit(helper + "cc",
         "    views::View* anchor_view,\n"
         "    views::BubbleBorder::Arrow arrow) {\n"
         "  switch (GetEffectiveContentSetting()) {\n",
         "    views::View* anchor_view,\n"
         "    views::BubbleBorder::Arrow arrow,\n"
         "    bool loafer_own_window) {\n"
         "  ContentSetting setting = GetEffectiveContentSetting();\n"
         "  // Loafer (LOAF-673): the default Allow (LOAF-116) is for a video. A\n"
         "  // window the site draws itself can look like anything, so it asks,\n"
         "  // unless the person has answered for this site before.\n"
         "  if (loafer_own_window && setting == CONTENT_SETTING_ALLOW) {\n"
         "    content_settings::SettingInfo info;\n"
         "    settings_map_->GetContentSetting(\n"
         "        origin_, GURL(), ContentSettingsType::AUTO_PICTURE_IN_PICTURE, &info);\n"
         "    if (info.primary_pattern == ContentSettingsPattern::Wildcard()) {\n"
         "      setting = auto_blocker_ &&\n"
         "                        auto_blocker_->IsEmbargoed(\n"
         "                            origin_,\n"
         "                            ContentSettingsType::AUTO_PICTURE_IN_PICTURE)\n"
         "                    ? CONTENT_SETTING_BLOCK\n"
         "                    : CONTENT_SETTING_ASK;\n"
         "    }\n"
         "  }\n"
         "  switch (setting) {\n",
         "auto PiP: a site's own window asks")


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-pip.py <chromium_src_root>")
    root = sys.argv[1]

    edit(root + "/third_party/blink/renderer/platform/runtime_enabled_features.json5",
         '      name: "BrowserInitiatedAutomaticPictureInPicture",\n'
         '      public: true,\n'
         '      status: "experimental",\n',
         '      name: "BrowserInitiatedAutomaticPictureInPicture",\n'
         '      public: true,\n'
         '      // Loafer (LOAF-116): any playing video pops out on a switch.\n'
         '      status: "stable",\n',
         "blink features: browser-initiated auto PiP on")

    edit(root + "/components/content_settings/core/browser/content_settings_registry.cc",
         '  Register(ContentSettingsType::AUTO_PICTURE_IN_PICTURE,\n'
         '           "auto-picture-in-picture", CONTENT_SETTING_ASK,\n',
         '  // Loafer (LOAF-116): allowed unless a site is set otherwise -- no\n'
         '  // prompt, no watching history wanted; Settings > Appearance switches\n'
         '  // it all off.\n'
         '  Register(ContentSettingsType::AUTO_PICTURE_IN_PICTURE,\n'
         '           "auto-picture-in-picture", CONTENT_SETTING_ALLOW,\n',
         "content settings: auto PiP allowed")

    edit(root + "/media/base/media_switches.cc",
         "BASE_FEATURE(kAutoPictureInPictureOnWindowOccluded,\n"
         "             base::FEATURE_DISABLED_BY_DEFAULT);\n",
         "// Loafer (LOAF-116): on, so the window is watched; whether its being\n"
         "// covered pops a video out is the profile's loafer.pip_when_covered.\n"
         "BASE_FEATURE(kAutoPictureInPictureOnWindowOccluded,\n"
         "             base::FEATURE_ENABLED_BY_DEFAULT);\n",
         "media: occlusion watched")

    tab = root + "/chrome/browser/picture_in_picture/auto_picture_in_picture_tab_helper.cc"
    edit(tab,
         '#include "chrome/browser/profiles/profile.h"\n',
         '#include "chrome/browser/profiles/profile.h"\n'
         '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
         '#include "chrome/browser/ui/loafer/spaces/spaces_service.h"\n'
         '#include "components/prefs/pref_service.h"\n',
         "auto PiP: includes")
    # LOAF-388: a borrowed tab switched away from in the window it went to is
    # on its way back to the window showing its picture, to be shown there
    # (LOAF-386). Popping it out on the way raced that: the page entered
    # picture-in-picture after the tab was home and on screen, the helper had
    # lost track of it, and it stayed out for good.
    edit(tab,
         "      active_tab_helper->OnTabBecameActive();\n"
         "    }\n"
         "\n"
         "    MaybeEnterAutoPictureInPicture();\n"
         "    MaybeScheduleAsyncTasks();\n",
         "      active_tab_helper->OnTabBecameActive();\n"
         "    }\n"
         "\n"
         "#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-426)\n"
         "    // Loafer (LOAF-388): not a tab on its way back to the window showing\n"
         "    // its picture (LOAF-386) -- it's about to be shown there.\n"
         "    if (loafer::SpacesService::IsGoingHome(web_contents())) {\n"
         "      return;\n"
         "    }\n"
         "#endif\n"
         "    MaybeEnterAutoPictureInPicture();\n"
         "    MaybeScheduleAsyncTasks();\n",
         "auto PiP: not a tab going home")
    edit(tab,
         "bool AutoPictureInPictureTabHelper::IsEligibleForAutoPictureInPicture(\n"
         "    bool should_record_blocking_metrics) {\n",
         "bool AutoPictureInPictureTabHelper::IsEligibleForAutoPictureInPicture(\n"
         "    bool should_record_blocking_metrics) {\n"
         "#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-426)\n"
         "  // Loafer (LOAF-116): Settings > Appearance, \"Pop out playing videos\".\n"
         "  if (!Profile::FromBrowserContext(web_contents()->GetBrowserContext())\n"
         "           ->GetPrefs()\n"
         "           ->GetBoolean(loafer::shell::kPipOnTabSwitchPref)) {\n"
         "    return false;\n"
         "  }\n"
         "#endif\n",
         "auto PiP: the switch")
    edit(tab,
         "    case OcclusionState::kOccluded:\n"
         "      if (!is_in_picture_in_picture_) {\n",
         "    case OcclusionState::kOccluded:\n"
         "#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-426)\n"
         "      // Loafer (LOAF-116): only when asked for, in Settings > Appearance.\n"
         "      if (!Profile::FromBrowserContext(web_contents()->GetBrowserContext())\n"
         "               ->GetPrefs()\n"
         "               ->GetBoolean(loafer::shell::kPipWhenCoveredPref)) {\n"
         "        break;\n"
         "      }\n"
         "#endif\n"
         "      if (!is_in_picture_in_picture_) {\n",
         "auto PiP: covered, when asked for")

    own_window_asks(root)
    window_look(root)
    occlusion_where_positions_unknown(root)


GLASS = "kLoaferPipGlass"


def window_look(root):
    """The window itself (LOAF-116, 2026-09-28): rounded corners at the
    page's radius, and the controls on neutral dark glass -- translucent
    round pills, bigger: 40 px buttons with 24 px icons, a 56 px play/pause,
    32 px pills along the top, the site's name on one too. The previous and
    next track buttons join the middle row, so the bottom is the progress
    bar over one row: the time left, mute and captions right. The minimum
    size grows from 284x160 to 320x180 to hold them."""
    ov = root + "/chrome/browser/ui/views/overlay/"

    edit(ov + "constants.h",
         "inline constexpr int kPipWindowIconPadding = 4;\n"
         "\n"
         "inline constexpr int kCenterButtonSize = 48;\n",
         "// Loafer (LOAF-116): 40 px buttons with 24 px icons, a 56 px center.\n"
         "inline constexpr int kPipWindowIconPadding = 8;\n"
         "\n"
         "inline constexpr int kCenterButtonSize = 56;\n"
         "\n"
         "// Loafer (LOAF-116): the controls' pills, neutral dark glass over the\n"
         "// video.\n"
         "inline constexpr SkColor " + GLASS + " = SkColorSetARGB(0x8C, 0x1C, 0x1C, 0x1E);\n",
         "overlay: bigger buttons, the glass colour")
    edit(ov + "constants.h",
         "#define CHROME_BROWSER_UI_VIEWS_OVERLAY_CONSTANTS_H_\n",
         "#define CHROME_BROWSER_UI_VIEWS_OVERLAY_CONSTANTS_H_\n"
         "\n"
         "#include \"third_party/skia/include/core/SkColor.h\"\n",
         "overlay: constants include")

    # Every button stands on a round glass pill; the hover and press
    # highlight is drawn above it, not hidden under it.
    button = ov + "overlay_window_image_button.cc"
    edit(button,
         '#include "chrome/browser/ui/color/chrome_color_id.h"\n',
         '#include "chrome/browser/ui/color/chrome_color_id.h"\n'
         '#include "chrome/browser/ui/views/overlay/constants.h"\n'
         '#include "ui/views/background.h"\n',
         "overlay buttons: includes")
    edit(button,
         "  SetInstallFocusRingOnFocus(true);\n",
         "  SetInstallFocusRingOnFocus(true);\n"
         "\n"
         "  // Loafer (LOAF-116): a round glass pill, whatever the size (the\n"
         "  // radius is cut to half of it), the highlight above it.\n"
         "  SetBackground(views::CreateRoundedRectBackground(" + GLASS + ", 999));\n"
         "  views::InkDrop::Get(this)->SetLayerRegion(views::LayerRegion::kAbove);\n",
         "overlay buttons: glass pill")

    play = ov + "playback_image_button.cc"
    edit(play,
         "constexpr int kPlaybackButtonIconSize = 24;\n",
         "constexpr int kPlaybackButtonIconSize = 28;  // Loafer (LOAF-116)\n",
         "play/pause: icon size")
    edit(play,
         "      ui::kColorSysOnSecondaryContainer, kPlaybackButtonIconSize);\n",
         "      kColorPipWindowForeground, kPlaybackButtonIconSize);\n",
         "play/pause: play icon white")
    # M155 draws both backgrounds with CreatePillBackground.
    edit(play,
         "  SetBackground(views::CreatePillBackground(ui::kColorSysSecondaryContainer));\n",
         "  // Loafer (LOAF-116): glass, as the other buttons.\n"
         "  SetBackground(views::CreatePillBackground(" + GLASS + "));\n",
         "play/pause: play background")
    edit(play,
         "  SetBackground(\n"
         "      views::CreatePillBackground(SkColorSetARGB(0x33, 0xFF, 0xFF, 0xFF)));\n",
         "  SetBackground(views::CreatePillBackground(" + GLASS + "));\n",
         "play/pause: pause background")

    # The top row, from the right: close, back to the tab, minimise -- 32 px
    # pills 8 px from the edges, 4 px apart.
    for name, cls, old, new in (
        ("close_image_button.cc", "close",
         "constexpr int kCloseButtonTopMargin = 5;\n"
         "constexpr int kCloseButtonMargin = 4;\n"
         "constexpr int kCloseButtonSize = 24;\n"
         "constexpr int kCloseButtonIconSize = 16;\n",
         "// Loafer (LOAF-116): a 32 px pill, 8 px from the edges.\n"
         "constexpr int kCloseButtonTopMargin = 8;\n"
         "constexpr int kCloseButtonMargin = 8;\n"
         "constexpr int kCloseButtonSize = 32;\n"
         "constexpr int kCloseButtonIconSize = 20;\n"),
        ("back_to_tab_button.cc", "back to tab",
         "constexpr int kBackToTabButtonVerticalMargin = 5;\n"
         "constexpr int kBackToTabButtonHorizontalMargin = 28;\n"
         "constexpr int kBackToTabButtonSize = 24;\n"
         "constexpr int kBackToTabButtonIconSize = 16;\n",
         "// Loafer (LOAF-116): a 32 px pill, left of close's.\n"
         "constexpr int kBackToTabButtonVerticalMargin = 8;\n"
         "constexpr int kBackToTabButtonHorizontalMargin = 44;\n"
         "constexpr int kBackToTabButtonSize = 32;\n"
         "constexpr int kBackToTabButtonIconSize = 20;\n"),
        ("minimize_button.cc", "minimise",
         "constexpr int kMinimizeButtonVerticalMargin = 5;\n"
         "constexpr int kMinimizeButtonHorizontalMargin = 52;\n"
         "constexpr int kMinimizeButtonSize = 24;\n"
         "constexpr int kMinimizeButtonIconSize = 16;\n",
         "// Loafer (LOAF-116): a 32 px pill, left of back to the tab.\n"
         "constexpr int kMinimizeButtonVerticalMargin = 8;\n"
         "constexpr int kMinimizeButtonHorizontalMargin = 80;\n"
         "constexpr int kMinimizeButtonSize = 32;\n"
         "constexpr int kMinimizeButtonIconSize = 20;\n")):
        edit(ov + name, old, new, "top row: " + cls)

    win = ov + "video_overlay_window_views.cc"
    edit(win,
         "#include <memory>\n",
         "#include <algorithm>\n"
         "#include <memory>\n",
         "overlay window: algorithm")
    edit(win,
         '#include "base/check.h"\n',
         '#include "base/check.h"\n'
         '#include "base/command_line.h"\n',
         "overlay window: command line")
    edit(win,
         '#include "ui/gfx/geometry/resize_utils.h"\n',
         '#include "ui/gfx/geometry/resize_utils.h"\n'
         '#include "ui/gfx/geometry/rounded_corners_f.h"\n',
         "overlay window: includes")
    edit(win,
         "constexpr gfx::Size kMinWindowSize(284, 160);\n",
         "// Loafer (LOAF-116): 320x180, to hold the bigger controls.\n"
         "constexpr gfx::Size kMinWindowSize(320, 180);\n",
         "overlay window: minimum size")
    # No captions button (LOAF-188, 2026-09-29): Live Caption runs on
    # SODA, Google's speech model, which Loafer never downloads, so the
    # button did nothing. The mute button takes its slot, the bottom row's
    # rightmost.
    edit(win,
         "  live_caption_button->SetIsLiveCaptionDialogOpen(false);\n",
         "  live_caption_button->SetIsLiveCaptionDialogOpen(false);\n"
         "  live_caption_button->SetVisible(false);  // Loafer (LOAF-188)\n",
         "overlay window: no captions button")
    edit(win,
         "    toggle_mute_button_->SetPosition(\n"
         "        {live_caption_button_bounds.x() - kActionButtonSize.width() - 4,\n"
         "         live_caption_button_bounds.y()});\n",
         "    // Loafer (LOAF-188): in the captions button's slot, which is empty.\n"
         "    toggle_mute_button_->SetPosition(\n"
         "        {live_caption_button_bounds.x(), live_caption_button_bounds.y()});\n",
         "overlay window: mute in the captions slot")

    # No SODA at startup either (LOAF-188). The old button registered the
    # speech pack, and SodaInstaller::Init installs SODA every startup while
    # it was "used recently" -- 30 days -- asking the component updater for a
    # Google download that never comes. Unless Live Caption's feature is on
    # (never, in Loafer), it only tidies up and returns.
    edit(root + "/components/soda/soda_installer.cc",
         "  MaybeUninstallSoda(profile_prefs, global_prefs);\n",
         "  MaybeUninstallSoda(profile_prefs, global_prefs);\n"
         "\n"
         "  // Loafer (LOAF-188): SODA is Google's download, which Loafer never\n"
         "  // makes; nothing registers or installs it unless Live Caption's\n"
         "  // feature is turned on.\n"
         "  if (!base::FeatureList::IsEnabled(media::kLiveCaption)) {\n"
         "    return;\n"
         "  }\n",
         "soda installer: nothing at startup")

    # The pointer leaving the window hides the controls at once (LOAF-182).
    # Upstream checks the exit's point is outside the window first -- on
    # Windows an exit comes when the pointer moves onto the controls -- but
    # Wayland's leave carries no position: Chromium gives the exit the last
    # one, inside, and the controls waited for the timer. Found by
    # verify-pip-resize.mjs's real pointer on KWin.
    edit(win,
         "      const bool should_update_control_visibility =\n"
         "          !GetWindowBackgroundView()->bounds().Contains(event->location()) &&\n",
         "      const bool should_update_control_visibility =\n"
         "#if BUILDFLAG(IS_WIN)\n"
         "          !GetWindowBackgroundView()->bounds().Contains(event->location()) &&\n"
         "#endif\n",
         "overlay window: leaving hides the controls")
    # The controls go 1 s after the pointer's last move, not 2.5 s (LOAF-182,
    # 2026-09-29): hide_controls_timer_ restarts on every mouse event.
    edit(win,
         "      hide_controls_timer_(\n"
         "          FROM_HERE,\n"
         "          base::Milliseconds(2500),\n",
         "      hide_controls_timer_(\n"
         "          FROM_HERE,\n"
         "          base::Milliseconds(1000),  // Loafer (LOAF-182)\n",
         "overlay window: controls hide after 1 s")
    edit(win,
         "constexpr gfx::Size kActionButtonSize(28, 28);\n",
         "constexpr gfx::Size kActionButtonSize(40, 40);  // Loafer (LOAF-116)\n",
         "overlay window: action buttons 40 px")
    edit(win,
         "  auto title_view = std::make_unique<views::View>();\n",
         "  auto title_view = std::make_unique<views::View>();\n"
         "  // Loafer (LOAF-116): the favicon and the site on a glass pill.\n"
         "  title_view->SetBackground(views::CreateRoundedRectBackground(" + GLASS + ", 16));\n",
         "overlay window: title pill")
    edit(win,
         "      std::u16string(), views::style::CONTEXT_LABEL, views::style::STYLE_BODY_4,\n"
         "      gfx::DirectionalityMode::DIRECTIONALITY_AS_URL);\n",
         "      std::u16string(), views::style::CONTEXT_LABEL,\n"
         "      views::style::STYLE_BODY_3_MEDIUM,  // Loafer (LOAF-116)\n"
         "      gfx::DirectionalityMode::DIRECTIONALITY_AS_URL);\n",
         "overlay window: site name type")
    edit(win,
         "          /*playing_foreground_color_id=*/ui::kColorSysPrimary,\n",
         "          // Loafer (LOAF-116): white, not the theme's blue.\n"
         "          /*playing_foreground_color_id=*/kColorPipWindowForeground,\n",
         "overlay window: progress bar white")
    edit(win,
         "  origin_->SetText(source_title);\n",
         "  origin_->SetText(source_title);\n"
         "  // Loafer (LOAF-116): the title's pill is as wide as the name.\n"
         "  OnUpdateControlsBounds();\n",
         "overlay window: pill follows the name")
    edit(win,
         '  GetRootView()->layer()->SetName("VideoOverlayWindowViews:RootView");\n'
         "  GetRootView()->layer()->SetMasksToBounds(true);\n",
         '  GetRootView()->layer()->SetName("VideoOverlayWindowViews:RootView");\n'
         "  GetRootView()->layer()->SetMasksToBounds(true);\n"
         "  // Loafer (LOAF-116): the page's corners, 10 px, clipping the video\n"
         "  // and the controls; the window is translucent, so they show. Not on\n"
         "  // Windows, where it isn't: there the window itself is rounded.\n"
         "#if !BUILDFLAG(IS_WIN)\n"
         "  GetRootView()->layer()->SetRoundedCornerRadius(gfx::RoundedCornersF(10));\n"
         "  GetRootView()->layer()->SetIsFastRoundedCorner(true);\n"
         "#endif\n",
         "overlay window: rounded corners")
    edit(win,
         "  overlay_window->Init(std::move(params));\n",
         "#if BUILDFLAG(IS_WIN)\n"
         "  // Loafer (LOAF-477): a resizable window can't be translucent on\n"
         "  // Windows, so the layer's rounding above would leave black corners.\n"
         "  // Windows 11 rounds the window itself (DWM's own radius, about 8 px);\n"
         "  // Windows 10's stays square.\n"
         "  params.rounded_corners = gfx::RoundedCornersF(10);\n"
         "#endif\n"
         "  overlay_window->Init(std::move(params));\n",
         "overlay window: Windows' rounded window")
    edit(win,
         "  // Don't show the controls until the mouse hovers over the window.\n"
         "  UpdateControlsVisibility(false, /*should_animate=*/false);\n",
         "  // Don't show the controls until the mouse hovers over the window.\n"
         "  UpdateControlsVisibility(false, /*should_animate=*/false);\n"
         "  // Loafer: --loafer-pip-controls-shown keeps them shown, for\n"
         "  // verify-pip.mjs -- headless has no pointer to hover with.\n"
         "  if (base::CommandLine::ForCurrentProcess()->HasSwitch(\n"
         "          \"loafer-pip-controls-shown\")) {\n"
         "    ForceControlsVisibleForTesting(true);\n"
         "  }\n",
         "overlay window: controls shown for the verifier")

    edit(win,
         "  constexpr int kTopControlsHeight = 34;\n"
         "  constexpr int kBottomControlsHeight = 64;\n"
         "  constexpr int kTopScrimHeight = 160;\n"
         "  constexpr int kBottomScrimHeight = 160;\n"
         "  constexpr int kFaviconLeftMargin = 8;\n"
         "  constexpr int kFaviconTopMargin = 5;\n"
         "  constexpr int kFaviconRightMargin = 4;\n"
         "  constexpr int kOriginTopMargin = 5;\n"
         "  constexpr int kOriginHeight = 24;\n"
         "  constexpr int kOriginRightMargin = 80;\n"
         "  constexpr int kProgressBarHeight = 26;\n"
         "  constexpr int kCenterControlMargin = 16;\n"
         "  constexpr int kBottomControlsHorizontalMargin = 12;\n"
         "  constexpr int kBottomControlsVerticalMargin = 4;\n"
         "  constexpr int kTimestampHorizontalMargin = 16;\n"
         "  constexpr int kTimestampVerticalMargin = 10;\n"
         "  constexpr int kTimestampHeight = 16;\n",
         "  // Loafer (LOAF-116): a row of 32 px pills at the top, 8 px from the\n"
         "  // edges (the title's favicon and origin inside its pill); at the\n"
         "  // bottom the progress bar over a row of 40 px buttons, 8 px from the\n"
         "  // edge, the time centred on that row.\n"
         "  constexpr int kTopControlsHeight = 48;\n"
         "  constexpr int kBottomControlsHeight = 74;\n"
         "  constexpr int kTopScrimHeight = 160;\n"
         "  constexpr int kBottomScrimHeight = 160;\n"
         "  constexpr int kTitlePillMargin = 8;\n"
         "  constexpr int kTitlePillHeight = 32;\n"
         "  constexpr int kTitlePillEndPadding = 12;\n"
         "  constexpr int kFaviconLeftMargin = 4;\n"
         "  constexpr int kFaviconTopMargin = 4;\n"
         "  constexpr int kFaviconRightMargin = 6;\n"
         "  constexpr int kOriginTopMargin = 4;\n"
         "  constexpr int kOriginHeight = 24;\n"
         "  constexpr int kOriginRightMargin = 120;\n"
         "  constexpr int kProgressBarHeight = 26;\n"
         "  constexpr int kProgressBarHorizontalMargin = 12;\n"
         "  constexpr int kCenterControlMargin = 12;\n"
         "  constexpr int kBottomControlsHorizontalMargin = 8;\n"
         "  constexpr int kBottomControlsVerticalMargin = 8;\n"
         "  constexpr int kTimestampHorizontalMargin = 14;\n"
         "  constexpr int kTimestampVerticalMargin = 20;\n"
         "  constexpr int kTimestampHeight = 16;\n",
         "overlay layout: sizes")

    edit(win,
         "  // TODO(crbug.com/433972713): Set to default behavior once fix is confirmed.\n"
         "  if (base::FeatureList::IsEnabled(\n"
         "          media::kVideoPipDisplaySmoothnessOptimization)) {\n"
         "    title_view_->SetBoundsRect(\n"
         "        {top_controls_bounds.x(), top_controls_bounds.y(),\n"
         "         top_controls_bounds.width() - kOriginRightMargin,\n"
         "         kFaviconTopMargin + kFaviconSize.height()});\n"
         "  } else {\n"
         "    title_view_->SetSize(bounds.size());\n"
         "  }\n",
         "  // Loafer (LOAF-116): the title is a pill at the top left, as wide as\n"
         "  // the origin needs, clear of the buttons; only the favicon's circle\n"
         "  // while there is no origin. (Chromium's smoothness experiment only\n"
         "  // shrank this view, which the pill does anyway.)\n"
         "  const int origin_x =\n"
         "      kFaviconLeftMargin + kFaviconSize.width() + kFaviconRightMargin;\n"
         "  const int title_max_width = std::max(\n"
         "      0, top_controls_bounds.width() - kTitlePillMargin - kOriginRightMargin);\n"
         "  const int origin_width = std::clamp(\n"
         "      origin_->GetPreferredSize().width(), 0,\n"
         "      std::max(0, title_max_width - origin_x - kTitlePillEndPadding));\n"
         "  title_view_->SetBoundsRect(\n"
         "      {top_controls_bounds.x() + kTitlePillMargin,\n"
         "       top_controls_bounds.y() + kTitlePillMargin,\n"
         "       origin_width > 0 ? origin_x + origin_width + kTitlePillEndPadding\n"
         "                        : kTitlePillHeight,\n"
         "       kTitlePillHeight});\n",
         "overlay layout: title pill")
    edit(win,
         "  gfx::Rect favicon_view_bounds({top_controls_bounds.x() + kFaviconLeftMargin,\n"
         "                                 top_controls_bounds.y() + kFaviconTopMargin},\n"
         "                                kFaviconSize);\n"
         "  favicon_view_->SetPosition(favicon_view_bounds.origin());\n"
         "\n"
         "  gfx::Point origin_position(favicon_view_bounds.right() + kFaviconRightMargin,\n"
         "                             kOriginTopMargin);\n"
         "  origin_->SetPosition(origin_position);\n"
         "  origin_->SetSize(\n"
         "      {top_controls_bounds.width() - origin_position.x() - kOriginRightMargin,\n"
         "       kOriginHeight});\n",
         "  // Inside the pill.\n"
         "  favicon_view_->SetPosition({kFaviconLeftMargin, kFaviconTopMargin});\n"
         "  origin_->SetPosition({origin_x, kOriginTopMargin});\n"
         "  origin_->SetSize({origin_width, kOriginHeight});\n",
         "overlay layout: favicon and origin in the pill")

    edit(win,
         "  // The previous and next track buttons are placed on the top left/right\n"
         "  // edges of the bottom controls area.\n"
         "  previous_track_controls_view_->SetPosition(\n"
         "      {bottom_controls_bounds.x() + kBottomControlsHorizontalMargin,\n"
         "       bottom_controls_bounds.y() + kBottomControlsVerticalMargin});\n"
         "  next_track_controls_view_->SetPosition(\n"
         "      {bottom_controls_bounds.x() + bottom_controls_bounds.width() -\n"
         "           (kBottomControlsHorizontalMargin + kActionButtonSize.width()),\n"
         "       bottom_controls_bounds.y() + kBottomControlsVerticalMargin});\n",
         "  // Loafer (LOAF-116): the previous and next track buttons are in the\n"
         "  // middle row, outside replay and forward, so the progress bar has the\n"
         "  // bottom's whole width.\n"
         "  previous_track_controls_view_->SetPosition(\n"
         "      {center_left_control_position.x() - kCenterControlMargin -\n"
         "           kActionButtonSize.width(),\n"
         "       center_left_control_position.y()});\n"
         "  next_track_controls_view_->SetPosition(\n"
         "      {center_right_control_position.x() + kActionButtonSize.width() +\n"
         "           kCenterControlMargin,\n"
         "       center_right_control_position.y()});\n",
         "overlay layout: previous and next in the middle row")
    edit(win,
         "  // The progress bars should take up all the space that is left after the\n"
         "  // previous and next buttons. Here we calculate how much horizontal space\n"
         "  // one of those buttons takes up and use that to calculate the width and x\n"
         "  // position of the progress view.\n"
         "  constexpr int kPreviousNextTrackWidthPlusHorizontalMargins =\n"
         "      kBottomControlsHorizontalMargin + kActionButtonSize.width();\n"
         "  const int used_horizontal_space_left_of_progress_bar =\n"
         "      should_show_prev_next ? kPreviousNextTrackWidthPlusHorizontalMargins\n"
         "                            : kBottomControlsHorizontalMargin;\n"
         "  progress_view_->SetPosition(\n"
         "      {bottom_controls_bounds.x() + used_horizontal_space_left_of_progress_bar,\n"
         "       bottom_controls_bounds.y() + kBottomControlsVerticalMargin});\n"
         "  progress_view_->SetSize(\n"
         "      {bounds.width() - (2 * used_horizontal_space_left_of_progress_bar),\n"
         "       kProgressBarHeight});\n",
         "  // Loafer (LOAF-116): the progress bar the bottom's whole width, at its\n"
         "  // top, above the row of the time and the buttons.\n"
         "  progress_view_->SetPosition(\n"
         "      {bottom_controls_bounds.x() + kProgressBarHorizontalMargin,\n"
         "       bottom_controls_bounds.y()});\n"
         "  progress_view_->SetSize(\n"
         "      {bounds.width() - (2 * kProgressBarHorizontalMargin),\n"
         "       kProgressBarHeight});\n",
         "overlay layout: progress bar full width")


def occlusion_where_positions_unknown(root):
    """Where the platform can't say where windows are on screen (Wayland:
    every top-level window's origin is 0,0), two separate top-level windows'
    rectangles say nothing about overlap, so the picture-in-picture check
    skips such a pair. Windows inside one top-level window, whose places are
    known, and platforms with real coordinates (X11) keep the check."""
    f = root + "/chrome/browser/picture_in_picture/picture_in_picture_occlusion_tracker.cc"
    edit(f,
         '#include "chrome/browser/picture_in_picture/picture_in_picture_occlusion_observer.h"\n',
         '#include "chrome/browser/picture_in_picture/picture_in_picture_occlusion_observer.h"\n'
         '\n'
         '#include "build/build_config.h"\n'
         '\n'
         '#if BUILDFLAG(IS_OZONE)\n'
         '#include "ui/ozone/public/ozone_platform.h"\n'
         '#endif\n',
         "PiP occlusion: includes")
    edit(f,
         "    if (IsChildOfWidgetOrWidget(widget, picture_in_picture_widget)) {\n"
         "      continue;\n"
         "    }\n",
         "    if (IsChildOfWidgetOrWidget(widget, picture_in_picture_widget)) {\n"
         "      continue;\n"
         "    }\n"
         "\n"
         "#if BUILDFLAG(IS_OZONE)\n"
         "    // Loafer (LOAF-297): where the platform can't say where windows are\n"
         "    // (Wayland gives every top-level window the origin 0,0), two separate\n"
         "    // top-level windows' rectangles say nothing about overlap. Counted,\n"
         "    // any open picture-in-picture \"covered\" the prompts near the top\n"
         "    // left -- all of Loafer's -- and their buttons ignored every click.\n"
         "    if (!ui::OzonePlatform::GetInstance()\n"
         "             ->GetPlatformProperties()\n"
         "             .supports_global_screen_coordinates &&\n"
         "        widget->GetTopLevelWidget() !=\n"
         "            picture_in_picture_widget->GetTopLevelWidget()) {\n"
         "      continue;\n"
         "    }\n"
         "#endif\n",
         "PiP occlusion: not between windows of unknown place")


if __name__ == "__main__":
    main()
