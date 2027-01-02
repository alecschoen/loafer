#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/tabs/tab_model.h"
#include "components/tabs/public/split_tab_collection.h"
#include "components/tabs/public/tab_group_tab_collection.h"
#include "chrome/browser/ui/loafer/spaces/space_storage.h"
#include "content/public/browser/storage_partition.h"
#include "base/functional/callback_helpers.h"
#include "chrome/browser/media/webrtc/media_capture_devices_dispatcher.h"
#include "chrome/browser/media/webrtc/media_stream_capture_indicator.h"
#include "chrome/browser/ui/tabs/tab_enums.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/site_instance.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/restore_type.h"
#include "services/network/public/mojom/cookie_manager.mojom.h"

#include <algorithm>
#include <cmath>
#include <concepts>
#include <iterator>
#include <limits>
#include <optional>
#include <utility>
#include <variant>

#include "base/functional/bind.h"
#include "base/no_destructor.h"
#include "base/scoped_multi_source_observation.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/stringprintf.h"
#include "base/command_line.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/performance_manager/policies/discard_eligibility_policy.h"
#include "chrome/browser/performance_manager/policies/page_discarding_helper.h"
#include "components/performance_manager/public/graph/graph.h"
#include "components/performance_manager/public/graph/page_node.h"
#include "components/performance_manager/public/performance_manager.h"
#include "components/performance_manager/public/user_tuning/prefs.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/single_thread_task_runner.h"
#include "base/values.h"
#include "base/task/bind_post_task.h"
#include "chrome/app/chrome_command_ids.h"
#include "chrome/browser/lifetime/browser_shutdown.h"
#include "chrome/browser/resource_coordinator/tab_lifecycle_unit_external.h"
#include "chrome/browser/ui/browser_commands.h"
#include "chrome/browser/ui/unload_controller.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/sessions/session_restore.h"
#include "chrome/browser/sessions/session_service.h"
#include "chrome/browser/sessions/session_service_factory.h"
#include "chrome/browser/themes/theme_service.h"
#include "chrome/browser/themes/theme_service_factory.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/gfx/color_utils.h"
#include "chrome/browser/ui/browser_tab_strip_tracker.h"
#include "chrome/browser/ui/browser_window.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
#include "chrome/browser/ui/browser_window/public/create_browser_window.h"
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"
#include "chrome/browser/ui/tabs/back_to_opener/back_to_opener_controller.h"
#include "chrome/browser/ui/tabs/tab_enums.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/color/loafer_space_color_mixer.h"
#include "chrome/browser/ui/loafer/extensions/malware_notice.h"
#include "chrome/browser/ui/loafer/shell/motion.h"
#include "chrome/browser/ui/loafer/shell/placeholder_tab.h"
#include "chrome/browser/ui/loafer/shell/own_themes.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/loafer/spaces/space_tab_data.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/tabs/tab_strip_model_delegate.h"
#include "chrome/browser/ui/browser_web_contents_delegate/browser_web_contents_delegate.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/frame/contents_container_view.h"
#include "chrome/browser/ui/views/frame/loafer_frozen_page.h"
#include "chrome/browser/ui/views/frame/loafer_sidebar_peek.h"
#include "chrome/browser/ui/views/frame/multi_contents_view.h"
#include "components/viz/common/frame_sinks/copy_output_result.h"
#include "chrome/browser/ui/views/frame/loafer_space_outline_view.h"
#include "cc/paint/paint_flags.h"
#include "cc/paint/paint_shader.h"
#include "build/build_config.h"
#include "chrome/browser/ui/views/frame/browser_frame_view.h"
#if BUILDFLAG(IS_LINUX)
#include "chrome/browser/ui/views/frame/browser_frame_view_linux.h"
#endif
#include "chrome/browser/ui/views/frame/browser_widget.h"
#include "third_party/skia/include/core/SkRRect.h"
#include "ui/gfx/geometry/rounded_corners_f.h"
#include "ui/gfx/geometry/skia_conversions.h"
#include "ui/gfx/animation/animation_delegate.h"
#include "ui/gfx/animation/linear_animation.h"
#include "ui/gfx/canvas.h"
#include "ui/views/background.h"
#include "ui/views/view.h"
#include "ui/views/view_observer.h"
#include "ui/views/widget/widget.h"
#include "components/pref_registry/pref_registry_syncable.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "components/sessions/content/session_tab_helper.h"
#include "components/tabs/public/split_tab_data.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "url/url_constants.h"

namespace loafer {

namespace {

constexpr char kPref[] = "loafer.spaces";
constexpr char kArchiveHoursPref[] = "loafer.spaces_archive_hours";
// A breakout window's look, from the last one edited (LOAF-127): "color",
// "color2", "text", "theme", "look", "oxford". Empty: kWindowSpaceColor, text
// on auto, the theme for everywhere.
constexpr char kWindowLookPref[] = "loafer.window_space_look";
// Tabs stay until they're cleared, unless the user picks a time
// (2026-10-15; it was 12 hours). 0 is never.
constexpr int kDefaultArchiveHours = 0;
// Set once folders are in the pinned area, holding pins (LOAF-82); a profile
// without it has the old folders, which held tabs, and is migrated on load.
constexpr char kPinnedFoldersKey[] = "folders_v2";
constexpr base::TimeDelta kArchiveSweepInterval = base::Minutes(5);
// How often idle spaces are looked at (LOAF-233).
constexpr base::TimeDelta kUnloadSweepInterval = base::Minutes(1);
// For tests (verify-memory-saver.mjs): a space is idle after this many
// seconds instead of the pref's minutes (still only when the pref is on),
// and the sweep runs every second.
constexpr char kSpaceUnloadSecondsSwitch[] = "loafer-space-unload-seconds";

int TestUnloadSeconds() {
  int n = 0;
  const base::CommandLine* cl = base::CommandLine::ForCurrentProcess();
  return cl->HasSwitch(kSpaceUnloadSecondsSwitch) &&
                 base::StringToInt(
                     cl->GetSwitchValueASCII(kSpaceUnloadSecondsSwitch), &n) &&
                 n > 0
             ? n
             : 0;
}
// A calm eight-colour palette from the brand kit for new spaces; the picker
// lets the user choose anything afterwards.
constexpr const char* kPalette[] = {"#5b8def", "#e0a458", "#4fb286", "#a06cd5",
                                    "#e06c75", "#56b6c2", "#c678dd", "#98c379"};

base::DictValue FolderToDict(const SpaceFolder& f) {
  base::DictValue d;
  d.Set("id", f.id);
  d.Set("name", f.name);
  d.Set("parent", f.parent_id);
  d.Set("color", f.color);
  d.Set("collapsed", f.collapsed);
  d.Set("pos", f.position);
  return d;
}

base::DictValue SpaceToDict(const Space& s) {
  base::DictValue d;
  d.Set("id", s.id);
  d.Set("name", s.name);
  d.Set("emoji", s.emoji);
  d.Set("color", s.color);
  d.Set("color2", s.color2);
  d.Set("text", s.text);
  if (!s.theme.empty()) {
    d.Set("theme", s.theme);
  }
  if (!s.look.empty()) {
    d.Set("look", s.look);
  }
  // For a Loafer from before looks had names (LOAF-594).
  if (s.look == kLookOxfordGold) {
    d.Set("oxford_gold", true);
  }
  if (s.profile_id > 0) {
    d.Set("profile", s.profile_id);
  }
  base::ListValue folders;
  for (const SpaceFolder& f : s.folders) {
    folders.Append(FolderToDict(f));
  }
  d.Set("folders", std::move(folders));
  base::ListValue pins;
  for (const SpacePin& p : s.pins) {
    base::DictValue pd;
    pd.Set("id", p.id);
    pd.Set("url", p.url.spec());
    pd.Set("title", p.title);
    pd.Set("folder", p.folder_id);
    pd.Set("pos", p.position);
    if (!p.name.empty()) {
      pd.Set("name", p.name);
    }
    pins.Append(std::move(pd));
  }
  d.Set("pins", std::move(pins));
  return d;
}

// Whether an address can be a pin's or a favourite's. A javascript: one is no
// page: opened, it would run in whatever page is on screen, with that site's
// logins (LOAF-682). It could only come from a file someone else made.
bool CanBeKept(const GURL& url) {
  return url.is_valid() && !url.SchemeIs(url::kJavaScriptScheme);
}

std::vector<Favorite> FavoritesFromList(const base::ListValue* list) {
  std::vector<Favorite> out;
  if (!list) {
    return out;
  }
  for (const base::Value& fv : *list) {
    const base::DictValue* fd = fv.GetIfDict();
    if (!fd) {
      continue;
    }
    Favorite f;
    if (const std::string* u = fd->FindString("url")) {
      f.url = GURL(*u);
    }
    if (const std::string* t = fd->FindString("title")) {
      f.title = *t;
    }
    if (CanBeKept(f.url)) {
      out.push_back(std::move(f));
    }
  }
  return out;
}

base::ListValue FavoritesToList(const std::vector<Favorite>& favorites) {
  base::ListValue out;
  for (const Favorite& f : favorites) {
    base::DictValue fd;
    fd.Set("url", f.url.spec());
    fd.Set("title", f.title);
    out.Append(std::move(fd));
  }
  return out;
}

}  // namespace

Space::Space() = default;
Space::Space(const Space&) = default;
Space& Space::operator=(const Space&) = default;
Space::~Space() = default;

// static
const char SpacesService::kSpaceExtraDataKey[] = "loafer.space";
const char SpacesService::kPinExtraDataKey[] = "loafer.pin";
const char SpacesService::kNameExtraDataKey[] = "loafer.name";
const char SpacesService::kOrderExtraDataKey[] = "loafer.order";
const char SpacesService::kSpaceUnloadMinutesPref[] =
    "loafer.spaces.unload_after_minutes";
const char SpacesService::kAskBeforeMovingLivePref[] =
    "loafer.spaces.ask_before_moving_live";
const char SpacesService::kShowProfilePref[] = "loafer.spaces.show_profile";
const char SpacesService::kLoadTabsWhenOpenedPref[] =
    "loafer.tabs.load_when_opened";

// static
namespace {
// A profile's colour, the next along as each is made: soft, distinct from
// each other on any space's colour, white initials readable on all.
constexpr const char* kProfileColors[] = {
    "#e8935a", "#4ea6dc", "#4fbf86", "#e2789e", "#9b84e0", "#d9a93b",
};
}  // namespace

void SpacesService::RegisterProfilePrefs(
    user_prefs::PrefRegistrySyncable* registry) {
  registry->RegisterDictionaryPref(kPref);
  registry->RegisterIntegerPref(kArchiveHoursPref, kDefaultArchiveHours);
  registry->RegisterIntegerPref(kSpaceUnloadMinutesPref, 0);
  registry->RegisterBooleanPref(kLoadTabsWhenOpenedPref, false);
  registry->RegisterBooleanPref(kAskBeforeMovingLivePref, true);
  registry->RegisterBooleanPref(kShowProfilePref, true);
  registry->RegisterDictionaryPref(kWindowLookPref);
}

namespace {

// The window's own paint: the space's colour, or a gradient space's one
// linear gradient across the whole BrowserView (LOAF-73) -- at 165 degrees as
// CSS measures it, mostly top to bottom, leaning right, with the gradient
// line as long as CSS makes it, so the sheet's preview and the empty window's
// page read the same way.
//
// Clipped to the window's corners as the frame reports them (LOAF-56): all
// four rounded on a restored window, square when maximised, tiled or
// fullscreen. Painted square, it covered the frame's rounding.
//
// On a space switch it cross-fades from what the window showed to the new
// space's colours (LOAF-341), as long as the sidebar's circle takes
// (motion::kStandard, eased out), so the two finish together: margin, gap,
// the sidebar behind its see-through page, and a gradient's two ends, each
// mixed. Painted again each frame -- the colour can't go through Chromium's
// colour system, and a layer of the old colour faded over the window would
// have to sit above BrowserView's own paint and below every one of its
// children, page and sidebar alike; one paint of the window's own background
// per frame, for 200 ms, is the plainer cost. Mixing a gradient's two ends is
// the same as fading one gradient over the other, the lines being the same.
//
// A theme's look has a line around the page, each half of a split its own
// (LOAF-589): painted here, in the margin's first pixel, and not as a view
// over the page, which would keep a playing video off the screen's own
// overlays. The page moves without this view painting again, so its views'
// bounds are watched while there is a line.
class WindowBackground : public views::Background,
                         public gfx::AnimationDelegate,
                         public views::ViewObserver {
 public:
  DECLARE_SAFE_CAST_TARGET()

  WindowBackground(SkColor from,
                   std::optional<SkColor> to,
                   std::optional<SkColor> line,
                   float line_width,
                   const loafer::shell::SpacePattern& pattern,
                   BrowserView* browser_view)
      : from_(from),
        to_(to),
        line_(line),
        line_width_(line_width),
        pattern_(pattern),
        view_(browser_view) {
    if (!line_ || !browser_view->multi_contents_view()) {
      return;
    }
    pages_.AddObservation(browser_view->multi_contents_view());
    for (ContentsContainerView* page :
         browser_view->multi_contents_view()->contents_container_views()) {
      pages_.AddObservation(page);
    }
  }

  // The new space's colours this paints once any fade is over.
  bool Shows(SkColor from,
             std::optional<SkColor> to,
             std::optional<SkColor> line,
             float line_width,
             const loafer::shell::SpacePattern& pattern) const {
    return from == from_ && to == to_ && line == line_ &&
           line_width == line_width_ && pattern == pattern_;
  }

  // What it paints now: mid-fade, the mix it has reached.
  std::pair<SkColor, std::optional<SkColor>> Now() const {
    if (!fade_.is_animating()) {
      return {from_, to_};
    }
    // Ease-out cubic, as loafer_motion.css's --loafer-ease and the
    // sidebar's swipe settle.
    const double t = 1.0 - std::pow(1.0 - fade_.GetCurrentValue(), 3);
    const float a = static_cast<float>(t);
    const SkColor from = color_utils::AlphaBlend(from_, old_from_, a);
    if (!to_ && !old_to_) {
      return {from, std::nullopt};
    }
    return {from, color_utils::AlphaBlend(to_.value_or(from_),
                                          old_to_.value_or(old_from_), a)};
  }

  loafer::shell::SpacePattern PatternNow() const {
    return fade_.is_animating()
               ? loafer::shell::MixPatterns(
                     old_pattern_, pattern_,
                     1.0 - std::pow(1.0 - fade_.GetCurrentValue(), 3))
               : pattern_;
  }

  // Fades in from |old| and |old_pattern| -- what the window showed --
  // repainting |view| each frame. Nothing when animations are off.
  void FadeFrom(std::pair<SkColor, std::optional<SkColor>> old,
                const loafer::shell::SpacePattern& old_pattern) {
    const base::TimeDelta length =
        loafer::motion::Duration(loafer::motion::kStandard);
    if (!length.is_positive() ||
        Shows(old.first, old.second, line_, line_width_, old_pattern)) {
      return;
    }
    old_from_ = old.first;
    old_to_ = old.second;
    old_pattern_ = old_pattern;
    fade_.SetDuration(length);
    fade_.Start();
  }

  // gfx::AnimationDelegate:
  void AnimationProgressed(const gfx::Animation* animation) override {
    view_->SchedulePaint();
  }
  void AnimationEnded(const gfx::Animation* animation) override {
    view_->SchedulePaint();
  }

  // views::ViewObserver:
  void OnViewBoundsChanged(views::View* observed) override {
    view_->SchedulePaint();
  }
  void OnViewVisibilityChanged(views::View* observed,
                               views::View* starting_view,
                               bool visible) override {
    view_->SchedulePaint();
  }
  void OnViewIsDeleting(views::View* observed) override {
    pages_.RemoveObservation(observed);
  }

  void Paint(gfx::Canvas* canvas, views::View* view) const override {
    PaintColours(canvas, view);
    PaintLine(canvas, view);
  }

 private:
  void PaintLine(gfx::Canvas* canvas, views::View* view) const {
    auto* browser_view = views::AsViewClass<BrowserView>(view);
    if (!line_ || !browser_view || !browser_view->multi_contents_view() ||
        browser_view->IsFullscreen()) {
      return;
    }
    cc::PaintFlags flags;
    flags.setAntiAlias(true);
    flags.setStyle(cc::PaintFlags::kStroke_Style);
    flags.setStrokeWidth(line_width_);
    // In with the colours, on a switch.
    flags.setColor(SkColorSetA(
        *line_, fade_.is_animating() ? std::lround(255 * fade_.GetCurrentValue())
                                     : 255));
    for (ContentsContainerView* page :
         browser_view->multi_contents_view()->contents_container_views()) {
      if (!page->IsDrawn() || page->bounds().IsEmpty()) {
        continue;
      }
      gfx::RectF r(
          views::View::ConvertRectToTarget(page, view, page->GetLocalBounds()));
      r.Outset(line_width_ / 2);
      canvas->DrawRoundRect(
          r, loafer::shell::ContentCornerRadius() + line_width_ / 2, flags);
    }
  }

  void PaintColours(gfx::Canvas* canvas, views::View* view) const {
    const auto [from_now, to_now] = Now();
    const gfx::Rect r = view->GetLocalBounds();
    gfx::RoundedCornersF corners;
    if (auto* browser_view = views::AsViewClass<BrowserView>(view)) {
      if (auto* widget = browser_view->browser_widget()) {
        if (auto* frame = widget->GetFrameView()) {
          corners = frame->GetWindowRoundedCorners();
        }
      }
    }
    cc::PaintFlags flags;
    flags.setAntiAlias(true);
    if (to_now) {
      constexpr float kRadians = 165.0f * 3.14159265f / 180.0f;
      const float dx = std::sin(kRadians), dy = -std::cos(kRadians);
      const float half =
          (std::abs(r.width() * dx) + std::abs(r.height() * dy)) / 2;
      const float cx = r.x() + r.width() / 2.0f,
                  cy = r.y() + r.height() / 2.0f;
      const SkPoint points[2] = {SkPoint::Make(cx - dx * half, cy - dy * half),
                                 SkPoint::Make(cx + dx * half, cy + dy * half)};
      const SkColor4f colors[2] = {SkColor4f::FromColor(from_now),
                                   SkColor4f::FromColor(*to_now)};
      flags.setShader(cc::PaintShader::MakeLinearGradient(
          points, colors, nullptr, 2, SkTileMode::kClamp));
    } else {
      flags.setColor(from_now);
    }
    if (corners.IsEmpty()) {
      canvas->DrawRect(r, flags);
      loafer::shell::PaintPattern(
          PatternNow(), gfx::PointF(r.origin()), canvas->image_scale(),
          [&](const cc::PaintFlags& over) { canvas->DrawRect(r, over); });
      return;
    }
    // The frame's own rounded shape, not this view's rect rounded: the view
    // sits a few pixels inside the frame's edge at the bottom, and a curve
    // of its own left a see-through wedge between the two.
    const SkVector radii[4] = {{corners.upper_left(), corners.upper_left()},
                               {corners.upper_right(), corners.upper_right()},
                               {corners.lower_right(), corners.lower_right()},
                               {corners.lower_left(), corners.lower_left()}};
    SkRRect rrect;
    rrect.setRectRadii(gfx::RectToSkRect(r), radii);
#if BUILDFLAG(IS_LINUX)
    if (auto* browser_view = views::AsViewClass<BrowserView>(view)) {
      if (auto* frame = views::AsViewClass<BrowserFrameViewLinux>(
              browser_view->browser_widget()
                  ? browser_view->browser_widget()->GetFrameView()
                  : nullptr)) {
        rrect = frame->GetRestoredClipRegion();
        const gfx::Vector2d offset = view->GetBoundsInScreen().origin() -
                                     frame->GetBoundsInScreen().origin();
        rrect.offset(-offset.x(), -offset.y());
      }
    }
#endif
    canvas->sk_canvas()->drawRRect(rrect, flags);
    loafer::shell::PaintPattern(PatternNow(), gfx::PointF(r.origin()),
                                canvas->image_scale(),
                                [&](const cc::PaintFlags& over) {
                                  canvas->sk_canvas()->drawRRect(rrect, over);
                                });
  }

  const SkColor from_;
  const std::optional<SkColor> to_;
  const std::optional<SkColor> line_;
  const float line_width_;
  const loafer::shell::SpacePattern pattern_;
  // The cross-fade's start, while it runs (LOAF-341).
  SkColor old_from_ = SK_ColorBLACK;
  std::optional<SkColor> old_to_;
  loafer::shell::SpacePattern old_pattern_;
  // The view this paints; this background is its, and goes with it.
  raw_ptr<views::View> view_ = nullptr;
  gfx::LinearAnimation fade_{this};
  base::ScopedMultiSourceObservation<views::View, views::ViewObserver> pages_{
      this};
};

DEFINE_SAFE_CAST_SUBCLASS(WindowBackground, views::Background)

}  // namespace

namespace {
// "#rrggbb" -> SkColor. Anything else -> nullopt.
std::optional<SkColor> ParseHexColor(const std::string& s) {
  // The digits by hand: HexStringToInt takes a sign and "0x" as well.
  if (s.size() != 7 || s[0] != '#' ||
      !std::all_of(s.begin() + 1, s.end(), base::IsHexDigit<char>)) {
    return std::nullopt;
  }
  int rgb = 0;
  if (!base::HexStringToInt(s.substr(1), &rgb)) {
    return std::nullopt;
  }
  return SkColorSetRGB((rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff);
}

// A gradient window's colour at |p| (LOAF-216): linear-gradient(165deg,
// from, to) laid over |box|, as the window paints it and the sidebar's
// --peek-bg and --surface lay it -- sRGB, as CSS mixes legacy colours.
SkColor GradientAt(SkColor from, SkColor to, const gfx::Rect& box,
                   const gfx::Point& p) {
  constexpr double kAngle = 165.0 * 3.14159265358979323846 / 180.0;
  // CSS angles: 0deg points up, clockwise; in screen terms y grows down.
  const double dx = std::sin(kAngle), dy = -std::cos(kAngle);
  const double length = std::abs(box.width() * dx) + std::abs(box.height() * dy);
  const gfx::Point centre = box.CenterPoint();
  double t = 0.5;
  if (length > 0) {
    t += ((p.x() - centre.x()) * dx + (p.y() - centre.y()) * dy) / length;
  }
  t = std::clamp(t, 0.0, 1.0);
  auto mix = [t](U8CPU a, U8CPU b) {
    return static_cast<U8CPU>(std::lround(a + (static_cast<double>(b) - a) * t));
  };
  return SkColorSetRGB(mix(SkColorGetR(from), SkColorGetR(to)),
                       mix(SkColorGetG(from), SkColorGetG(to)),
                       mix(SkColorGetB(from), SkColorGetB(to)));
}

// The hook Widget::GetColorProviderKey calls for a child widget (LOAF-216,
// gen-shell section 32): in a gradient space's window, a menu, bubble or
// dialog takes the gradient's colour at its centre, where it used to take
// the window's colour -- the gradient's midpoint, a block of one colour on
// either end. The window's own key keeps the midpoint. Rounded to steps of
// 4 per channel: each colour is a ColorProvider of its own, kept.
void AdjustChildColorKey(const views::Widget& widget,
                         ui::ColorProviderKey& key) {
  if (!LoaferSpaceDarkText(key) || LoaferIsPageKey(key)) {
    return;
  }
  const SkAlpha mark = SkColorGetA(*key.user_color);
  // The browser window it belongs to, through its logical parents: a menu
  // or bubble is a top-level window of its own on Linux, so its top-level
  // widget is itself.
  const views::Widget* top = nullptr;
  BrowserView* view = nullptr;
  for (const views::Widget* w = widget.parent(); w && !view; w = w->parent()) {
    view = BrowserView::GetBrowserViewForNativeWindow(w->GetNativeWindow());
    top = w;
  }
  if (!view || !view->browser() || top == &widget) {
    return;
  }
  // Asked during its own setup -- a menu's window looks up colours before
  // its platform window exists, and its bounds are a null dereference then
  // (seen: a crash opening the page's right-click menu on Wayland). Those
  // early colours keep the window's; everything painted later gets this.
  if (!widget.IsNativeWidgetInitialized() || !top->IsNativeWidgetInitialized() ||
      widget.IsClosed() || top->IsClosed()) {
    return;
  }
  SpacesService* spaces =
      SpacesServiceFactory::GetForProfile(view->browser()->GetProfile());
  const auto colors =
      spaces ? spaces->WindowColors(view->browser()->GetSessionID().id())
             : std::nullopt;
  if (!colors || !colors->second) {
    return;  // a solid space: the window's colour is already right
  }
  const gfx::Rect window = top->GetWindowBoundsInScreen();
  const gfx::Rect bounds = widget.GetWindowBoundsInScreen();
  if (window.IsEmpty() || bounds.IsEmpty()) {
    return;
  }
  const SkColor at =
      GradientAt(colors->first, *colors->second, window, bounds.CenterPoint());
  auto step = [](U8CPU c) { return std::min<U8CPU>(255u, (c + 2) / 4 * 4); };
  key.user_color = SkColorSetARGB(mark, step(SkColorGetR(at)),
                                  step(SkColorGetG(at)), step(SkColorGetB(at)));
}

// The hook BrowserWebContentsDelegate::ActivateContents calls (LOAF-217): a
// tab asked to come forward -- picture-in-picture's "back to tab", a page's
// window.focus(), a notification clicked -- in another space brings that
// space on screen first, as the sidebar's player does (ShowMediaTab). The
// tab alone came forward under the other space's name, its own space not
// shown.
void ShowSpaceOfTab(BrowserWindowInterface* browser,
                    content::WebContents* contents) {
  SpacesService* spaces =
      browser ? SpacesServiceFactory::GetForProfile(browser->GetProfile())
              : nullptr;
  if (!spaces || !contents) {
    return;
  }
  const int32_t space = spaces->GetTabSpace(contents);
  if (space && spaces->GetSpace(space) &&
      space != spaces->GetActiveSpace(browser->GetSessionID().id())) {
    spaces->SetActiveSpace(browser, space);
  }
}
}  // namespace

// static
void SpacesService::RestoreFromExtraData(
    content::WebContents* contents,
    const std::map<std::string, std::string>& extra_data) {
  auto it = extra_data.find(kSpaceExtraDataKey);
  if (it == extra_data.end()) {
    return;
  }
  int space = 0;
  if (!base::StringToInt(it->second, &space)) {
    return;
  }
  // A tab's folder ("loafer.folder", from before LOAF-82) is not read: tabs
  // are no longer in folders, so a tab that was in one comes back loose.
  SpaceTabData::CreateForWebContents(contents);
  SpaceTabData::FromWebContents(contents)->set_space_id(space);
  int pin = 0;
  auto pit = extra_data.find(kPinExtraDataKey);
  if (pit != extra_data.end() && base::StringToInt(pit->second, &pin)) {
    SpaceTabData::FromWebContents(contents)->set_pin_id(pin);
  }
  auto nit = extra_data.find(kNameExtraDataKey);
  if (nit != extra_data.end()) {
    SpaceTabData::FromWebContents(contents)->set_name(nit->second);
  }
  double order = 0;
  auto oit = extra_data.find(kOrderExtraDataKey);
  if (oit != extra_data.end() && !oit->second.empty() &&
      base::StringToDouble(oit->second, &order)) {
    SpaceTabData::FromWebContents(contents)->set_order(order);
  }
  // The service validates the ids when the tab is inserted (the space may
  // have been deleted since); GetTabPin ignores a pin that no longer exists.
}

SpacesService::SpacesService(Profile* profile) : profile_(profile) {
  // Chromium's menus and dialogs in a gradient window: its colour where they
  // open (LOAF-216). Once for all profiles; the hook finds each window's own.
  views::SetLoaferColorKeyAdjuster(&AdjustChildColorKey);
  // A tab asked to come forward brings its space (LOAF-217).
  SetLoaferActivateContentsHook(&ShowSpaceOfTab);
  Load();
  // The space colour used to be the profile's theme, generated from the
  // space last switched to (LOAF-14); it is each window's own now. A theme
  // left from then would still colour every window with the option off.
  if (ThemeService* theme = ThemeServiceFactory::GetForProfile(profile_);
      theme && theme->UsingAutogeneratedTheme()) {
    theme->UseDefaultTheme();
  }
  PrefService* prefs = profile_->GetPrefs();
  if (spaces_.empty()) {
    // The Lucide house (LOAF-74) rather than "⌂", which fonts draw unevenly.
    CreateSpace("Home", "icon:house", kPalette[0], "", "auto");
    // A new profile: its first window shows the quick start, which makes
    // this first space with the user (LOAF-181).
    if (prefs->GetInteger(shell::kQuickStartStatePref) ==
        static_cast<int>(shell::QuickStartState::kUnknown)) {
      prefs->SetInteger(shell::kQuickStartStatePref,
                        static_cast<int>(shell::QuickStartState::kShow));
    }
  } else if (prefs->GetInteger(shell::kQuickStartStatePref) ==
             static_cast<int>(shell::QuickStartState::kUnknown)) {
    // A profile from before the guide: seen, without showing it. ⋯ > Quick
    // start still opens it.
    prefs->SetInteger(shell::kQuickStartStatePref,
                      static_cast<int>(shell::QuickStartState::kSeen));
  }
  shell::LoadOwnThemes();
  own_themes_ = shell::OnOwnThemes(base::BindRepeating(
      [](SpacesService* self, bool) { self->OnThemeChanged(); },
      // The subscription is ours, and Shutdown() drops it.
      base::Unretained(this)));
  theme_prefs_.Init(g_browser_process->local_state());
  theme_prefs_.Add(shell::kThemePref,
                   base::BindRepeating(&SpacesService::OnThemeChanged,
                                       base::Unretained(this)));
  tracker_ = std::make_unique<BrowserTabStripTracker>(this, this);
  tracker_->Init();
  browsers_observation_.Observe(GlobalBrowserCollection::GetInstance());
  // Unretained: the subscription is ours, and Shutdown() drops it.
  session_restored_subscription_ =
      SessionRestore::RegisterOnSessionRestoredCallback(base::BindRepeating(
          &SpacesService::OnSessionRestored, base::Unretained(this)));
  archive_timer_.Start(FROM_HERE, kArchiveSweepInterval,
                       base::BindRepeating(&SpacesService::ArchiveStaleTabs,
                                           base::Unretained(this)));
  unload_timer_.Start(
      FROM_HERE,
      TestUnloadSeconds() ? base::Seconds(1) : kUnloadSweepInterval,
      base::BindRepeating(&SpacesService::UnloadIdleSpaces,
                          base::Unretained(this)));
}

SpacesService::~SpacesService() = default;

void SpacesService::Shutdown() {
  // An orderly shutdown, which a crash never gets to: it was not a crash
  // soon after an automatic reopen (LOAF-89).
  loafer::shell::ClearCrashReopen();
  session_restored_subscription_ = {};
  theme_prefs_.Reset();
  own_themes_ = {};
  archive_timer_.Stop();
  unload_timer_.Stop();
  DropHeldTab();  // a tab held for a cross-profile move's undo (LOAF-301)
  tracker_.reset();
  browsers_observation_.Reset();
}

// --- persistence -----------------------------------------------------------

void SpacesService::Load() {
  const base::DictValue& d = profile_->GetPrefs()->GetDict(kPref);
  next_id_ = std::max(1, d.FindInt("next_id").value_or(1));
  next_profile_id_ = std::max(1, d.FindInt("next_profile_id").value_or(1));
  if (const base::DictValue* def = d.FindDict("default_profile")) {
    if (const std::string* name = def->FindString("name"); name && !name->empty()) {
      default_profile_.name = *name;
    }
    if (const std::string* color = def->FindString("color");
        color && ParseHexColor(*color)) {
      default_profile_.color = *color;
    }
  }
  if (const base::ListValue* profiles = d.FindList("profiles")) {
    for (const base::Value& pv : *profiles) {
      const base::DictValue* pd = pv.GetIfDict();
      const std::string* name = pd ? pd->FindString("name") : nullptr;
      const int32_t id = pd ? pd->FindInt("id").value_or(0) : 0;
      if (id > 0 && name && !name->empty()) {
        const std::string* color = pd->FindString("color");
        space_profiles_.push_back(
            {id, *name,
             color && ParseHexColor(*color)
                 ? *color
                 : kProfileColors[id % std::size(kProfileColors)]});
        next_profile_id_ = std::max(next_profile_id_, id + 1);
      }
    }
  }
  // The default's list, and with separate favourites (LOAF-380) the other
  // profiles', by id; only those of profiles still here.
  favorites_[0] = FavoritesFromList(d.FindList("favorites"));
  separate_favorites_ = d.FindBool("separate_favorites").value_or(false);
  if (const base::DictValue* by = d.FindDict("favorites_by_profile");
      by && separate_favorites_) {
    for (const auto [key, list] : *by) {
      int id = 0;
      if (base::StringToInt(key, &id) && GetSpaceProfile(id)) {
        favorites_[id] = FavoritesFromList(list.GetIfList());
      }
    }
  }
  const base::ListValue* list = d.FindList("spaces");
  if (!list) {
    return;
  }
  for (const base::Value& v : *list) {
    const base::DictValue* sd = v.GetIfDict();
    if (!sd) {
      continue;
    }
    Space s;
    s.id = sd->FindInt("id").value_or(0);
    if (s.id <= 0) {
      continue;
    }
    // A damaged one's name and colour are a new space's (LOAF-699).
    const std::string* name = sd->FindString("name");
    s.name = name && !name->empty()
                 ? *name
                 : "Space " + base::NumberToString(spaces_.size() + 1);
    if (const std::string* e = sd->FindString("emoji")) {
      s.emoji = *e;
    }
    const std::string* c = sd->FindString("color");
    s.color = c && ParseHexColor(*c) ? *c : NextColor();
    if (const std::string* c2 = sd->FindString("color2");
        c2 && ParseHexColor(*c2)) {
      s.color2 = *c2;
    }
    // Profiles from before LOAF-73 have no text mode: "auto", the old rule.
    if (const std::string* t = sd->FindString("text")) {
      s.text = *t;
    }
    // One this Loafer doesn't have (a newer one's) is kept.
    if (const std::string* t = sd->FindString("theme"); t && IsThemeId(*t)) {
      s.theme = *t;
    }
    s.look = SavedLookName(sd->FindString("look"),
                           sd->FindBool("oxford_gold").value_or(false));
    s.profile_id = std::max(0, sd->FindInt("profile").value_or(0));
    if (const base::ListValue* folders = sd->FindList("folders")) {
      for (const base::Value& fv : *folders) {
        const base::DictValue* fd = fv.GetIfDict();
        if (!fd) {
          continue;
        }
        SpaceFolder f;
        f.id = fd->FindInt("id").value_or(0);
        if (const std::string* n = fd->FindString("name")) {
          f.name = *n;
        }
        f.parent_id = fd->FindInt("parent").value_or(0);
        if (const std::string* fc = fd->FindString("color");
            fc && ParseHexColor(*fc)) {
          f.color = *fc;
        }
        f.collapsed = fd->FindBool("collapsed").value_or(false);
        f.position = fd->FindInt("pos").value_or(0);
        if (f.id > 0) {
          s.folders.push_back(std::move(f));
        }
      }
    }
    if (const base::ListValue* pins = sd->FindList("pins")) {
      for (const base::Value& pv : *pins) {
        const base::DictValue* pd = pv.GetIfDict();
        if (!pd) {
          continue;
        }
        SpacePin p;
        p.id = pd->FindInt("id").value_or(0);
        if (const std::string* u = pd->FindString("url")) {
          p.url = GURL(*u);
        }
        if (const std::string* t = pd->FindString("title")) {
          p.title = *t;
        }
        p.folder_id = pd->FindInt("folder").value_or(0);
        p.position = pd->FindInt("pos").value_or(0);
        if (const std::string* n = pd->FindString("name")) {
          p.name = *n;
        }
        if (CanBeKept(p.url)) {
          s.pins.push_back(std::move(p));
        }
      }
    }
    spaces_.push_back(std::move(s));
  }
  // Pins stored before they had ids get one now, once; ids already on disk
  // are kept. next_id_ is raised past every stored id first so a new one
  // cannot collide with a pin whose id was written by a later version.
  bool migrated = false;
  for (const Space& s : spaces_) {
    for (const SpacePin& p : s.pins) {
      next_id_ = std::max(next_id_, p.id + 1);
    }
  }
  for (Space& s : spaces_) {
    for (SpacePin& p : s.pins) {
      if (p.id <= 0) {
        p.id = next_id_++;
        migrated = true;
      }
    }
  }
  // Folders moved from Today to the pinned area (LOAF-82). Folders saved
  // before then held tabs, not pins: they are dissolved, as the maintainer
  // chose -- the tabs in them are loose Today tabs again, since a tab's folder
  // is no longer read -- and the pins keep their order at the top level.
  if (!d.FindBool(kPinnedFoldersKey).value_or(false)) {
    for (Space& s : spaces_) {
      s.folders.clear();
      for (size_t i = 0; i < s.pins.size(); ++i) {
        s.pins[i].folder_id = 0;
        s.pins[i].position = static_cast<int32_t>(i);
      }
    }
    migrated = true;
  }
  // Whatever is on disk, leave every folder's order clean: a pin or folder
  // whose folder is gone goes to the top level, and positions run 0, 1, ...
  for (Space& s : spaces_) {
    std::set<int32_t> parents = {0};
    for (SpaceFolder& f : s.folders) {
      if (f.parent_id != 0 && !FindFolder(&s, f.parent_id)) {
        f.parent_id = 0;
      }
      parents.insert(f.id);
    }
    for (SpacePin& p : s.pins) {
      if (p.folder_id != 0 && !FindFolder(&s, p.folder_id)) {
        p.folder_id = 0;
      }
    }
    for (int32_t parent : parents) {
      Renumber(s, parent);
    }
  }
  if (migrated) {
    Save();
  }
}

void SpacesService::Save() {
  ScopedDictPrefUpdate update(profile_->GetPrefs(), kPref);
  base::DictValue& d = update.Get();
  d.Set("next_id", next_id_);
  d.Set(kPinnedFoldersKey, true);
  base::ListValue list;
  for (const Space& s : spaces_) {
    list.Append(SpaceToDict(s));
  }
  d.Set("spaces", std::move(list));
  // The default's list where every build reads it; the others beside it
  // (LOAF-380).
  d.Set("favorites", FavoritesToList(favorites(0)));
  base::DictValue by_profile;
  for (const auto& [id, list] : favorites_) {
    if (id != 0) {
      by_profile.Set(base::NumberToString(id), FavoritesToList(list));
    }
  }
  d.Set("favorites_by_profile", std::move(by_profile));
  d.Set("separate_favorites", separate_favorites_);
  base::ListValue profiles;
  for (const SpaceProfile& p : space_profiles_) {
    base::DictValue pd;
    pd.Set("id", p.id);
    pd.Set("name", p.name);
    pd.Set("color", p.color);
    profiles.Append(std::move(pd));
  }
  d.Set("profiles", std::move(profiles));
  base::DictValue def;
  def.Set("name", default_profile_.name);
  def.Set("color", default_profile_.color);
  d.Set("default_profile", std::move(def));
  d.Set("next_profile_id", next_profile_id_);
}

void SpacesService::NotifySpaces() {
  Save();
  for (Observer& o : observers_) {
    o.OnSpacesChanged();
  }
}

std::string SpacesService::NextColor() const {
  return kPalette[spaces_.size() % std::size(kPalette)];
}

// --- spaces ----------------------------------------------------------------

Space* SpacesService::FindSpace(int32_t id) {
  for (Space& s : spaces_) {
    if (s.id == id) {
      return &s;
    }
  }
  for (auto& [window_id, s] : window_spaces_) {
    if (s.id == id) {
      return &s;
    }
  }
  return nullptr;
}

const Space* SpacesService::GetSpace(int32_t id) const {
  for (const Space& s : spaces_) {
    if (s.id == id) {
      return &s;
    }
  }
  for (const auto& [window_id, s] : window_spaces_) {
    if (s.id == id) {
      return &s;
    }
  }
  return nullptr;
}

int32_t SpacesService::WindowOfModel(const TabStripModel* model) const {
  for (BrowserWindowInterface* window : GetAllBrowserWindowInterfaces()) {
    if (window && window->GetTabStripModel() == model) {
      return window->GetSessionID().id();
    }
  }
  return 0;
}

void SpacesService::SyncSessionForMove(content::WebContents* contents,
                                       int32_t from_window,
                                       int32_t to_window) {
  const bool from_saved = from_window && !HasWindowSpace(from_window);
  const bool to_saved = to_window && !HasWindowSpace(to_window);
  if (from_saved == to_saved) {
    return;  // the session follows a move between two windows it saves
  }
  SessionService* session_service =
      SessionServiceFactory::GetForProfile(profile_);
  if (!session_service) {
    return;
  }
  if (to_saved) {
    // Its history was never saved in the window it came from: all of it
    // now, as for a tab restored into a window.
    session_service->TabRestored(contents, /*pinned=*/false);
    return;
  }
  // Gone from a saved window as far as the session knows, or a restart
  // would bring it back there. Posted: if it was that window's last tab,
  // its empty-window placeholder is added first (Browser::TabStripEmpty,
  // also posted), and the session doesn't take the window for empty.
  const SessionID tab_id = sessions::SessionTabHelper::IdForTab(contents);
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE,
      base::BindOnce(
          [](base::WeakPtr<SpacesService> self, int32_t window,
             SessionID tab) {
            if (!self) {
              return;
            }
            if (SessionService* service =
                    SessionServiceFactory::GetForProfile(self->profile_)) {
              service->TabClosed(SessionID::FromSerializedValue(window), tab);
            }
          },
          weak_factory_.GetWeakPtr(), from_window, tab_id));
}

int32_t SpacesService::OwnerOf(int32_t space_id) const {
  for (const auto& [window_id, s] : window_spaces_) {
    if (s.id == space_id) {
      return window_id;
    }
  }
  return 0;
}

bool SpacesService::SpaceFitsWindow(int32_t space_id, int32_t window_id) const {
  return OwnerOf(space_id) == (HasWindowSpace(window_id) ? window_id : 0);
}

// --- the shared list -------------------------------------------------------

namespace {
// A tab's place in the shared order, for sorting: tabs not placed yet go
// last, in the order they come.
double SortKey(content::WebContents* contents) {
  const SpaceTabData* data =
      contents ? SpaceTabData::FromWebContents(contents) : nullptr;
  return data && data->has_order() ? data->order()
                                   : std::numeric_limits<double>::max();
}
// Keys closer than this can't reliably take another between them.
constexpr double kMinOrderGap = 1e-6;
}  // namespace

bool SpacesService::IsSharedWindow(BrowserWindowInterface* window) const {
  // A normal window of this profile itself: never a private one (LOAF-140),
  // which ShouldTrackBrowser() does track, nor one with a space of its own.
  return window && window->GetProfile() == profile_ &&
         window->GetType() == BrowserWindowInterface::TYPE_NORMAL &&
         !HasWindowSpace(window->GetSessionID().id());
}

std::vector<BrowserWindowInterface*> SpacesService::ListedWindows(
    BrowserWindowInterface* window) const {
  std::vector<BrowserWindowInterface*> out;
  if (!window) {
    return out;
  }
  out.push_back(window);
  if (!IsSharedWindow(window)) {
    return out;
  }
  for (BrowserWindowInterface* other : GetAllBrowserWindowInterfaces()) {
    if (other != window && IsSharedWindow(other)) {
      out.push_back(other);
    }
  }
  return out;
}

std::vector<tabs::TabInterface*> SpacesService::ListedTabs(
    BrowserWindowInterface* window) const {
  std::vector<tabs::TabInterface*> out;
  for (BrowserWindowInterface* w : ListedWindows(window)) {
    TabStripModel* model = w->GetTabStripModel();
    for (int i = 0; model && i < model->count(); ++i) {
      tabs::TabInterface* tab = model->GetTabAtIndex(i);
      if (tab && !loafer::shell::IsPlaceholderTab(tab->GetContents())) {
        out.push_back(tab);
      }
    }
  }
  std::stable_sort(out.begin(), out.end(),
                   [](tabs::TabInterface* a, tabs::TabInterface* b) {
                     return SortKey(a->GetContents()) <
                            SortKey(b->GetContents());
                   });
  return out;
}

// static
BrowserWindowInterface* SpacesService::WindowOf(
    content::WebContents* contents) {
  tabs::TabInterface* tab =
      contents ? tabs::TabInterface::MaybeGetFromContents(contents) : nullptr;
  return tab ? tab->GetBrowserWindowInterface() : nullptr;
}

void SpacesService::SetOrder(content::WebContents* contents, double order) {
  SpaceTabData::CreateForWebContents(contents);
  SpaceTabData::FromWebContents(contents)->set_order(order);
  PersistTag(contents);
}

void SpacesService::RenumberOrder(BrowserWindowInterface* window) {
  double next = 1;
  for (tabs::TabInterface* tab : ListedTabs(window)) {
    SetOrder(tab->GetContents(), next++);
  }
}

void SpacesService::PlaceInOrder(content::WebContents* contents) {
  if (!contents || loafer::shell::IsPlaceholderTab(contents)) {
    return;
  }
  const SpaceTabData* own = SpaceTabData::FromWebContents(contents);
  if (own && own->has_order()) {
    return;  // restored, or moved in from another window: it keeps its place
  }
  BrowserWindowInterface* window = WindowOf(contents);
  TabStripModel* model = window ? window->GetTabStripModel() : nullptr;
  if (!model) {
    return;
  }
  // Right after the nearest placed tab before it in its window's strip --
  // where Chromium put it: after its opener, or at the end -- and before
  // whatever follows that tab in the shared order.
  const int at = model->GetIndexOfWebContents(contents);
  content::WebContents* before = nullptr;
  for (int i = at - 1; i >= 0; --i) {
    content::WebContents* c = model->GetWebContentsAt(i);
    const SpaceTabData* d = SpaceTabData::FromWebContents(c);
    if (d && d->has_order() && !loafer::shell::IsPlaceholderTab(c)) {
      before = c;
      break;
    }
  }
  for (int attempt = 0; attempt < 2; ++attempt) {
    std::vector<double> keys;
    for (tabs::TabInterface* tab : ListedTabs(window)) {
      if (tab->GetContents() != contents) {
        const SpaceTabData* d = SpaceTabData::FromWebContents(tab->GetContents());
        if (d && d->has_order()) {
          keys.push_back(d->order());
        }
      }
    }
    double order;
    if (keys.empty()) {
      order = 1;
    } else if (!before) {
      // Nothing placed before it in its strip: the front of its window's
      // tabs, as the strip has it, is the end of the shared list only if
      // the window had none; a new window's first tab goes last.
      order = keys.back() + 1;
    } else {
      const double prev = SortKey(before);
      auto next = std::upper_bound(keys.begin(), keys.end(), prev);
      order = next == keys.end() ? prev + 1 : (prev + *next) / 2;
      if (next != keys.end() && *next - prev < kMinOrderGap && attempt == 0) {
        RenumberOrder(window);
        continue;
      }
    }
    SetOrder(contents, order);
    return;
  }
}

namespace {
// The tabs that move as one with |contents|: its split's two, in strip
// order, or just it (LOAF-113).
std::vector<content::WebContents*> MoveUnit(TabStripModel* model,
                                            content::WebContents* contents) {
  tabs::TabInterface* tab = tabs::TabInterface::MaybeGetFromContents(contents);
  if (tab && tab->IsSplit()) {
    if (const split_tabs::SplitTabData* data =
            model->GetSplitData(*tab->GetSplit())) {
      std::vector<content::WebContents*> unit;
      for (tabs::TabInterface* half : data->ListTabs()) {
        unit.push_back(half->GetContents());
      }
      return unit;
    }
  }
  return {contents};
}
// Whether |a| and |b| are the two halves of one split.
bool SameSplit(content::WebContents* a, content::WebContents* b) {
  tabs::TabInterface* ta = tabs::TabInterface::MaybeGetFromContents(a);
  tabs::TabInterface* tb = tabs::TabInterface::MaybeGetFromContents(b);
  return ta && tb && ta->GetSplit() && ta->GetSplit() == tb->GetSplit();
}
}  // namespace

void SpacesService::MoveInOrder(content::WebContents* contents, int index) {
  BrowserWindowInterface* window = WindowOf(contents);
  if (!window) {
    return;
  }
  TabStripModel* model = window->GetTabStripModel();
  // A split moves whole: both halves, in their order, keys one after the
  // other, so nothing ever sorts between them (LOAF-113).
  const std::vector<content::WebContents*> unit = MoveUnit(model, contents);
  const auto in_unit = [&](content::WebContents* c) {
    return std::find(unit.begin(), unit.end(), c) != unit.end();
  };
  const int32_t space = GetTabSpace(contents);
  const int n = static_cast<int>(unit.size());
  for (int attempt = 0; attempt < 2; ++attempt) {
    // Its space's Today tabs, as the sidebar lists them, without it.
    std::vector<content::WebContents*> today;
    for (tabs::TabInterface* tab : ListedTabs(window)) {
      content::WebContents* c = tab->GetContents();
      if (!in_unit(c) && GetTabSpace(c) == space && !GetTabPin(c)) {
        today.push_back(c);
      }
    }
    index = std::clamp(index, 0, static_cast<int>(today.size()));
    // Never between another split's halves: after it.
    if (index > 0 && index < static_cast<int>(today.size()) &&
        SameSplit(today[index - 1], today[index])) {
      ++index;
    }
    const bool has_prev = index > 0;
    const bool has_next = index < static_cast<int>(today.size());
    const double prev = has_prev ? SortKey(today[index - 1]) : 0;
    const double next = has_next ? SortKey(today[index]) : 0;
    if (has_prev && has_next && (next - prev) / (n + 1) < kMinOrderGap &&
        attempt == 0) {
      RenumberOrder(window);
      continue;
    }
    // Between its neighbours in the list -- but the list is one space's,
    // and the order is shared by all: other spaces' tabs between them don't
    // matter, they are never listed together.
    for (int k = 0; k < n; ++k) {
      const double order =
          has_prev && has_next ? prev + (next - prev) * (k + 1) / (n + 1)
          : has_prev           ? prev + k + 1
          : has_next           ? next - n + k
                               : k + 1;
      SetOrder(unit[k], order);
    }
    break;
  }
  // Next to its neighbours in its own window's strip: after the nearest tab
  // before it in the order, or else before the nearest after it.
  const int from = model->GetIndexOfWebContents(unit.front());
  const double key = SortKey(unit.front());
  int prev_at = -1, next_at = -1;
  double prev_key = 0, next_key = 0;
  for (int i = 0; i < model->count(); ++i) {
    content::WebContents* c = model->GetWebContentsAt(i);
    if (in_unit(c) || loafer::shell::IsPlaceholderTab(c) ||
        model->IsTabPinned(i)) {
      continue;
    }
    const double k = SortKey(c);
    if (k < key && (prev_at < 0 || k > prev_key)) {
      prev_at = i;
      prev_key = k;
    } else if (k > key && (next_at < 0 || k < next_key)) {
      next_at = i;
      next_key = k;
    }
  }
  // Where the unit's first tab lands, counted with the unit taken out.
  int to = from;
  if (prev_at >= 0) {
    to = prev_at < from ? prev_at + 1 : prev_at - n + 1;
  } else if (next_at >= 0) {
    to = next_at < from ? next_at : next_at - n;
  }
  // Never into another split: Chromium ends a split a tab lands in, and
  // CHECKs against a split landing in one. The strip without the unit, and
  // past a split the place falls within.
  if (from != TabStripModel::kNoTab) {
    std::vector<content::WebContents*> rest;
    for (int i = 0; i < model->count(); ++i) {
      if (!in_unit(model->GetWebContentsAt(i))) {
        rest.push_back(model->GetWebContentsAt(i));
      }
    }
    to = std::clamp(to, 0, static_cast<int>(rest.size()));
    if (to > 0 && to < static_cast<int>(rest.size()) &&
        SameSplit(rest[to - 1], rest[to])) {
      ++to;
    }
  }
  if (from != TabStripModel::kNoTab && to != from && !model->IsTabPinned(from)) {
    tabs::TabInterface* tab = model->GetTabAtIndex(from);
    if (n > 1 && tab->GetSplit()) {
      model->MoveSplitTo(*tab->GetSplit(), to, /*pinned=*/false, std::nullopt);
    } else {
      model->MoveWebContentsAt(from, to, /*select_after_move=*/false);
    }
  }
  NotifyListedTabs();
}

void SpacesService::NotifyListedTabs() {
  for (Observer& o : observers_) {
    o.OnListedTabsChanged();
  }
}

int SpacesService::PullTab(content::WebContents* contents,
                           BrowserWindowInterface* to,
                           bool leave_picture) {
  TabStripModel* to_model = to ? to->GetTabStripModel() : nullptr;
  BrowserWindowInterface* from = WindowOf(contents);
  if (!contents || !to_model || !from) {
    return TabStripModel::kNoTab;
  }
  if (from == to) {
    return to_model->GetIndexOfWebContents(contents);
  }
  TabStripModel* from_model = from->GetTabStripModel();
  const int at = from_model->GetIndexOfWebContents(contents);
  if (at == TabStripModel::kNoTab) {
    return TabStripModel::kNoTab;
  }
  // On screen where it lived: that window keeps a picture of it rather than
  // jumping to another tab (2026-09-25, as Arc does). The picture is
  // asked for now, before the page moves, and lands a frame or so later.
  // Half of a split on screen counts, whichever half (LOAF-115): both are,
  // and both go, so the picture is the split -- each half where it was.
  const bool picture = leave_picture && from_model->IsTabInForeground(at);
  base::WeakPtr<content::WebContents> tab = contents->GetWeakPtr();
  std::vector<content::WebContents*> shown;
  std::vector<gfx::Rect> rects;
  if (picture) {
    BrowserView* view = BrowserView::GetBrowserViewForBrowser(from);
    MultiContentsView* card = view ? view->multi_contents_view() : nullptr;
    for (tabs::TabInterface* t : from_model->GetForegroundTabs()) {
      content::WebContents* c = t->GetContents();
      ContentsContainerView* half =
          view ? view->GetContentsContainerViewFor(c) : nullptr;
      shown.push_back(c);
      // One page is the whole card; a split's halves, their places in it.
      rects.push_back(card && half && card->IsInSplitView()
                          ? views::View::ConvertRectToTarget(
                                half, card, half->GetLocalBounds())
                          : gfx::Rect());
    }
    for (size_t i = 0; i < shown.size(); ++i) {
      if (content::RenderWidgetHostView* rwhv =
              shown[i]->GetRenderWidgetHostView()) {
        rwhv->CopyFromSurface(
            gfx::Rect(), gfx::Size(), base::Seconds(1),
            base::BindPostTaskToCurrentDefault(base::BindOnce(
                &SpacesService::OnFrozenCapture, weak_factory_.GetWeakPtr(),
                from->GetSessionID().id(), tab, i,
                rwhv->GetViewBounds().width())));
      }
    }
  }
  chrome::MoveTabsToExistingWindow(from, to, {at});
  if (picture) {
    // After the move: the window Chromium moved on to another tab, which
    // would have dropped a picture already there.
    ShowEmptyWindow(from);
    Freeze(from, tab, rects);
  }
  return to_model->GetIndexOfWebContents(contents);
}

bool SpacesService::CanSplitWith(BrowserWindowInterface* window,
                                 content::WebContents* join) const {
  TabStripModel* model = window ? window->GetTabStripModel() : nullptr;
  content::WebContents* stay = model ? model->GetActiveWebContents() : nullptr;
  if (!stay || !join || stay == join ||
      loafer::shell::IsPlaceholderTab(stay) ||
      loafer::shell::IsPlaceholderTab(join)) {
    return false;
  }
  // Two a split at most (Chromium's limit): neither may be in one already.
  for (content::WebContents* c : {stay, join}) {
    tabs::TabInterface* tab = tabs::TabInterface::MaybeGetFromContents(c);
    if (!tab || tab->IsSplit()) {
      return false;
    }
  }
  // Only a normal window shows splits, and only a tab of the window's own
  // kind joins: never one of another profile (a private window's, LOAF-140).
  BrowserWindowInterface* from = WindowOf(join);
  if (window->GetType() != BrowserWindowInterface::TYPE_NORMAL || !from ||
      from->GetProfile() != window->GetProfile()) {
    return false;
  }
  if (from != window && !IsSharedWindow(window)) {
    return false;
  }
  // A pin's tab stays in its pin's space, so it can't join another's.
  const int32_t space = GetTabSpace(stay);
  return !GetTabPin(join) || GetTabSpace(join) == space;
}

bool SpacesService::SplitTabs(BrowserWindowInterface* window,
                              content::WebContents* stay,
                              content::WebContents* join,
                              bool join_first,
                              split_tabs::SplitTabLayout layout,
                              split_tabs::SplitTabCreatedSource source,
                              double ratio) {
  TabStripModel* model = window ? window->GetTabStripModel() : nullptr;
  if (!model || model->GetActiveWebContents() != stay ||
      !CanSplitWith(window, join)) {
    return false;
  }
  if (WindowOf(join) != window &&
      PullTab(join, window, /*leave_picture=*/true) == TabStripModel::kNoTab) {
    return false;
  }
  const int32_t space = GetTabSpace(stay);
  if (GetTabSpace(join) != space) {
    // From a space on another profile it reopens: the fresh tab is the one
    // that joins (LOAF-515).
    join = MoveTabToSpace(join, space);
    if (!join || model->GetIndexOfWebContents(join) == TabStripModel::kNoTab) {
      return false;
    }
  }
  // Its place in the shared order: right beside |stay|, before or after it,
  // with nothing of any space between -- the halves' keys stay adjacent, so
  // the sidebar lists them together and a restart puts them back side by
  // side, as Chromium restores a split only then.
  for (int attempt = 0; attempt < 2; ++attempt) {
    std::vector<double> keys;
    for (tabs::TabInterface* tab : ListedTabs(window)) {
      content::WebContents* c = tab->GetContents();
      if (c != join && c != stay) {
        keys.push_back(SortKey(c));
      }
    }
    const double at = SortKey(stay);
    if (at == std::numeric_limits<double>::max()) {
      RenumberOrder(window);
      continue;
    }
    double order;
    if (join_first) {
      auto prev = std::lower_bound(keys.begin(), keys.end(), at);
      const bool has_prev = prev != keys.begin();
      const double p = has_prev ? *std::prev(prev) : 0;
      if (has_prev && at - p < kMinOrderGap && attempt == 0) {
        RenumberOrder(window);
        continue;
      }
      order = has_prev ? (p + at) / 2 : at - 1;
    } else {
      auto next = std::upper_bound(keys.begin(), keys.end(), at);
      const bool has_next =
          next != keys.end() && *next != std::numeric_limits<double>::max();
      if (has_next && *next - at < kMinOrderGap && attempt == 0) {
        RenumberOrder(window);
        continue;
      }
      order = has_next ? (at + *next) / 2 : at + 1;
    }
    SetOrder(join, order);
    break;
  }
  // In the strip, beside it on that side: Chromium orders a split's two
  // tabs as the strip does, the first one on the left, or on top.
  const int from = model->GetIndexOfWebContents(join);
  int stay_at = model->GetIndexOfWebContents(stay);
  if (from == TabStripModel::kNoTab || stay_at == TabStripModel::kNoTab) {
    return false;
  }
  const int to = join_first ? (from < stay_at ? stay_at - 1 : stay_at)
                            : (from < stay_at ? stay_at : stay_at + 1);
  if (to != from) {
    model->MoveWebContentsAt(from, to, /*select_after_move=*/false);
  }
  stay_at = model->GetIndexOfWebContents(stay);
  const int join_at = model->GetIndexOfWebContents(join);
  // |stay| is the pivot: the split takes its place, pinned state and group.
  model->AddToNewSplit({stay_at, join_at},
                       split_tabs::SplitTabVisualData(layout, ratio), source);
  // The page just chosen or dropped is the one worked in next: the active
  // half, as Chromium makes it for its own ways of starting a split.
  if (const int at = model->GetIndexOfWebContents(join);
      at != TabStripModel::kNoTab) {
    model->ActivateTabAt(at);
  }
  NotifyListedTabs();
  return true;
}

void SpacesService::OnWindowClosing(BrowserWindowInterface* window) {
  // A tab held for a cross-profile move's undo (LOAF-301) goes now, while
  // what its tab features watch still exists: held into shutdown, they
  // crashed tearing down after the profile's services.
  DropHeldTab();
  if (!IsSharedWindow(window) || browser_shutdown::IsTryingToQuit()) {
    return;
  }
  BrowserWindowInterface* to = nullptr;
  ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
      [&](BrowserWindowInterface* other) {
        // Not one closing too (several closed at once).
        const UnloadController* unload = UnloadController::From(other);
        if (other != window && IsSharedWindow(other) && unload &&
            !unload->is_attempting_to_close_browser() &&
            !unload->is_delete_scheduled()) {
          to = other;
          return false;
        }
        return true;
      });
  if (!to) {
    return;
  }
  Unfreeze(window->GetSessionID().id());
  TabStripModel* from_model = window->GetTabStripModel();
  TabStripModel* to_model = to->GetTabStripModel();
  content::WebContents* shown = to_model->GetActiveWebContents();
  std::vector<int> moving;
  for (int i = 0; i < from_model->count(); ++i) {
    if (!loafer::shell::IsPlaceholderTab(from_model->GetWebContentsAt(i))) {
      moving.push_back(i);
    }
  }
  if (moving.empty()) {
    return;  // handed over already, before the pages were asked (LOAF-379)
  }
  // A tab another window shows a picture of goes home to it, and shows
  // there (LOAF-386): with three windows that may not be |to|. Known before
  // the move, which is what the pictures are matched against.
  std::vector<std::pair<base::WeakPtr<content::WebContents>,
                        BrowserWindowInterface*>>
      homes;
  for (int i : moving) {
    content::WebContents* contents = from_model->GetWebContentsAt(i);
    if (BrowserWindowInterface* home = PictureHome(contents)) {
      homes.emplace_back(contents->GetWeakPtr(), home);
    }
  }
  // Live, in one go, as they are (LOAF-379): a page goes on where it was --
  // what's typed in it, what plays -- and one that was unloaded stays so.
  // None becomes the shown tab: before, each was moved as the active one,
  // shown for a moment, which loaded an unloaded one again. A split moves
  // whole. And no window is raised.
  MoveLive(from_model, moving, to_model);
  // The window they joined keeps showing what it showed.
  if (const int at = to_model->GetIndexOfWebContents(shown);
      at != TabStripModel::kNoTab && at != to_model->active_index()) {
    to_model->ActivateTabAt(at);
  }
  // Then each tab with a picture elsewhere goes on screen in its place.
  for (auto& [contents, home] : homes) {
    if (contents) {
      ReturnHome(contents, home->GetSessionID().id());
    }
  }
}

// static
void SpacesService::MoveLive(TabStripModel* from_model,
                             const std::vector<int>& indices,
                             TabStripModel* to_model) {
  // Live, in one go, as they are (LOAF-379): a page goes on where it was --
  // what's typed in it, what plays -- and one that was unloaded stays so.
  // None becomes the shown tab: before, each was moved as the active one,
  // shown for a moment, which loaded an unloaded one again. A split moves
  // whole. And no window is raised.
  for (auto& tab_or_collection :
       from_model->DetachTabsAndCollectionsForInsertion(indices)) {
    if (auto* tab = std::get_if<std::unique_ptr<DetachedTab>>(
            &tab_or_collection)) {
      const bool pinned = (*tab)->was_pinned_at_time_of_removal;
      to_model->InsertDetachedTabAt(
          to_model->count(), std::move((*tab)->tab),
          pinned ? AddTabTypes::ADD_PINNED : AddTabTypes::ADD_NONE);
    } else if (auto* collection =
                   std::get_if<std::unique_ptr<DetachedTabCollection>>(
                       &tab_or_collection)) {
      if (std::holds_alternative<std::unique_ptr<tabs::TabGroupTabCollection>>(
              (*collection)->collection_)) {
        to_model->InsertDetachedTabGroupAt(std::move(*collection),
                                           to_model->count());
      } else {
        const bool pinned = (*collection)->pinned_;
        to_model->InsertDetachedSplitTabAt(
            std::move(*collection),
            pinned ? to_model->IndexOfFirstNonPinnedTab() : to_model->count(),
            pinned);
      }
    }
  }
}

// static
std::vector<int> SpacesService::IndicesWithSplit(
    TabStripModel* model,
    content::WebContents* contents) {
  std::vector<int> indices;
  const int at = model->GetIndexOfWebContents(contents);
  if (at == TabStripModel::kNoTab) {
    return indices;
  }
  tabs::TabInterface* tab = model->GetTabAtIndex(at);
  if (std::optional<split_tabs::SplitTabId> split = tab->GetSplit()) {
    if (split_tabs::SplitTabData* data = model->GetSplitData(*split)) {
      for (tabs::TabInterface* half : data->ListTabs()) {
        indices.push_back(model->GetIndexOfTab(half));
      }
      std::sort(indices.begin(), indices.end());
      return indices;
    }
  }
  indices.push_back(at);
  return indices;
}

// static
bool SpacesService::IsGoingHome(content::WebContents* contents) {
  Profile* profile =
      contents ? Profile::FromBrowserContext(contents->GetBrowserContext())
               : nullptr;
  SpacesService* self =
      profile ? SpacesServiceFactory::GetForProfile(profile) : nullptr;
  return self && self->PictureHome(contents);
}

BrowserWindowInterface* SpacesService::PictureHome(
    content::WebContents* contents) const {
  BrowserWindowInterface* now = contents ? WindowOf(contents) : nullptr;
  for (const auto& [window_id, tab] : frozen_tabs_) {
    if (!tab || tab.get() != contents) {
      continue;
    }
    BrowserWindowInterface* home = FindWindow(window_id);
    const UnloadController* unload = home ? UnloadController::From(home) : nullptr;
    if (home && home != now && IsSharedWindow(home) && unload &&
        !unload->is_attempting_to_close_browser() &&
        !unload->is_delete_scheduled()) {
      return home;
    }
  }
  return nullptr;
}

void SpacesService::ReturnHome(base::WeakPtr<content::WebContents> contents,
                               int32_t home_id) {
  BrowserWindowInterface* home = FindWindow(home_id);
  auto frozen = frozen_tabs_.find(home_id);
  if (!contents || !home || frozen == frozen_tabs_.end() ||
      frozen->second.get() != contents.get()) {
    return;  // the picture went meanwhile: clicked, replaced, closed
  }
  TabStripModel* home_model = home->GetTabStripModel();
  BrowserWindowInterface* now = WindowOf(contents.get());
  if (now && now != home) {
    TabStripModel* now_model = now->GetTabStripModel();
    const int at = now_model->GetIndexOfWebContents(contents.get());
    // Shown again where it went (switched straight back): it stays.
    if (at == TabStripModel::kNoTab || now_model->IsTabInForeground(at)) {
      return;
    }
    MoveLive(now_model, IndicesWithSplit(now_model, contents.get()),
             home_model);
  }
  // On screen in its place, which drops the picture (OnTabStripModelChanged).
  if (const int at = home_model->GetIndexOfWebContents(contents.get());
      at != TabStripModel::kNoTab) {
    home_model->ActivateTabAt(at);
  }
}

void SpacesService::ShowEmptyWindow(BrowserWindowInterface* window) {
  TabStripModel* model = window ? window->GetTabStripModel() : nullptr;
  if (!model) {
    return;
  }
  for (int i = 0; i < model->count(); ++i) {
    content::WebContents* contents = model->GetWebContentsAt(i);
    if (loafer::shell::IsPlaceholderTab(contents)) {
      TagTab(contents, GetActiveSpace(window->GetSessionID().id()));
      model->ActivateTabAt(i);
      return;
    }
  }
  if (model->delegate()) {
    model->delegate()->AddTabAt(loafer::shell::StartupPlaceholderURL(), -1,
                                /*foreground=*/true);
  }
}

void SpacesService::Freeze(BrowserWindowInterface* window,
                           base::WeakPtr<content::WebContents> tab,
                           std::vector<gfx::Rect> rects) {
  BrowserView* view =
      window ? BrowserView::GetBrowserViewForBrowser(window) : nullptr;
  if (!view) {
    return;
  }
  const int32_t window_id = window->GetSessionID().id();
  frozen_tabs_[window_id] = tab;
  // Not an empty window to look at now: the peek lets go (LOAF-391).
  LoaferSidebarPeek::NotePictureChanged(window);
  std::unique_ptr<LoaferFrozenPage>& page = frozen_pages_[window_id];
  if (!page) {
    page = std::make_unique<LoaferFrozenPage>(view);
  }
  std::vector<LoaferFrozenPage::Piece> pieces;
  for (const gfx::Rect& rect : rects) {
    pieces.emplace_back().rect = rect;
  }
  if (pieces.empty()) {
    pieces.emplace_back();
  }
  // Between a split's two cards, the window's space colour.
  page->Show(std::move(pieces), WindowColor(window_id).value_or(SK_ColorTRANSPARENT),
             base::BindRepeating(&SpacesService::BringBack,
                                 weak_factory_.GetWeakPtr(), window_id));
}

void SpacesService::Unfreeze(int32_t window_id) {
  if (!frozen_tabs_.erase(window_id)) {
    return;
  }
  if (auto it = frozen_pages_.find(window_id); it != frozen_pages_.end()) {
    it->second->Hide();
  }
  // Its tab closed, the empty window is all there is again (LOAF-391).
  if (BrowserWindowInterface* window = FindWindow(window_id)) {
    LoaferSidebarPeek::NotePictureChanged(window);
  }
}

void SpacesService::OnFrozenCapture(
    int32_t window_id,
    base::WeakPtr<content::WebContents> tab,
    size_t piece,
    int dip_width,
    const content::CopyFromSurfaceResult& result) {
  auto it = frozen_tabs_.find(window_id);
  if (it == frozen_tabs_.end() || !tab || it->second.get() != tab.get() ||
      !result.has_value() || result->bitmap.drawsNothing() || dip_width <= 0) {
    return;
  }
  const float scale =
      static_cast<float>(result->bitmap.width()) / dip_width;
  frozen_pages_[window_id]->SetImage(
      piece, gfx::ImageSkia::CreateFromBitmap(result->bitmap, scale));
}

void SpacesService::BringBack(int32_t window_id) {
  auto it = frozen_tabs_.find(window_id);
  BrowserWindowInterface* window = FindWindow(window_id);
  content::WebContents* tab = it != frozen_tabs_.end() ? it->second.get()
                                                       : nullptr;
  if (!window || !tab) {
    Unfreeze(window_id);
    return;
  }
  // Pulled back as it was pulled away: where it is on screen now, it
  // leaves a picture in turn.
  const int index = PullTab(tab, window, /*leave_picture=*/true);
  if (index != TabStripModel::kNoTab) {
    window->GetTabStripModel()->ActivateTabAt(index);
  } else {
    Unfreeze(window_id);
  }
}

void SpacesService::OnBrowserCreated(BrowserWindowInterface* browser) {
  // A website's popup (LOAF-268) wears its opener's space, which
  // NotePopupOpened() records once Chromium has made the window. Until then
  // -- and for a popup session restore brings back, which has no opener, or
  // a link from another app's small window (LOAF-504) -- the space of the
  // window used last.
  if (browser &&
      browser->GetType() == BrowserWindowInterface::TYPE_POPUP) {
    const int32_t window_id = browser->GetSessionID().id();
    if (last_used_window_) {
      popup_space_by_window_[window_id] = LookSpace(last_used_window_);
    }
    // Painted now: the popup bar asks as it's added to its widget, but that
    // is inside Browser's constructor, before Chromium lists the window, so
    // ApplySpaceOutline() finds nothing there. This notice comes once it's
    // listed. NotePopupOpened() paints a website's popup again; nothing else
    // would paint a link window, which came up white (LOAF-504).
    ApplySpaceOutline(window_id);
    return;
  }
  // A private window (LOAF-140) gets its own black space at once, as a
  // dragged-out window does: its placeholder is painted in it.
  if (IsPrivateWindow(browser)) {
    CreateWindowSpace(browser);
    return;
  }
  // A new window -- Ctrl+N, or a second launch -- opens on the space of the
  // window it came from: the one used last (2026-09-25). Not a
  // window session restore brings back: its tabs say where it was.
  if (!ShouldTrackBrowser(browser) || SessionRestore::IsRestoring(profile_)) {
    return;
  }
  const int32_t window_id = browser->GetSessionID().id();
  if (active_space_by_window_.contains(window_id)) {
    return;
  }
  // The window used last by Loafer's own record (LOAF-173): activated, or
  // its space switched. The window system's activation order alone lagged
  // behind a switch, or never changed at all headless. Failing that, the
  // most recently activated normal window.
  int32_t space = 0;
  ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
      [&](BrowserWindowInterface* other) {
        if (other != browser && IsSharedWindow(other) &&
            other->GetSessionID().id() == last_used_window_) {
          space = GetActiveSpace(last_used_window_);
          return false;
        }
        return true;
      });
  if (!space) {
    ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
        [&](BrowserWindowInterface* other) {
          if (other != browser && IsSharedWindow(other)) {
            space = GetActiveSpace(other->GetSessionID().id());
            return false;
          }
          return true;
        });
  }
  if (space && GetSpace(space)) {
    active_space_by_window_[window_id] = space;
  }
}

// --- a window's own space --------------------------------------------------

int32_t SpacesService::CreateWindowSpace(BrowserWindowInterface* window) {
  if (!window) {
    return 0;
  }
  const int32_t window_id = window->GetSessionID().id();
  if (auto it = window_spaces_.find(window_id); it != window_spaces_.end()) {
    return it->second.id;
  }
  Space s;
  s.id = next_id_++;
  if (IsPrivateWindow(window)) {
    s.name = kPrivateSpaceName;
    s.color = kPrivateSpaceColor;
    s.emoji = kPrivateSpaceIcon;
    // Always black, in Loafer's look, whatever the theme (LOAF-589).
    s.theme = kThemeLoafer;
    private_space_ids_.insert(s.id);
  } else {
    s.name = kWindowSpaceName;
    s.color = kWindowSpaceColor;
    // The look last chosen in such a window's editor (LOAF-127), each part
    // only if it is still one a space can have.
    const base::DictValue& look = profile_->GetPrefs()->GetDict(kWindowLookPref);
    const std::string* color = look.FindString("color");
    const std::string* color2 = look.FindString("color2");
    const std::string* text = look.FindString("text");
    if (color && ParseHexColor(*color)) {
      s.color = *color;
      if (color2 && ParseHexColor(*color2)) {
        s.color2 = *color2;
      }
    }
    if (text && (*text == "auto" || *text == "light" || *text == "dark")) {
      s.text = *text;
    }
    if (const std::string* theme = look.FindString("theme");
        theme && IsThemeId(*theme)) {
      s.theme = *theme;
    }
    const std::string* oxford = look.FindString("oxford");
    s.look = SavedLookName(look.FindString("look"), oxford && *oxford == "gold");
  }
  window_spaces_[window_id] = std::move(s);
  // Put there as a restored window takes its space: painted, and the
  // sidebar told. Not SetActiveSpace(): its ShowSpace() would give the still
  // empty window a placeholder before its tab arrives.
  AdoptSpace(window_id, window_spaces_[window_id].id);
  return window_spaces_[window_id].id;
}

bool SpacesService::IsPrivateWindow(BrowserWindowInterface* window) const {
  return window && window->GetProfile()->IsOffTheRecord() &&
         window->GetProfile()->GetOriginalProfile() == profile_ &&
         window->GetType() == BrowserWindowInterface::TYPE_NORMAL;
}

bool SpacesService::HasWindowSpace(int32_t window_id) const {
  return window_spaces_.contains(window_id);
}

std::vector<const Space*> SpacesService::SpacesFor(int32_t window_id) const {
  std::vector<const Space*> out;
  if (auto it = window_spaces_.find(window_id); it != window_spaces_.end()) {
    out.push_back(&it->second);
    return out;
  }
  for (const Space& s : spaces_) {
    out.push_back(&s);
  }
  return out;
}

void SpacesService::OnBrowserActivated(BrowserWindowInterface* browser) {
  NoteUsed(browser);
  SayMalwareSwitchedOffIn(browser);
}

void SpacesService::NoteUsed(BrowserWindowInterface* window) {
  if (window && IsSharedWindow(window)) {
    last_used_window_ = window->GetSessionID().id();
  }
}

void SpacesService::OnBrowserClosed(BrowserWindowInterface* browser) {
  if (!browser) {
    return;
  }
  const int32_t window_id = browser->GetSessionID().id();
  if (window_id == last_used_window_) {
    last_used_window_ = 0;
  }
  frozen_tabs_.erase(window_id);
  frozen_pages_.erase(window_id);
  popup_space_by_window_.erase(window_id);
  popup_opener_window_.erase(window_id);
  link_windows_.erase(window_id);
  auto it = window_spaces_.find(window_id);
  if (it == window_spaces_.end()) {
    return;
  }
  if (last_removal_ && last_removal_->space_id == it->second.id) {
    last_removal_.reset();
  }
  private_space_ids_.erase(it->second.id);
  window_spaces_.erase(it);
  active_space_by_window_.erase(window_id);
  preview_look_by_window_.erase(window_id);
}

int32_t SpacesService::default_space_id() const {
  return spaces_.empty() ? 0 : spaces_.front().id;
}

int32_t SpacesService::CreateSpace(const std::string& name,
                                   const std::string& emoji,
                                   const std::string& color,
                                   const std::string& color2,
                                   const std::string& text) {
  Space s;
  s.id = next_id_++;
  s.name = name.empty() ? "Space " + base::NumberToString(spaces_.size() + 1)
                        : name;
  s.emoji = emoji;
  s.color = ParseHexColor(color) ? color : NextColor();
  if (ParseHexColor(color2)) {
    s.color2 = color2;
  }
  if (text == "light" || text == "dark") {
    s.text = text;
  }
  spaces_.push_back(std::move(s));
  NotifySpaces();
  return spaces_.back().id;
}

// --- profiles (LOAF-301) ----------------------------------------------------

const SpaceProfile* SpacesService::GetSpaceProfile(int32_t id) const {
  for (const SpaceProfile& p : space_profiles_) {
    if (p.id == id) {
      return &p;
    }
  }
  return nullptr;
}

int32_t SpacesService::CreateSpaceProfile(const std::string& name) {
  if (name.empty()) {
    return 0;
  }
  const int32_t id = next_profile_id_++;
  // The next colour along, after the ones in use.
  space_profiles_.push_back(
      {id, name, kProfileColors[space_profiles_.size() % std::size(kProfileColors)]});
  NotifySpaces();
  return id;
}

bool SpacesService::RenameSpaceProfile(int32_t id, const std::string& name) {
  if (id == 0 && !name.empty()) {
    default_profile_.name = name;
    NotifySpaces();
    return true;
  }
  for (SpaceProfile& p : space_profiles_) {
    if (p.id == id && !name.empty()) {
      p.name = name;
      NotifySpaces();
      return true;
    }
  }
  return false;
}

bool SpacesService::SetSpaceProfileColor(int32_t id, const std::string& color) {
  if (!ParseHexColor(color)) {
    return false;
  }
  if (id == 0) {
    default_profile_.color = color;
    NotifySpaces();
    return true;
  }
  for (SpaceProfile& p : space_profiles_) {
    if (p.id == id) {
      p.color = color;
      NotifySpaces();
      return true;
    }
  }
  return false;
}

void SpacesService::ClearSpaceProfileData(int32_t id) {
  if (id != 0 && !GetSpaceProfile(id)) {
    return;
  }
  if (content::StoragePartition* storage = profile_->GetStoragePartition(
          SpaceStorage(profile_, id), /*can_create=*/false)) {
    storage->ClearData(content::StoragePartition::REMOVE_DATA_MASK_ALL,
                       /*filter_builder=*/nullptr,
                       /*storage_key_policy_matcher=*/{},
                       network::mojom::CookieDeletionFilter::New(),
                       /*perform_storage_cleanup=*/true, base::Time(),
                       base::Time::Max(), base::DoNothing());
  }
}

bool SpacesService::DeleteSpaceProfile(int32_t id) {
  if (!GetSpaceProfile(id)) {
    return false;
  }
  ClearSpaceProfileData(id);  // while it's still one
  std::erase_if(space_profiles_,
                [id](const SpaceProfile& p) { return p.id == id; });
  for (Space& s : spaces_) {
    if (s.profile_id == id) {
      s.profile_id = 0;
    }
  }
  // Its own favourites go with it (LOAF-380): Settings' question said so.
  const bool had_favorites = favorites_.erase(id) > 0;
  // Its storage went from disk above. Its tabs still open keep their pages
  // until each is reopened in the default.
  NotifySpaces();
  if (had_favorites) {
    NotifyFavorites(kAllFavorites);
  }
  return true;
}

bool SpacesService::SetSpaceProfile(int32_t space_id, int32_t profile_id) {
  Space* s = FindSpace(space_id);
  if (!s || (profile_id != 0 && !GetSpaceProfile(profile_id))) {
    return false;
  }
  s->profile_id = profile_id;
  NotifySpaces();
  return true;
}

int32_t SpacesService::ProfileForSpace(int32_t space_id) const {
  const Space* s = GetSpace(space_id);
  return s && GetSpaceProfile(s->profile_id) ? s->profile_id : 0;
}

int32_t SpacesService::ProfileForTab(content::WebContents* contents) const {
  if (const SpaceTabData* data =
          contents ? SpaceTabData::FromWebContents(contents) : nullptr;
      data && data->space_id() > 0) {
    return ProfileForSpace(data->space_id());
  }
  // A popup's -- a link window's (LOAF-504) -- the space it wears.
  BrowserWindowInterface* window = WindowOf(contents);
  return window ? ProfileForSpace(LookSpace(window->GetSessionID().id()))
                : 0;
}

int32_t SpacesService::ProfileForNewTab(BrowserWindowInterface* window,
                                        content::WebContents* source) const {
  if (source && WindowOf(source) == window) {
    return ProfileForTab(source);
  }
  return window ? ProfileForSpace(LookSpace(window->GetSessionID().id()))
                : 0;
}

bool SpacesService::RenameSpace(int32_t id, const std::string& name) {
  Space* s = FindSpace(id);
  if (!s || name.empty()) {
    return false;
  }
  s->name = name;
  NotifySpaces();
  return true;
}

bool SpacesService::SetSpaceEmoji(int32_t id, const std::string& emoji) {
  Space* s = FindSpace(id);
  if (!s) {
    return false;
  }
  s->emoji = emoji;
  NotifySpaces();
  return true;
}

bool SpacesService::SetSpaceColor(int32_t id,
                                  const std::string& color,
                                  const std::string& color2) {
  Space* s = FindSpace(id);
  if (!s || !ParseHexColor(color) ||
      (!color2.empty() && !ParseHexColor(color2))) {
    return false;
  }
  s->color = color;
  s->color2 = color2;
  SaveWindowLook(id, {{"color", color}, {"color2", color2}});
  NotifySpaces();
  ApplySpaceOutlineEverywhere();
  return true;
}

bool SpacesService::SetSpaceText(int32_t id, const std::string& text) {
  Space* s = FindSpace(id);
  if (!s || (text != "auto" && text != "light" && text != "dark")) {
    return false;
  }
  s->text = text;
  SaveWindowLook(id, {{"text", text}});
  NotifySpaces();
  // The window's popups follow the choice too (LOAF-166).
  ApplySpaceOutlineEverywhere();
  return true;
}

bool SpacesService::SetSpaceTheme(int32_t id,
                                  const std::string& theme,
                                  const std::string& look) {
  Space* s = FindSpace(id);
  if (!s || private_space_ids_.contains(id) ||
      (!theme.empty() && !IsThemeId(theme)) ||
      (!look.empty() && !IsThemeId(look))) {
    return false;
  }
  if (s->theme == theme && s->look == look) {
    return true;
  }
  s->theme = theme;
  s->look = look;
  SaveWindowLook(id, {{"theme", theme},
                      {"look", look},
                      {"oxford", look == kLookOxfordGold ? "gold" : "dark"}});
  NotifySpaces();
  ApplySpaceOutlineEverywhere();
  return true;
}

std::vector<int32_t> SpacesService::SpacesWearing(
    const std::string& theme) const {
  std::vector<int32_t> out;
  for (const Space& s : spaces_) {
    if (s.theme == theme) {
      out.push_back(s.id);
    }
  }
  for (const auto& [window_id, s] : window_spaces_) {
    if (s.theme == theme) {
      out.push_back(s.id);
    }
  }
  return out;
}

void SpacesService::TakeOffTheme(const std::string& theme) {
  for (const int32_t id : SpacesWearing(theme)) {
    SetSpaceTheme(id, "", "");
  }
  // And off the next window pulled out of one.
  const std::string* next =
      profile_->GetPrefs()->GetDict(kWindowLookPref).FindString("theme");
  if (next && *next == theme) {
    ScopedDictPrefUpdate update(profile_->GetPrefs(), kWindowLookPref);
    update->Remove("theme");
    update->Remove("look");
    update->Remove("oxford");
  }
}

void SpacesService::OnThemeChanged() {
  // Nothing of a space's own changed, so nothing to save; what each shows did.
  for (Observer& o : observers_) {
    o.OnSpacesChanged();
  }
  ApplySpaceOutlineEverywhere();
}

// static
std::string SpacesService::ShownTheme(const Space& space) {
  if (space.theme.empty()) {
    return shell::Theme();
  }
  return FindTheme(space.theme) ? space.theme : kThemeLoafer;
}

namespace {

// The sidebar's rule for its text (autoDarkText() and its helpers in
// sidebar.ts), so a popup's text is the sidebar's (LOAF-166). Kept to the
// same arithmetic: the same luminance, midpoint and contrast.
constexpr SkColor kSidebarTextLight = SK_ColorWHITE;
constexpr SkColor kSidebarTextDark = SkColorSetRGB(0x0E, 0x16, 0x21);

double SidebarLuminance(SkColor c) {
  auto v = [](int channel) {
    const double x = channel / 255.0;
    return x <= 0.04045 ? x / 12.92 : std::pow((x + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * v(SkColorGetR(c)) + 0.7152 * v(SkColorGetG(c)) +
         0.0722 * v(SkColorGetB(c));
}

SkColor SidebarMidpoint(SkColor a, SkColor b) {
  auto mid = [](int x, int y) {
    return static_cast<U8CPU>(std::lround((x + y) / 2.0));
  };
  return SkColorSetRGB(mid(SkColorGetR(a), SkColorGetR(b)),
                       mid(SkColorGetG(a), SkColorGetG(b)),
                       mid(SkColorGetB(a), SkColorGetB(b)));
}

double SidebarContrast(SkColor a, SkColor b) {
  const double la = SidebarLuminance(a), lb = SidebarLuminance(b);
  return (std::max(la, lb) + 0.05) / (std::min(la, lb) + 0.05);
}

// |shown|: a space's text choice, or its theme's look (ShownLook()).
bool DarkText(std::string_view shown,
              SkColor from,
              std::optional<SkColor> to) {
  const ThemeLook* theme = FindThemeLook(shown);
  if (theme && !theme->own_colors) {
    return theme->dark_text;
  }
  const std::string_view mode = TextMode(shown);
  if (mode == "dark" || mode == "light") {
    return mode == "dark";
  }
  auto dark = [](SkColor c) { return SidebarLuminance(c) > 0.45; };
  if (!to || dark(from) == dark(*to)) {
    return dark(to ? SidebarMidpoint(from, *to) : from);
  }
  // The ends disagree: the text that reads better where it reads worst.
  auto worst = [&](SkColor text) {
    return std::min({SidebarContrast(text, from),
                     SidebarContrast(text, SidebarMidpoint(from, *to)),
                     SidebarContrast(text, *to)});
  };
  return worst(kSidebarTextDark) > worst(kSidebarTextLight);
}

}  // namespace

// static
SpaceLook SpacesService::ShownLook(const Space& space) {
  const ThemeLook* look = ShownThemeLook(ShownTheme(space), space.look);
  if (!look) {
    return {space.color, space.color2, space.text};
  }
  if (look->own_colors) {
    const std::optional<SkColor> from = ParseHexColor(space.color);
    const bool dark =
        from && DarkText(space.text, *from, ParseHexColor(space.color2));
    return {space.color, space.color2,
            OwnColorsText(look->id, dark ? "dark" : "light")};
  }
  return {ThemeColorHex(look->bg), look->bg2 ? ThemeColorHex(*look->bg2) : "",
          look->id};
}

void SpacesService::SaveWindowLook(
    int32_t space_id,
    std::initializer_list<std::pair<const char*, std::string>> values) {
  if (private_space_ids_.contains(space_id)) {
    return;
  }
  bool breakout = false;
  for (const auto& [window_id, s] : window_spaces_) {
    breakout = breakout || s.id == space_id;
  }
  if (!breakout) {
    return;  // a saved space: its own look only
  }
  ScopedDictPrefUpdate update(profile_->GetPrefs(), kWindowLookPref);
  for (const auto& [key, value] : values) {
    update->Set(key, value);
  }
}

// static
bool SpacesService::SidebarDarkText(const Space& space, const Look& look) {
  return DarkText(ShownLook(space).text, look.from, look.to);
}

// static
SpacesService::Look SpacesService::MakeLook(SkColor from,
                                            std::optional<SkColor> to,
                                            const std::string& shown) {
  Look look{from, to, FindThemeLook(shown)};
  if (const Theme* theme = ThemeOfLook(look.theme)) {
    const ThemeLook now =
        LookOn(*look.theme, from, to, DarkText(shown, from, to));
    look.pattern = shell::PatternOf(&now);
    look.line_width = theme->lines;
    if (theme->lines > 0) {
      look.line = now.line;
    }
    if (theme->shadow_kind == "hard") {
      // As themeValues() in loafer_space_colors.ts has them.
      look.hard_shadow = static_cast<int>(std::lround(theme->shadow * 0.07));
      look.shadow = now.on;
    }
  }
  return look;
}

void SpacesService::PreviewWindowColor(int32_t window_id,
                                       const std::string& color,
                                       const std::string& color2,
                                       const std::string& look,
                                       const std::optional<PatternBlend>& blend) {
  const std::optional<SkColor> parsed = ParseHexColor(color);
  if (parsed) {
    const std::optional<SkColor> to = ParseHexColor(color2);
    Look shown = MakeLook(*parsed, to, look);
    if (blend) {
      shown.pattern = shell::MixPatterns(
          MakeLook(*parsed, to, blend->from).pattern,
          MakeLook(*parsed, to, blend->to).pattern,
          std::clamp(blend->at, 0.0, 1.0));
    }
    preview_look_by_window_[window_id] = shown;
  } else if (!preview_look_by_window_.erase(window_id)) {
    return;  // nothing was being previewed
  }
  ApplySpaceOutline(window_id);
}

SkColor SpacesService::Look::Average() const {
  return to ? color_utils::AlphaBlend(from, *to, 0.5f) : from;
}

// static
std::optional<SpacesService::Look> SpacesService::LookOf(const Space& space) {
  const SpaceLook shown = ShownLook(space);
  const std::optional<SkColor> from = ParseHexColor(shown.color);
  if (!from) {
    return std::nullopt;
  }
  return MakeLook(*from, ParseHexColor(shown.color2), shown.text);
}

std::optional<SpacesService::Look> SpacesService::WindowLook(
    int32_t window_id) const {
  if (auto it = preview_look_by_window_.find(window_id);
      it != preview_look_by_window_.end()) {
    return it->second;
  }
  const Space* s = GetSpace(LookSpace(window_id));
  return s ? LookOf(*s) : std::nullopt;
}

int32_t SpacesService::LookSpace(int32_t window_id) const {
  if (auto it = popup_space_by_window_.find(window_id);
      it != popup_space_by_window_.end() && GetSpace(it->second)) {
    return it->second;
  }
  return GetActiveSpace(window_id);
}

const ThemeLook* SpacesService::WindowThemeLook(int32_t window_id) const {
  const std::optional<Look> look = WindowLook(window_id);
  return look ? look->theme.get() : nullptr;
}

std::optional<std::pair<SkColor, std::optional<SkColor>>>
SpacesService::WindowColors(int32_t window_id) const {
  const std::optional<Look> look = WindowLook(window_id);
  if (!look) {
    return std::nullopt;
  }
  return std::make_pair(look->from, look->to);
}

shell::SpacePattern SpacesService::WindowPattern(int32_t window_id) const {
  const std::optional<Look> look = WindowLook(window_id);
  return look ? look->pattern : shell::SpacePattern();
}

SpacesService::Edge SpacesService::WindowEdge(int32_t window_id) const {
  const std::optional<Look> look = WindowLook(window_id);
  if (!look || !look->line) {
    return {};
  }
  return {look->line, look->line_width, look->shadow, look->hard_shadow};
}

bool SpacesService::WindowDarkText(int32_t window_id) const {
  const std::optional<Look> look = WindowLook(window_id);
  const Space* s = GetSpace(LookSpace(window_id));
  return look && s && SidebarDarkText(*s, *look);
}

std::optional<SkColor> SpacesService::WindowColor(int32_t window_id) const {
  const std::optional<Look> look = WindowLook(window_id);
  return look ? std::optional<SkColor>(look->Average()) : std::nullopt;
}

void SpacesService::ApplySpaceOutline(int32_t window_id, bool cross_fade) {
  for (BrowserWindowInterface* window : GetAllBrowserWindowInterfaces()) {
    if (!window || window->GetSessionID().id() != window_id) {
      continue;
    }
    BrowserView* view = BrowserView::GetBrowserViewForBrowser(window);
    if (!view) {
      continue;
    }
    const std::optional<Look> look = WindowLook(window_id);
    if (look) {
      // Everything that can show through the margin has to be the space's
      // colour exactly, or the band reads as a mismatched border against the
      // sidebar: BrowserView, and the widget's own background, which
      // Chromium otherwise sets to the toolbar colour. Not
      // contents_container(): on M153 that returns the page view itself, and
      // painting it would flash the space colour inside a page while it
      // loads.
      //
      // A gradient space (LOAF-73) is one gradient across the whole window.
      // The sidebar is see-through, so the same paint runs behind it and
      // around the page with no seam. The widget's own background cannot be
      // a gradient and only shows while resizing: it takes the midpoint.
      //
      // Kept while it already paints these colours: this runs again for a
      // tab inserted or a popup's change, and a new one would cut a space
      // switch's cross-fade short (LOAF-341). On a switch the new one fades
      // in from what the window shows now -- mid-fade, from where that fade
      // had got to.
      WindowBackground* current =
          view->background() ? view->background()->AsA<WindowBackground>()
                             : nullptr;
      if (!current || !current->Shows(look->from, look->to, look->line,
                                      look->line_width, look->pattern)) {
        auto next = std::make_unique<WindowBackground>(
            look->from, look->to, look->line, look->line_width,
            look->pattern, view);
        if (cross_fade && current) {
          next->FadeFrom(current->Now(), current->PatternNow());
        }
        view->SetBackground(std::move(next));
      }
      if (views::Widget* widget = view->GetWidget()) {
        widget->SetBackgroundColor(look->Average());
      }
    } else {
      view->SetBackground(nullptr);
    }
    // Chromium's own surfaces in this window -- its menus, bubbles and
    // dialogs, which inherit the window's colours -- in the space's too
    // (LOAF-14, LOAF-131): the window's user colour, which
    // AddLoaferSpaceColorMixer turns into the sidebar's menu colours. Per
    // window, where the profile's theme was last-switch-wins for all of
    // them. Always: "Colour the window too" went, they are to follow
    // the space (LOAF-195). The saved colour, not a preview: each change
    // re-themes every view in the window and its pages' colours, too much
    // for a drag.
    if (views::Widget* widget = view->GetWidget()) {
      const Space* active = GetSpace(LookSpace(window_id));
      const std::optional<Look> saved = active ? LookOf(*active) : std::nullopt;
      std::optional<SkColor> user_color;
      if (saved) {
        // Marked with the sidebar's text choice (LOAF-166) and the theme's
        // look, which AddLoaferSpaceColorMixer reads back for the popups.
        user_color = SkColorSetA(
            saved->Average(),
            LoaferSpaceMark(SidebarDarkText(*active, *saved), saved->theme));
      }
      if (widget->user_color_override() != user_color) {
        widget->SetUserColorOverride(user_color);
      }
    }
    // Out over the page, its edge is the theme's (LOAF-597).
    if (LoaferSidebarPeek* peek = LoaferSidebarPeek::ForBrowser(window)) {
      peek->LookChanged();
    }
    // The hairline is redundant now that the margin itself is the border.
    LoaferSpaceOutlineView::SetFor(view, std::nullopt);
    view->SchedulePaint();
    // An empty window follows the space too (LOAF-66).
    TabStripModel* model = window->GetTabStripModel();
    for (int i = 0; model && i < model->count(); ++i) {
      content::WebContents* contents = model->GetWebContentsAt(i);
      if (loafer::shell::IsPlaceholderTab(contents)) {
        const std::optional<Look> tint = PlaceholderTintFor(window_id);
        loafer::shell::SetPlaceholderTint(
            contents, tint ? std::optional<SkColor>(tint->from) : std::nullopt,
            tint ? tint->to : std::nullopt);
        // And is that space's: left another's, a page typed into it, or a tab
        // opened over it, had that one's logins (LOAF-681).
        const SpaceTabData* data = SpaceTabData::FromWebContents(contents);
        auto active = active_space_by_window_.find(window_id);
        if (data && data->space_id() &&
            active != active_space_by_window_.end() &&
            data->space_id() != active->second) {
          TagTab(contents, active->second);
        }
      }
    }
    return;
  }
}

std::optional<SpacesService::Look> SpacesService::PlaceholderTintFor(
    int32_t window_id) const {
  const std::optional<Look> look = WindowLook(window_id);
  if (!look) {
    return std::nullopt;
  }
  if (look->theme) {
    return look;
  }
  const float lighten = loafer::shell::EmptyPageLighten();
  Look tint{color_utils::AlphaBlend(SK_ColorWHITE, look->from, lighten)};
  if (look->to) {
    tint.to = color_utils::AlphaBlend(SK_ColorWHITE, *look->to, lighten);
  }
  return tint;
}

void SpacesService::TintPlaceholder(content::WebContents* contents) {
  if (!contents) {
    return;
  }
  const SessionID window_id =
      sessions::SessionTabHelper::IdForWindowContainingTab(contents);
  if (!window_id.is_valid()) {
    return;
  }
  const std::optional<Look> tint = PlaceholderTintFor(window_id.id());
  loafer::shell::SetPlaceholderTint(
      contents, tint ? std::optional<SkColor>(tint->from) : std::nullopt,
      tint ? tint->to : std::nullopt);
}

void SpacesService::NotePopupOpened(content::WebContents* opener,
                                    BrowserWindowInterface* popup) {
  if (!opener || !popup ||
      popup->GetType() != BrowserWindowInterface::TYPE_POPUP) {
    return;
  }
  const SessionID opener_window =
      sessions::SessionTabHelper::IdForWindowContainingTab(opener);
  int32_t space = 0;
  if (opener_window.is_valid() &&
      (popup_space_by_window_.contains(opener_window.id()) ||
       HasWindowSpace(opener_window.id()))) {
    // Opened from another popup, or from a window with a space of its own
    // (a private window, a dragged-out one): that window's colours.
    space = LookSpace(opener_window.id());
  } else if (SpaceTabData::FromWebContents(opener)) {
    space = GetTabSpace(opener);
  } else if (opener_window.is_valid()) {
    space = GetActiveSpace(opener_window.id());
  }
  if (!space || !GetSpace(space)) {
    return;
  }
  const int32_t popup_id = popup->GetSessionID().id();
  if (opener_window.is_valid()) {
    popup_opener_window_[popup_id] = opener_window.id();
  }
  popup_space_by_window_[popup_id] = space;
  ApplySpaceOutline(popup_id);
}

void SpacesService::NoteLinkWindow(BrowserWindowInterface* window) {
  if (!window || window->GetType() != BrowserWindowInterface::TYPE_POPUP) {
    return;
  }
  link_windows_.insert(window->GetSessionID().id());
}

bool SpacesService::IsLinkWindow(int32_t window_id) const {
  return link_windows_.contains(window_id);
}

void SpacesService::OpenPopupAsTab(BrowserWindowInterface* popup,
                                   int32_t chosen_space) {
  if (!popup || popup->GetType() != BrowserWindowInterface::TYPE_POPUP) {
    return;
  }
  TabStripModel* from = popup->GetTabStripModel();
  const int index = from ? from->active_index() : TabStripModel::kNoTab;
  if (index == TabStripModel::kNoTab) {
    return;
  }
  const int32_t popup_id = popup->GetSessionID().id();
  const int32_t space = chosen_space && GetSpace(chosen_space)
                            ? chosen_space
                            : LookSpace(popup_id);
  Profile* profile = popup->GetProfile();
  // A normal window of the popup's own profile: a private popup's page
  // stays private.
  auto usable = [&](BrowserWindowInterface* w) {
    return w && w != popup &&
           w->GetType() == BrowserWindowInterface::TYPE_NORMAL &&
           w->GetProfile() == profile;
  };
  BrowserWindowInterface* target = nullptr;
  if (auto it = popup_opener_window_.find(popup_id);
      it != popup_opener_window_.end()) {
    ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
        [&](BrowserWindowInterface* w) {
          if (w->GetSessionID().id() == it->second && usable(w)) {
            target = w;
            return false;
          }
          return true;
        });
  }
  if (!target) {
    ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
        [&](BrowserWindowInterface* w) {
          if (usable(w)) {
            target = w;
            return false;
          }
          return true;
        });
  }
  bool created = false;
  if (!target) {
    target = CreateBrowserWindow(
        BrowserWindowCreateParams(profile, /*from_user_gesture=*/true));
    created = !!target;
  }
  if (!target) {
    return;
  }
  std::unique_ptr<tabs::TabModel> tab = from->DetachTabAtForInsertion(index);
  content::WebContents* contents = tab->GetContents();
  TabStripModel* to = target->GetTabStripModel();
  to->InsertDetachedTabAt(to->count(), std::move(tab), AddTabTypes::ADD_ACTIVE);
  // Shown in the space it came from, where that space fits the window (a
  // private window's black space only in its own window).
  const int32_t target_id = target->GetSessionID().id();
  if (GetSpace(space) && SpaceFitsWindow(space, target_id)) {
    MoveTabToSpace(contents, space, /*whole_split=*/false);
    if (GetActiveSpace(target_id) != space) {
      SetActiveSpace(target, space);
    }
  }
  if (const int at = to->GetIndexOfWebContents(contents);
      at != TabStripModel::kNoTab) {
    to->ActivateTabAt(at);
  }
  if (created) {
    target->GetWindow()->Show();
  } else {
    target->GetWindow()->Activate();
  }
}

void SpacesService::ApplySpaceOutlineEverywhere() {
  for (BrowserWindowInterface* window : GetAllBrowserWindowInterfaces()) {
    if (window) {
      ApplySpaceOutline(window->GetSessionID().id());
    }
  }
}

bool SpacesService::DeleteSpace(int32_t id) {
  if (spaces_.size() <= 1 || !FindSpace(id) || OwnerOf(id)) {
    return false;
  }
  // A window that never switched space explicitly shows the default space,
  // so deleting the default moves it too, without it being listed below.
  bool switched = default_space_id() == id;
  std::erase_if(spaces_, [id](const Space& s) { return s.id == id; });
  const int32_t fallback = default_space_id();
  // Move every window that was in the deleted space to the fallback.
  std::vector<int32_t> moved;
  for (auto& [window_id, active] : active_space_by_window_) {
    if (active == id) {
      active = fallback;
      moved.push_back(window_id);
      switched = true;
    }
  }
  // Repaint the way SetActiveSpace does before telling anyone: otherwise the
  // sidebar follows (it listens to OnActiveSpaceChanged) while the margin and
  // an empty window's page keep the deleted space's colour (LOAF-67).
  if (switched) {
    ApplySpaceOutlineEverywhere();
  }
  for (int32_t window_id : moved) {
    // Its tabs now count as the fallback's; show that space's latest.
    ShowSpace(FindWindow(window_id), fallback);
    for (Observer& o : observers_) {
      o.OnActiveSpaceChanged(window_id, fallback);
    }
  }
  // Tabs are retagged lazily: GetTabSpace() maps unknown ids to the default
  // space, and the next MoveTabToSpace persists the new id.
  NotifySpaces();
  return true;
}

bool SpacesService::ReorderSpace(int32_t id, int index) {
  auto it = std::ranges::find_if(spaces_,
                                 [id](const Space& s) { return s.id == id; });
  if (it == spaces_.end()) {
    return false;
  }
  Space moved = std::move(*it);
  spaces_.erase(it);
  index = std::clamp(index, 0, static_cast<int>(spaces_.size()));
  spaces_.insert(spaces_.begin() + index, std::move(moved));
  NotifySpaces();
  return true;
}

// --- active space ----------------------------------------------------------

int32_t SpacesService::GetActiveSpace(int32_t window_id) const {
  if (auto own = window_spaces_.find(window_id); own != window_spaces_.end()) {
    return own->second.id;
  }
  auto it = active_space_by_window_.find(window_id);
  if (it != active_space_by_window_.end() && GetSpace(it->second)) {
    return it->second;
  }
  return default_space_id();
}

void SpacesService::SetActiveSpace(BrowserWindowInterface* window,
                                   int32_t space_id) {
  if (!window || !GetSpace(space_id) ||
      !SpaceFitsWindow(space_id, window->GetSessionID().id())) {
    return;
  }
  const int32_t window_id = window->GetSessionID().id();
  // Switching a window's space is using it, as clicking it is (LOAF-173).
  NoteUsed(window);
  if (GetActiveSpace(window_id) == space_id &&
      active_space_by_window_.count(window_id)) {
    return;
  }
  // The space it leaves was on screen until now (LOAF-233).
  space_last_shown_[GetActiveSpace(window_id)] = base::TimeTicks::Now();
  active_space_by_window_[window_id] = space_id;
  Unfreeze(window_id);  // another space: the picture was of this one's tab
  // Cross-faded to the new space's colours (LOAF-341). Not after a swipe,
  // whose preview has the window in them already.
  ApplySpaceOutline(window_id, /*cross_fade=*/true);
  ShowSpace(window, space_id);
  for (Observer& o : observers_) {
    o.OnActiveSpaceChanged(window_id, space_id);
  }
}

BrowserWindowInterface* SpacesService::FindWindow(int32_t window_id) const {
  for (BrowserWindowInterface* window : GetAllBrowserWindowInterfaces()) {
    if (window && window->GetSessionID().id() == window_id) {
      return window;
    }
  }
  return nullptr;
}

void SpacesService::ShowSpace(BrowserWindowInterface* window,
                              int32_t space_id) {
  TabStripModel* model = window ? window->GetTabStripModel() : nullptr;
  if (!model) {
    return;
  }
  // The space's most recently used tab: Chromium keeps the last-active time
  // per tab, so nothing needs tracking here and it stays right across closes
  // and moves. The placeholder belongs to no space.
  int best = TabStripModel::kNoTab;
  int placeholder = TabStripModel::kNoTab;
  base::TimeTicks best_time;
  for (int i = 0; i < model->count(); ++i) {
    content::WebContents* contents = model->GetWebContentsAt(i);
    if (loafer::shell::IsPlaceholderTab(contents)) {
      if (placeholder == TabStripModel::kNoTab) {
        placeholder = i;
      }
      continue;
    }
    if (GetTabSpace(contents) != space_id) {
      continue;
    }
    const base::TimeTicks used = contents->GetLastActiveTimeTicks();
    if (best == TabStripModel::kNoTab || used > best_time) {
      best = i;
      best_time = used;
    }
  }
  if (best != TabStripModel::kNoTab) {
    if (best != model->active_index()) {
      model->ActivateTabAt(best);
    }
    return;
  }
  // An empty space shows the empty window. One placeholder per window is
  // reused for every empty space; it moves into this space first, so what is
  // typed into the command bar becomes a tab of this space.
  if (placeholder != TabStripModel::kNoTab) {
    TagTab(model->GetWebContentsAt(placeholder), space_id);
    model->ActivateTabAt(placeholder);
    return;
  }
  if (model->delegate()) {
    // Tagged with the (already switched) active space and marked as the
    // placeholder on insertion.
    model->delegate()->AddTabAt(loafer::shell::StartupPlaceholderURL(), -1,
                                /*foreground=*/true);
  }
}

void SpacesService::CycleSpace(BrowserWindowInterface* window, int delta) {
  if (!window || spaces_.empty() ||
      HasWindowSpace(window->GetSessionID().id())) {
    return;  // a window's own space is the only one it has
  }
  const int32_t current = GetActiveSpace(window->GetSessionID().id());
  int pos = 0;
  for (size_t i = 0; i < spaces_.size(); ++i) {
    if (spaces_[i].id == current) {
      pos = static_cast<int>(i);
    }
  }
  const int n = static_cast<int>(spaces_.size());
  pos = ((pos + delta) % n + n) % n;
  SetActiveSpace(window, spaces_[pos].id);
}

// --- keys (LOAF-186) --------------------------------------------------------

void SpacesService::SelectSpace(BrowserWindowInterface* window, int index) {
  if (!window || index < 0) {
    return;
  }
  const std::vector<const Space*> listed =
      SpacesFor(window->GetSessionID().id());
  if (index < static_cast<int>(listed.size())) {
    SetActiveSpace(window, listed[index]->id);
  }
}

int32_t SpacesService::PinTab(int32_t space_id,
                              content::WebContents* contents,
                              int32_t folder_id,
                              int32_t position) {
  if (!contents) {
    return 0;
  }
  // A closed pin's page opened here hasn't committed yet: its URL is the
  // one it is going to.
  GURL url = contents->GetLastCommittedURL();
  if (url.is_empty()) {
    url = contents->GetVisibleURL();
  }
  // Always a pin of its own, even where another pin has the URL (LOAF-105).
  const int32_t pin_id =
      AddPin(space_id, url, base::UTF16ToUTF8(contents->GetTitle()), folder_id,
             position);
  if (pin_id) {
    BindTabToPin(contents, pin_id);
    // A renamed tab gives the pin its name (LOAF-101).
    const std::string name = GetTabName(contents);
    const SpacePin* pin = FindPin(space_id, pin_id);
    if (!name.empty() && pin && pin->name.empty()) {
      RenamePin(space_id, pin_id, name);
    }
  }
  return pin_id;
}

void SpacesService::ClearSpaceTabs(BrowserWindowInterface* window,
                                   int32_t space_id) {
  if (!window) {
    return;
  }
  // Collect first: closing shifts indices.
  std::vector<content::WebContents*> victims;
  for (BrowserWindowInterface* listed : ListedWindows(window)) {
    TabStripModel* model = listed->GetTabStripModel();
    for (int i = 0; model && i < model->count(); ++i) {
      content::WebContents* contents = model->GetWebContentsAt(i);
      if (contents && !model->IsTabInForeground(i) && !model->IsTabPinned(i) &&
          GetTabSpace(contents) == space_id) {
        victims.push_back(contents);
      }
    }
  }
  for (content::WebContents* contents : victims) {
    BrowserWindowInterface* owner = WindowOf(contents);
    TabStripModel* model = owner ? owner->GetTabStripModel() : nullptr;
    const int index =
        model ? model->GetIndexOfWebContents(contents) : TabStripModel::kNoTab;
    if (index != TabStripModel::kNoTab) {
      model->CloseWebContentsAt(index, TabCloseTypes::CLOSE_USER_GESTURE);
    }
  }
}

void SpacesService::RunKeyCommand(BrowserWindowInterface* window,
                                  int command_id) {
  TabStripModel* model = window ? window->GetTabStripModel() : nullptr;
  if (!model) {
    return;
  }
  const int32_t window_id = window->GetSessionID().id();
  if (command_id >= IDC_LOAFER_SELECT_SPACE_1 &&
      command_id <= IDC_LOAFER_SELECT_SPACE_9) {
    SelectSpace(window, command_id - IDC_LOAFER_SELECT_SPACE_1);
    return;
  }
  if (command_id == IDC_LOAFER_CLEAR_SPACE) {
    ClearSpaceTabs(window, GetActiveSpace(window_id));
    return;
  }
  // Unloading on demand (LOAF-401): the tab on screen is never unloaded.
  if (command_id == IDC_LOAFER_UNLOAD_OTHER_TABS) {
    UnloadTabs(TabsExcept(window, model->GetActiveWebContents()));
    return;
  }
  if (command_id == IDC_LOAFER_UNLOAD_SPACE) {
    UnloadTabs(SpaceTabs(window, GetActiveSpace(window_id)));
    return;
  }
  tabs::TabInterface* tab = model->GetActiveTab();
  content::WebContents* contents = tab ? tab->GetContents() : nullptr;
  if (!contents || loafer::shell::IsPlaceholderTab(contents)) {
    return;  // the empty window has nothing to pin or split
  }
  if (command_id == IDC_LOAFER_TOGGLE_PIN) {
    // Pins are saved with the spaces: none in a private window (LOAF-140)
    // or a window's own space (LOAF-124), as in the sidebar's menu.
    if (IsPrivateWindow(window) || HasWindowSpace(window_id)) {
      return;
    }
    const int32_t space_id = GetTabSpace(contents);
    if (const int32_t pin_id = GetTabPin(contents)) {
      // Unpinned, its tab stays open, a Today tab (as the sidebar's Unpin).
      if (const Space* space = GetSpace(space_id)) {
        for (size_t i = 0; i < space->pins.size(); ++i) {
          if (space->pins[i].id == pin_id) {
            RemovePin(space_id, static_cast<int>(i));
            break;
          }
        }
      }
    } else {
      PinTab(space_id, contents, /*folder_id=*/0, /*position=*/-1);
    }
    return;
  }
  std::optional<split_tabs::SplitTabId> split = tab->GetSplit();
  if (!split) {
    return;
  }
  if (command_id == IDC_LOAFER_CLOSE_SPLIT) {
    // Separated: both halves stay open as tabs (the split's own menu).
    model->RemoveSplit(*split);
    return;
  }
  if (command_id == IDC_LOAFER_FOCUS_SPLIT_1 ||
      command_id == IDC_LOAFER_FOCUS_SPLIT_2) {
    const split_tabs::SplitTabData* data = model->GetSplitData(*split);
    if (!data) {
      return;
    }
    const std::vector<tabs::TabInterface*> halves = data->ListTabs();
    const size_t half = command_id == IDC_LOAFER_FOCUS_SPLIT_1 ? 0 : 1;
    if (half < halves.size()) {
      const int index = model->GetIndexOfTab(halves[half]);
      if (index != TabStripModel::kNoTab) {
        model->ActivateTabAt(index);
      }
    }
  }
}

std::vector<tabs::TabInterface*> SpacesService::TabsInSidebarOrder(
    BrowserWindowInterface* window) const {
  std::vector<tabs::TabInterface*> order;
  TabStripModel* model = window ? window->GetTabStripModel() : nullptr;
  const Space* s =
      window ? GetSpace(GetActiveSpace(window->GetSessionID().id())) : nullptr;
  if (!model || !s) {
    return order;
  }
  // Every window's the sidebar lists, as it lists them (LOAF-129): the
  // shared list, not only this window's strip.
  std::vector<tabs::TabInterface*> in_space;
  for (tabs::TabInterface* tab : ListedTabs(window)) {
    if (GetTabSpace(tab->GetContents()) == s->id) {
      in_space.push_back(tab);
    }
  }
  // In the shared order the sidebar lists them by (LOAF-129).
  std::stable_sort(in_space.begin(), in_space.end(),
                   [](tabs::TabInterface* a, tabs::TabInterface* b) {
                     const SpaceTabData* da =
                         SpaceTabData::FromWebContents(a->GetContents());
                     const SpaceTabData* db =
                         SpaceTabData::FromWebContents(b->GetContents());
                     const bool ha = da && da->has_order();
                     const bool hb = db && db->has_order();
                     if (ha != hb) {
                       return ha;
                     }
                     return ha && da->order() < db->order();
                   });
  // The pinned area, as the sidebar walks it: each level's pins and folders
  // by position, a folder's contents right after it. A pin shows its first
  // bound tab, as the sidebar's liveOf() does.
  std::set<tabs::TabInterface*> listed;
  auto walk = [&](auto& self, int32_t parent) -> void {
    struct Item {
      int32_t position;
      bool is_folder;
      int32_t id;
    };
    std::vector<Item> items;
    for (const SpaceFolder& f : s->folders) {
      if (f.parent_id == parent) {
        items.push_back({f.position, true, f.id});
      }
    }
    for (const SpacePin& p : s->pins) {
      if (p.folder_id == parent) {
        items.push_back({p.position, false, p.id});
      }
    }
    std::stable_sort(items.begin(), items.end(),
                     [](const Item& a, const Item& b) {
                       return a.position < b.position;
                     });
    for (const Item& item : items) {
      if (item.is_folder) {
        self(self, item.id);
        continue;
      }
      for (tabs::TabInterface* tab : in_space) {
        if (!listed.contains(tab) && GetTabPin(tab->GetContents()) == item.id) {
          order.push_back(tab);
          listed.insert(tab);
          break;
        }
      }
    }
  };
  walk(walk, 0);
  for (tabs::TabInterface* tab : in_space) {
    if (!listed.contains(tab)) {
      order.push_back(tab);
    }
  }
  return order;
}

bool SpacesService::HandleTabSelectionCommand(
    BrowserWindowInterface* window,
    int command_id,
    bool mru,
    const TabStripUserGestureDetails& gesture) {
  const bool next =
      command_id == IDC_SELECT_NEXT_TAB ||
      (command_id == IDC_CYCLE_TO_NEXT_TAB && !mru);
  const bool previous =
      command_id == IDC_SELECT_PREVIOUS_TAB ||
      (command_id == IDC_CYCLE_TO_PREV_TAB && !mru);
  const bool nth =
      command_id >= IDC_SELECT_TAB_0 && command_id <= IDC_SELECT_TAB_7;
  const bool last = command_id == IDC_SELECT_LAST_TAB;
  if (!next && !previous && !nth && !last) {
    return false;
  }
  TabStripModel* model = window ? window->GetTabStripModel() : nullptr;
  if (!model) {
    return false;
  }
  const std::vector<tabs::TabInterface*> order = TabsInSidebarOrder(window);
  if (order.empty()) {
    return true;  // an empty space: nothing to switch to, and no other space's
  }
  const int n = static_cast<int>(order.size());
  const auto at = std::find(order.begin(), order.end(), model->GetActiveTab());
  const int current =
      at == order.end() ? -1 : static_cast<int>(at - order.begin());
  int target;
  if (next) {
    target = (current + 1) % n;  // from outside the list: the first
  } else if (previous) {
    target = current < 0 ? n - 1 : (current - 1 + n) % n;
  } else if (nth) {
    target = command_id - IDC_SELECT_TAB_0;
    if (target >= n) {
      return true;
    }
  } else {
    target = n - 1;
  }
  if (target == current) {
    return true;
  }
  if (order[target]->GetBrowserWindowInterface() != window) {
    // In another window: brought here, as a click on it in the sidebar
    // does, leaving a picture there if it was on screen (LOAF-129).
    const int index =
        PullTab(order[target]->GetContents(), window, /*leave_picture=*/true);
    if (index != TabStripModel::kNoTab) {
      model->ActivateTabAt(index, gesture);
    }
    return true;
  }
  model->ActivateTab(order[target], gesture);
  return true;
}

// --- tabs ------------------------------------------------------------------

int32_t SpacesService::GetTabSpace(content::WebContents* contents) const {
  const SpaceTabData* data =
      contents ? SpaceTabData::FromWebContents(contents) : nullptr;
  if (data && GetSpace(data->space_id())) {
    return data->space_id();
  }
  return default_space_id();
}

content::WebContents* SpacesService::MoveTabToSpace(
    content::WebContents* contents,
    int32_t space_id,
    bool whole_split) {
  if (!contents || !GetSpace(space_id)) {
    return contents;
  }
  // To another profile, each half reopens on its own: out of the split
  // first (LOAF-301).
  const bool reopens = MoveReopens(contents, space_id);
  // Both halves of a split are one space's (LOAF-110): the split goes whole,
  // or this half leaves it first.
  if (tabs::TabInterface* tab = tabs::TabInterface::MaybeGetFromContents(contents);
      tab && tab->IsSplit() && tab->GetBrowserWindowInterface()) {
    TabStripModel* model = tab->GetBrowserWindowInterface()->GetTabStripModel();
    const split_tabs::SplitTabId split = *tab->GetSplit();
    if (reopens) {
      std::vector<content::WebContents*> others;
      if (const split_tabs::SplitTabData* data = model->GetSplitData(split)) {
        for (tabs::TabInterface* half : data->ListTabs()) {
          if (half != tab) {
            others.push_back(half->GetContents());
          }
        }
      }
      model->RemoveSplit(split);
      if (whole_split) {
        for (content::WebContents* other : others) {
          MoveTabToSpace(other, space_id);
        }
      }
    } else if (!whole_split) {
      model->RemoveSplit(split);
    } else if (const split_tabs::SplitTabData* data = model->GetSplitData(split)) {
      for (tabs::TabInterface* half : data->ListTabs()) {
        if (half != tab) {
          MoveTabToSpace(half->GetContents(), space_id);
        }
      }
    }
  }
  // Only to a space its window shows: a window's own space, or in a window
  // without one, a saved space (LOAF-124).
  const SessionID window =
      sessions::SessionTabHelper::IdForWindowContainingTab(contents);
  if (window.is_valid() && !SpaceFitsWindow(space_id, window.id())) {
    return contents;
  }
  if (reopens) {
    return ReopenInSpace(contents, space_id);
  }
  TagTab(contents, space_id);
  for (Observer& o : observers_) {
    o.OnTabSpaceChanged(contents);
  }
  return contents;
}

// --- moving across profiles (LOAF-301) ----------------------------------------

SpacesService::HeldTab::HeldTab() = default;
SpacesService::HeldTab::HeldTab(HeldTab&&) = default;
SpacesService::HeldTab& SpacesService::HeldTab::operator=(HeldTab&&) = default;
SpacesService::HeldTab::~HeldTab() = default;

bool SpacesService::MoveReopens(content::WebContents* contents,
                                int32_t space_id) const {
  if (!contents || profile_->IsOffTheRecord() || !GetSpace(space_id)) {
    return false;
  }
  const GURL url = contents->GetLastCommittedURL().is_empty()
                       ? contents->GetVisibleURL()
                       : contents->GetLastCommittedURL();
  const int32_t want = UsesSpaceStorage(url) ? ProfileForSpace(space_id) : 0;
  return SpaceProfileOf(contents) != want;
}

SpacesService::MoveLoss SpacesService::WhatMoveLoses(
    content::WebContents* contents,
    int32_t space_id,
    bool whole_split) const {
  std::vector<content::WebContents*> moving = {contents};
  if (tabs::TabInterface* tab =
          contents ? tabs::TabInterface::MaybeGetFromContents(contents)
                   : nullptr;
      whole_split && tab && tab->IsSplit() && tab->GetBrowserWindowInterface()) {
    if (const split_tabs::SplitTabData* data =
            tab->GetBrowserWindowInterface()->GetTabStripModel()->GetSplitData(
                *tab->GetSplit())) {
      for (tabs::TabInterface* half : data->ListTabs()) {
        if (half != tab) {
          moving.push_back(half->GetContents());
        }
      }
    }
  }
  if (!profile_->GetPrefs()->GetBoolean(kAskBeforeMovingLivePref)) {
    return MoveLoss::kNothing;
  }
  for (content::WebContents* c : moving) {
    if (!MoveReopens(c, space_id)) {
      continue;
    }
    scoped_refptr<MediaStreamCaptureIndicator> capture =
        MediaCaptureDevicesDispatcher::GetInstance()
            ->GetMediaStreamCaptureIndicator();
    if (c->IsCurrentlyAudible() || c->HasPictureInPictureVideo() ||
        (capture && (capture->IsCapturingUserMedia(c) ||
                     capture->IsBeingMirrored(c) ||
                     capture->IsCapturingWindow(c) ||
                     capture->IsCapturingDisplay(c)))) {
      return MoveLoss::kLive;
    }
  }
  return MoveLoss::kNothing;
}

content::WebContents* SpacesService::ReopenInSpace(
    content::WebContents* contents,
    int32_t space_id) {
  BrowserWindowInterface* window = WindowOf(contents);
  TabStripModel* strip = window ? window->GetTabStripModel() : nullptr;
  if (!strip) {
    return nullptr;
  }
  const GURL url = contents->GetLastCommittedURL().is_empty()
                       ? contents->GetVisibleURL()
                       : contents->GetLastCommittedURL();
  // One undo at a time, as the sidebar's bar: an earlier one is final now.
  DropHeldTab();
  scoped_refptr<content::SiteInstance> site;
  if (UsesSpaceStorage(url) && ProfileForSpace(space_id) > 0) {
    site = content::SiteInstance::CreateForFixedStoragePartition(
        profile_, url, SpaceStorage(profile_, ProfileForSpace(space_id)));
  } else {
    site = content::SiteInstance::Create(profile_);
  }
  content::WebContents::CreateParams params(profile_, site);
  params.initially_hidden = true;
  std::unique_ptr<content::WebContents> fresh =
      content::WebContents::Create(params);
  content::WebContents* raw = fresh.get();
  // Tagged before it's in, so it's placed as the space's tab it is.
  SpaceTabData::CreateForWebContents(raw);
  SpaceTabData::FromWebContents(raw)->set_space_id(space_id);
  if (const SpaceTabData* old = SpaceTabData::FromWebContents(contents)) {
    SpaceTabData::FromWebContents(raw)->set_name(old->name());
  }
  const int index = strip->GetIndexOfWebContents(contents);
  const bool active = strip->active_index() == index;
  strip->InsertWebContentsAt(index + 1, std::move(fresh),
                             active ? AddTabTypes::ADD_ACTIVE
                                    : AddTabTypes::ADD_NONE);
  raw->GetController().LoadURL(url, content::Referrer(),
                               ui::PAGE_TRANSITION_AUTO_BOOKMARK,
                               std::string());
  // The original, out of sight and quiet, as it was for Undo.
  held_.window_id = window->GetSessionID().id();
  held_.was_muted = contents->IsAudioMuted();
  held_.fresh = raw->GetWeakPtr();
  const int at = strip->GetIndexOfWebContents(contents);
  held_.tab_id = strip->GetTabAtIndex(at)->GetHandle().raw_value();
  // Chromium's own way out of a tab strip for a window of another kind: the
  // tab and its features end, the page stays (LOAF-578).
  held_.contents = strip->DetachWebContentsAtForInsertion(at);
  contents->SetAudioMuted(true);
  contents->WasHidden();
  held_timer_.Start(FROM_HERE, kReopenUndo,
                    base::BindOnce(&SpacesService::DropHeldTab,
                                   base::Unretained(this)));
  PersistTag(raw);
  for (Observer& o : observers_) {
    o.OnTabSpaceChanged(raw);
    o.OnTabReopened(raw, space_id);
  }
  return raw;
}

content::WebContents* SpacesService::OpenAsleep(int32_t space_id,
                                               const GURL& url,
                                               const std::u16string& title,
                                               const std::string& device) {
  TabStripModel* strip = nullptr;
  ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
      [&](BrowserWindowInterface* window) {
        if (window->GetProfile() == profile_ &&
            window->GetType() == BrowserWindowInterface::TYPE_NORMAL &&
            SpaceFitsWindow(space_id, window->GetSessionID().id())) {
          strip = window->GetTabStripModel();
          return false;
        }
        return true;
      });
  if (!strip || !GetSpace(space_id) || !url.SchemeIsHTTPOrHTTPS()) {
    return nullptr;
  }
  scoped_refptr<content::SiteInstance> site;
  if (UsesSpaceStorage(url) && ProfileForSpace(space_id) > 0) {
    site = content::SiteInstance::CreateForFixedStoragePartition(
        profile_, url, SpaceStorage(profile_, ProfileForSpace(space_id)));
  } else {
    site = content::SiteInstance::Create(profile_);
  }
  content::WebContents::CreateParams params(profile_, site);
  params.initially_hidden = true;
  std::unique_ptr<content::WebContents> fresh =
      content::WebContents::Create(params);
  content::WebContents* raw = fresh.get();
  // As a restored tab: the entry is there, the page loads when it's shown.
  std::unique_ptr<content::NavigationEntry> entry =
      content::NavigationController::CreateNavigationEntry(
          url, content::Referrer(), std::nullopt, std::nullopt,
          ui::PAGE_TRANSITION_AUTO_BOOKMARK, false, std::string(), profile_,
          nullptr);
  entry->SetTitle(title);
  std::vector<std::unique_ptr<content::NavigationEntry>> entries;
  entries.push_back(std::move(entry));
  raw->GetController().Restore(0, content::RestoreType::kRestored, &entries);
  SpaceTabData::CreateForWebContents(raw);
  SpaceTabData::FromWebContents(raw)->set_space_id(space_id);
  SpaceTabData::FromWebContents(raw)->set_mirrored_from(device);
  strip->InsertWebContentsAt(strip->count(), std::move(fresh),
                             AddTabTypes::ADD_NONE);
  return raw;
}

content::WebContents* SpacesService::ReopenedAs(int32_t tab_id) const {
  return held_.contents && held_.tab_id == tab_id ? held_.fresh.get()
                                                  : nullptr;
}

void SpacesService::DropHeldTab() {
  held_timer_.Stop();
  if (held_.contents) {
    moving_from_.erase(held_.contents.get());
  }
  held_ = HeldTab();
}

bool SpacesService::UndoReopen() {
  if (!held_.contents || !held_.fresh) {
    DropHeldTab();
    return false;
  }
  content::WebContents* fresh = held_.fresh.get();
  BrowserWindowInterface* window = WindowOf(fresh);
  TabStripModel* strip = window ? window->GetTabStripModel() : nullptr;
  if (!strip) {
    DropHeldTab();
    return false;
  }
  held_timer_.Stop();
  const int index = strip->GetIndexOfWebContents(fresh);
  const bool active = strip->active_index() == index;
  content::WebContents* original = held_.contents.get();
  original->SetAudioMuted(held_.was_muted);
  moving_from_.erase(original);
  // In a new tab where the reopened one is, pinned and grouped as it is.
  strip->InsertWebContentsAt(
      index, std::move(held_.contents),
      (active ? AddTabTypes::ADD_ACTIVE : AddTabTypes::ADD_NONE) |
          (strip->IsTabPinned(index) ? AddTabTypes::ADD_PINNED
                                     : AddTabTypes::ADD_NONE),
      strip->GetTabGroupForTab(index));
  held_ = HeldTab();
  strip->CloseWebContentsAt(strip->GetIndexOfWebContents(fresh),
                            TabCloseTypes::CLOSE_NONE);
  for (Observer& o : observers_) {
    o.OnTabSpaceChanged(original);
  }
  return true;
}

bool SpacesService::InOtherStorage(content::WebContents* contents) const {
  if (!contents || profile_->IsOffTheRecord()) {
    return false;
  }
  const GURL url = contents->GetLastCommittedURL().is_empty()
                       ? contents->GetVisibleURL()
                       : contents->GetLastCommittedURL();
  // A tab still being opened (LOAF-493): one a page opened by script,
  // keeping its opener, starts on the initial about:blank in its opener's
  // storage -- a popup has to share it -- until the opener's navigation, or
  // its later `w.location = url`, gives it its page. Swapped for a fresh tab
  // here, that page went to the tab thrown away and the new one stayed on
  // about:blank. An empty page holds nothing to keep apart: leave it be.
  if (url.is_empty() || url.IsAboutBlank()) {
    return false;
  }
  const int32_t want = UsesSpaceStorage(url) ? ProfileForTab(contents) : 0;
  return SpaceProfileOf(contents) != want;
}

void SpacesService::ReopenInItsStorage(content::WebContents* contents) {
  if (!InOtherStorage(contents)) {
    return;
  }
  const GURL url = contents->GetLastCommittedURL().is_empty()
                       ? contents->GetVisibleURL()
                       : contents->GetLastCommittedURL();
  if (content::WebContents* fresh =
          SwapForStorage(WindowOf(contents), contents, url)) {
    fresh->GetController().LoadURL(url, content::Referrer(),
                                   ui::PAGE_TRANSITION_AUTO_BOOKMARK,
                                   std::string());
  }
}

void SpacesService::TagTab(content::WebContents* contents, int32_t space_id) {
  SpaceTabData::CreateForWebContents(contents);
  SpaceTabData* data = SpaceTabData::FromWebContents(contents);
  // Moved to another space -- by the sidebar, into a window of its own, or
  // off a deleted space -- a tab is its own from then on, no longer a detour
  // from the tab it was opened from (LOAF-184). A new tab has no space yet.
  if (data->space_id() && data->space_id() != space_id) {
    ForgetOpener(contents);
  }
  data->set_space_id(space_id);
  PersistTag(contents);
}

void SpacesService::PersistTag(content::WebContents* contents) {
  SessionService* session_service =
      SessionServiceFactory::GetForProfile(profile_);
  const SpaceTabData* data = SpaceTabData::FromWebContents(contents);
  if (!session_service || !data) {
    return;
  }
  const SessionID window_id =
      sessions::SessionTabHelper::IdForWindowContainingTab(contents);
  const SessionID tab_id = sessions::SessionTabHelper::IdForTab(contents);
  if (!window_id.is_valid() || !tab_id.is_valid()) {
    return;
  }
  for (const auto& [key, value] : SessionExtraData(contents)) {
    session_service->AddTabExtraData(window_id, tab_id, key, value);
  }
}

// static
std::vector<std::pair<const char*, std::string>>
SpacesService::SessionExtraData(content::WebContents* contents) {
  std::vector<std::pair<const char*, std::string>> out;
  const SpaceTabData* data =
      contents ? SpaceTabData::FromWebContents(contents) : nullptr;
  if (!data) {
    return out;
  }
  out.emplace_back(kSpaceExtraDataKey, base::NumberToString(data->space_id()));
  out.emplace_back(kPinExtraDataKey, base::NumberToString(data->pin_id()));
  out.emplace_back(kNameExtraDataKey, data->name());
  if (data->has_order()) {
    out.emplace_back(kOrderExtraDataKey, base::NumberToString(data->order()));
  }
  return out;
}

// --- folders ---------------------------------------------------------------

SpaceFolder* SpacesService::FindFolder(Space* space, int32_t folder_id) {
  if (!space) {
    return nullptr;
  }
  for (SpaceFolder& f : space->folders) {
    if (f.id == folder_id) {
      return &f;
    }
  }
  return nullptr;
}

int32_t SpacesService::CreateFolder(int32_t space_id,
                                    const std::string& name,
                                    int32_t parent_id,
                                    int index) {
  Space* s = FindSpace(space_id);
  if (!s || (parent_id != 0 && !FindFolder(s, parent_id))) {
    return 0;
  }
  SpaceFolder f;
  f.id = next_id_++;
  f.name = name.empty() ? "Folder" : name;
  f.parent_id = parent_id;
  const int32_t id = f.id;
  s->folders.push_back(std::move(f));
  PlaceItem(*s, /*is_folder=*/true, id, parent_id, index);
  NotifySpaces();
  return id;
}

bool SpacesService::RenameFolder(int32_t space_id,
                                 int32_t folder_id,
                                 const std::string& name) {
  SpaceFolder* f = FindFolder(FindSpace(space_id), folder_id);
  if (!f || name.empty()) {
    return false;
  }
  f->name = name;
  NotifySpaces();
  return true;
}

bool SpacesService::SetFolderCollapsed(int32_t space_id,
                                       int32_t folder_id,
                                       bool collapsed) {
  SpaceFolder* f = FindFolder(FindSpace(space_id), folder_id);
  if (!f) {
    return false;
  }
  f->collapsed = collapsed;
  NotifySpaces();
  return true;
}

bool SpacesService::SetFolderColor(int32_t space_id,
                                   int32_t folder_id,
                                   const std::string& color) {
  SpaceFolder* f = FindFolder(FindSpace(space_id), folder_id);
  // Empty: the space's own.
  if (!f || (!color.empty() && !ParseHexColor(color))) {
    return false;
  }
  f->color = color;
  NotifySpaces();
  return true;
}

bool SpacesService::MoveFolder(int32_t space_id,
                               int32_t folder_id,
                               int32_t parent_id,
                               int index) {
  Space* s = FindSpace(space_id);
  if (!FindFolder(s, folder_id) ||
      (parent_id != 0 && !FindFolder(s, parent_id)) ||
      (parent_id != 0 && IsWithin(*s, parent_id, folder_id))) {
    return false;
  }
  PlaceItem(*s, /*is_folder=*/true, folder_id, parent_id, index);
  NotifySpaces();
  return true;
}

bool SpacesService::DeleteFolder(int32_t space_id, int32_t folder_id) {
  Space* s = FindSpace(space_id);
  SpaceFolder* f = FindFolder(s, folder_id);
  if (!f) {
    return false;
  }
  const int32_t parent = f->parent_id;
  Removal removal;
  removal.space_id = space_id;
  removal.is_folder = true;
  removal.top_id = folder_id;
  removal.parent_id = parent;
  removal.position = f->position;
  // Everything inside goes with it. A tab bound to one of those pins becomes
  // a loose tab by itself: GetTabPin only counts pins that exist. The folders
  // are listed first; erase_if must not walk a list it is rearranging.
  std::set<int32_t> doomed;
  for (const SpaceFolder& x : s->folders) {
    if (IsWithin(*s, x.id, folder_id)) {
      doomed.insert(x.id);
    }
  }
  for (const SpaceFolder& x : s->folders) {
    if (doomed.contains(x.id)) {
      removal.folders.push_back(x);
    }
  }
  for (const SpacePin& p : s->pins) {
    if (doomed.contains(p.folder_id)) {
      removal.pins.push_back(p);
    }
  }
  std::erase_if(s->pins, [&](const SpacePin& p) {
    return doomed.contains(p.folder_id);
  });
  std::erase_if(s->folders, [&](const SpaceFolder& x) {
    return doomed.contains(x.id);
  });
  Renumber(*s, parent);
  KeepRemoval(std::move(removal));
  NotifySpaces();
  return true;
}

// static
bool SpacesService::IsWithin(const Space& space,
                             int32_t folder_id,
                             int32_t ancestor_id) {
  // Walk up from |folder_id|; the step limit guards against a cycle in
  // stored data.
  for (size_t steps = 0; folder_id != 0 && steps <= space.folders.size();
       ++steps) {
    if (folder_id == ancestor_id) {
      return true;
    }
    auto it = std::ranges::find_if(space.folders, [folder_id](const SpaceFolder& f) {
      return f.id == folder_id;
    });
    if (it == space.folders.end()) {
      return false;
    }
    folder_id = it->parent_id;
  }
  return false;
}

namespace {

// A pin or a folder, as one of a folder's children.
struct Child {
  bool is_folder;
  int32_t id;
  int32_t position;
};

std::vector<Child> ChildrenOf(const Space& space, int32_t parent_id) {
  std::vector<Child> out;
  for (const SpaceFolder& f : space.folders) {
    if (f.parent_id == parent_id) {
      out.push_back({true, f.id, f.position});
    }
  }
  for (const SpacePin& p : space.pins) {
    if (p.folder_id == parent_id) {
      out.push_back({false, p.id, p.position});
    }
  }
  std::ranges::stable_sort(out, {}, &Child::position);
  return out;
}

// Write |order| back as |parent_id|'s children, numbered 0, 1, 2, ...
void Assign(Space& space, int32_t parent_id, const std::vector<Child>& order) {
  for (size_t i = 0; i < order.size(); ++i) {
    const int32_t pos = static_cast<int32_t>(i);
    if (order[i].is_folder) {
      for (SpaceFolder& f : space.folders) {
        if (f.id == order[i].id) {
          f.parent_id = parent_id;
          f.position = pos;
        }
      }
    } else {
      for (SpacePin& p : space.pins) {
        if (p.id == order[i].id) {
          p.folder_id = parent_id;
          p.position = pos;
        }
      }
    }
  }
}

}  // namespace

// static
void SpacesService::Renumber(Space& space, int32_t parent_id) {
  Assign(space, parent_id, ChildrenOf(space, parent_id));
}

// static
void SpacesService::PlaceItem(Space& space,
                              bool is_folder,
                              int32_t id,
                              int32_t parent_id,
                              int index) {
  std::optional<int32_t> old_parent;
  if (is_folder) {
    for (const SpaceFolder& f : space.folders) {
      if (f.id == id) {
        old_parent = f.parent_id;
      }
    }
  } else {
    for (const SpacePin& p : space.pins) {
      if (p.id == id) {
        old_parent = p.folder_id;
      }
    }
  }
  if (!old_parent) {
    return;
  }
  std::vector<Child> order = ChildrenOf(space, parent_id);
  std::erase_if(order, [&](const Child& c) {
    return c.is_folder == is_folder && c.id == id;
  });
  const size_t at = index < 0 ? order.size()
                              : std::min(static_cast<size_t>(index), order.size());
  order.insert(order.begin() + at, Child{is_folder, id, 0});
  Assign(space, parent_id, order);
  if (*old_parent != parent_id) {
    Renumber(space, *old_parent);
  }
}

// --- pins ------------------------------------------------------------------

int32_t SpacesService::AddPin(int32_t space_id,
                              const GURL& url,
                              const std::string& title,
                              int32_t folder_id,
                              int index) {
  Space* s = FindSpace(space_id);
  if (!s || !CanBeKept(url)) {
    return 0;
  }
  if (folder_id != 0 && !FindFolder(s, folder_id)) {
    folder_id = 0;
  }
  SpacePin pin;
  pin.id = next_id_++;
  pin.url = url;
  pin.title = title;
  pin.folder_id = folder_id;
  const int32_t id = pin.id;
  s->pins.push_back(std::move(pin));
  PlaceItem(*s, /*is_folder=*/false, id, folder_id, index);
  NotifySpaces();
  return id;
}

const SpacePin* SpacesService::FindPin(int32_t space_id,
                                       int32_t pin_id) const {
  const Space* s = GetSpace(space_id);
  if (!s || pin_id <= 0) {
    return nullptr;
  }
  for (const SpacePin& p : s->pins) {
    if (p.id == pin_id) {
      return &p;
    }
  }
  return nullptr;
}

void SpacesService::BindTabToPin(content::WebContents* contents,
                                 int32_t pin_id) {
  if (!contents) {
    return;
  }
  SpaceTabData::CreateForWebContents(contents);
  SpaceTabData::FromWebContents(contents)->set_pin_id(pin_id);
  // A pin's tab is kept, not a detour: back never closes it (LOAF-184),
  // not even once it's unbound again.
  if (pin_id) {
    ForgetOpener(contents);
  }
  PersistTag(contents);  // so the tab comes back bound after a restart
  for (Observer& o : observers_) {
    o.OnTabSpaceChanged(contents);
  }
}

bool SpacesService::SetPinUrl(int32_t space_id,
                              int32_t pin_id,
                              const GURL& url) {
  Space* s = FindSpace(space_id);
  if (!s || !CanBeKept(url)) {
    return false;
  }
  SpacePin* pin = nullptr;
  for (SpacePin& p : s->pins) {
    if (p.id == pin_id) {
      pin = &p;
    }
  }
  if (!pin) {
    return false;
  }
  if (pin->url != url) {
    pin->url = url;
    pin->title.clear();
  }
  NotifySpaces();
  return true;
}

void SpacesService::SetPinTitle(int32_t space_id,
                                int32_t pin_id,
                                const std::string& title) {
  Space* s = FindSpace(space_id);
  if (!s || title.empty()) {
    return;
  }
  for (SpacePin& p : s->pins) {
    if (p.id == pin_id && p.title != title) {
      p.title = title;
      NotifySpaces();
      return;
    }
  }
}

bool SpacesService::RenamePin(int32_t space_id,
                              int32_t pin_id,
                              const std::string& name) {
  Space* s = FindSpace(space_id);
  if (!s) {
    return false;
  }
  for (SpacePin& p : s->pins) {
    if (p.id == pin_id) {
      p.name = name;
      NotifySpaces();
      return true;
    }
  }
  return false;
}

void SpacesService::SetTabName(content::WebContents* contents,
                               const std::string& name) {
  if (!contents) {
    return;
  }
  SpaceTabData::CreateForWebContents(contents);
  SpaceTabData* data = SpaceTabData::FromWebContents(contents);
  if (data->name() == name) {
    return;
  }
  data->set_name(name);
  PersistTag(contents);
  for (Observer& o : observers_) {
    o.OnTabSpaceChanged(contents);
  }
}

std::string SpacesService::GetTabName(content::WebContents* contents) const {
  const SpaceTabData* data =
      contents ? SpaceTabData::FromWebContents(contents) : nullptr;
  return data ? data->name() : std::string();
}

// static
bool SpacesService::SamePage(const GURL& a, const GURL& b) {
  if (!a.is_valid() || !b.is_valid()) {
    return a == b;
  }
  return a.DeprecatedGetOriginAsURL() == b.DeprecatedGetOriginAsURL() &&
         a.path() == b.path();
}

// static
void SpacesService::ForgetOpener(content::WebContents* contents) {
  tabs::TabInterface* tab =
      contents ? tabs::TabInterface::MaybeGetFromContents(contents) : nullptr;
  if (auto* controller = back_to_opener::BackToOpenerController::From(tab)) {
    controller->LoaferForgetOpener();
  }
}

// static
std::u16string SpacesService::BackToOpenerTitle(
    content::WebContents* contents) {
  if (!contents || contents->GetController().CanGoBack()) {
    return std::u16string();
  }
  const tabs::TabInterface* tab = tabs::TabInterface::MaybeGetFromContents(contents);
  const auto* controller = back_to_opener::BackToOpenerController::From(tab);
  content::WebContents* opener =
      controller && controller->CanGoBackToOpener()
          ? controller->loafer_opener_web_contents()
          : nullptr;
  // The opener's title now, not when the link was followed: it may have
  // moved on since (Loafer keeps the link when it does).
  return opener ? opener->GetTitle() : std::u16string();
}

void SpacesService::OnSplitTabChanged(const SplitTabChange& change) {
  // The halves' order keys follow the strip, first half first: a swap
  // (Swap sides, a replaced half) turns the strip round but not the keys,
  // and the sidebar lists in key order (LOAF-114).
  if (change.type == SplitTabChange::Type::kAdded ||
      change.type == SplitTabChange::Type::kContentsChanged) {
    if (const split_tabs::SplitTabData* data =
            change.model->GetSplitData(change.split_id)) {
      const std::vector<tabs::TabInterface*> halves = data->ListTabs();
      if (halves.size() == 2) {
        content::WebContents* first = halves[0]->GetContents();
        content::WebContents* second = halves[1]->GetContents();
        const double a = SortKey(first), b = SortKey(second);
        if (a > b && b != std::numeric_limits<double>::max()) {
          SetOrder(first, b);
          SetOrder(second, a);
        }
      }
    }
  }
  NotifyListedTabs();
}

void SpacesService::OnTabChangedAt(tabs::TabInterface* tab,
                                   TabChangeType change_type) {
  NotifyListedTabs();
  content::WebContents* contents = tab ? tab->GetContents() : nullptr;
  const int32_t pin_id = contents ? GetTabPin(contents) : 0;
  if (!pin_id || contents->IsLoading()) {
    return;
  }
  // Only once loaded: until then GetTitle() is the URL, standing in.
  const int32_t space_id = GetTabSpace(contents);
  const SpacePin* pin = FindPin(space_id, pin_id);
  if (pin && SamePage(contents->GetLastCommittedURL(), pin->url)) {
    SetPinTitle(space_id, pin_id, base::UTF16ToUTF8(contents->GetTitle()));
  }
}

int32_t SpacesService::GetTabPin(content::WebContents* contents) const {
  const SpaceTabData* data =
      contents ? SpaceTabData::FromWebContents(contents) : nullptr;
  if (!data || !FindPin(GetTabSpace(contents), data->pin_id())) {
    return 0;
  }
  return data->pin_id();
}

bool SpacesService::RemovePin(int32_t space_id, int index) {
  Space* s = FindSpace(space_id);
  if (!s || index < 0 || index >= static_cast<int>(s->pins.size())) {
    return false;
  }
  const int32_t parent = s->pins[index].folder_id;
  Removal removal;
  removal.space_id = space_id;
  removal.top_id = s->pins[index].id;
  removal.parent_id = parent;
  removal.position = s->pins[index].position;
  removal.pins.push_back(s->pins[index]);
  s->pins.erase(s->pins.begin() + index);
  Renumber(*s, parent);
  KeepRemoval(std::move(removal));
  NotifySpaces();
  return true;
}

SpacesService::Removal::Removal() = default;
SpacesService::Removal::Removal(Removal&&) = default;
SpacesService::Removal& SpacesService::Removal::operator=(Removal&&) =
    default;
SpacesService::Removal::~Removal() = default;

void SpacesService::KeepRemoval(Removal removal) {
  last_removal_ = std::move(removal);
  removal_expiry_.Start(FROM_HERE, kUndoWindow,
                        base::BindOnce(
                            [](SpacesService* self) {
                              self->last_removal_.reset();
                            },
                            base::Unretained(this)));
}

bool SpacesService::RestoreRemoved() {
  if (!last_removal_) {
    return false;
  }
  Removal r = std::move(*last_removal_);
  last_removal_.reset();
  removal_expiry_.Stop();
  Space* s = FindSpace(r.space_id);
  if (!s) {
    return false;
  }
  // Ids only ever count up, so the old ones are still free. The folder it
  // came out of can't have gone since -- that removal would have replaced
  // this one -- but a stored cycle or a deleted space shouldn't strand it.
  int32_t parent = r.parent_id;
  if (parent != 0 && !FindFolder(s, parent)) {
    parent = 0;
  }
  for (SpaceFolder& f : r.folders) {
    if (f.id == r.top_id && r.is_folder) {
      f.parent_id = parent;
    }
    s->folders.push_back(std::move(f));
  }
  for (SpacePin& p : r.pins) {
    if (p.id == r.top_id && !r.is_folder) {
      p.folder_id = parent;
    }
    s->pins.push_back(std::move(p));
  }
  // Everything inside kept its own positions; the top item goes back to its
  // place among what is there now.
  PlaceItem(*s, r.is_folder, r.top_id, parent, r.position);
  NotifySpaces();
  return true;
}

bool SpacesService::MovePin(int32_t space_id,
                            int32_t pin_id,
                            int32_t folder_id,
                            int index) {
  Space* s = FindSpace(space_id);
  if (!FindPin(space_id, pin_id) ||
      (folder_id != 0 && !FindFolder(s, folder_id))) {
    return false;
  }
  PlaceItem(*s, /*is_folder=*/false, pin_id, folder_id, index);
  NotifySpaces();
  return true;
}

bool SpacesService::MovePinToSpace(int32_t from_space,
                                   int32_t pin_id,
                                   int32_t to_space,
                                   int32_t folder_id,
                                   int index) {
  if (from_space == to_space) {
    return MovePin(from_space, pin_id, folder_id, index);
  }
  Space* from = FindSpace(from_space);
  Space* to = FindSpace(to_space);
  if (!from || !to || OwnerOf(from_space) || OwnerOf(to_space) ||
      (folder_id != 0 && !FindFolder(to, folder_id))) {
    return false;
  }
  auto it = std::ranges::find_if(
      from->pins, [pin_id](const SpacePin& p) { return p.id == pin_id; });
  if (it == from->pins.end()) {
    return false;
  }
  SpacePin pin = std::move(*it);
  from->pins.erase(it);
  Renumber(*from, pin.folder_id);
  // Its place comes from PlaceItem, among what is in the folder there.
  pin.folder_id = folder_id;
  pin.position = 0;
  to->pins.push_back(std::move(pin));
  PlaceItem(*to, /*is_folder=*/false, pin_id, folder_id, index);
  // A pin's tab is the tab of the pin in its own space (GetTabPin): it goes
  // too, or it would be an ordinary tab left behind.
  for (BrowserWindowInterface* window : GetAllBrowserWindowInterfaces()) {
    TabStripModel* model = window ? window->GetTabStripModel() : nullptr;
    for (int i = 0; model && i < model->count(); ++i) {
      content::WebContents* contents = model->GetWebContentsAt(i);
      const SpaceTabData* data = SpaceTabData::FromWebContents(contents);
      if (data && data->pin_id() == pin_id) {
        TagTab(contents, to_space);
        for (Observer& o : observers_) {
          o.OnTabSpaceChanged(contents);
        }
      }
    }
  }
  NotifySpaces();
  return true;
}

// --- favorites -------------------------------------------------------------

int32_t SpacesService::FavoritesKey(int32_t profile_id) const {
  return separate_favorites_ && profile_id > 0 && GetSpaceProfile(profile_id)
             ? profile_id
             : 0;
}

const std::vector<Favorite>& SpacesService::favorites(int32_t profile_id) const {
  static const base::NoDestructor<std::vector<Favorite>> kNone;
  const auto it = favorites_.find(FavoritesKey(profile_id));
  return it == favorites_.end() ? *kNone : it->second;
}

void SpacesService::NotifyFavorites(int32_t profile_id) {
  Save();
  for (Observer& o : observers_) {
    o.OnFavoritesChanged(profile_id);
  }
}

bool SpacesService::AddFavorite(int32_t profile_id,
                                const GURL& url,
                                const std::string& title) {
  if (!CanBeKept(url)) {
    return false;
  }
  const int32_t key = FavoritesKey(profile_id);
  std::vector<Favorite>& list = favorites_[key];
  for (const Favorite& f : list) {
    if (f.url == url) {
      return false;
    }
  }
  list.push_back({url, title});
  NotifyFavorites(key);
  return true;
}

bool SpacesService::RemoveFavorite(int32_t profile_id, int index) {
  const int32_t key = FavoritesKey(profile_id);
  std::vector<Favorite>& list = favorites_[key];
  if (index < 0 || index >= static_cast<int>(list.size())) {
    return false;
  }
  list.erase(list.begin() + index);
  NotifyFavorites(key);
  return true;
}

bool SpacesService::MoveFavorite(int32_t profile_id, int from, int to) {
  const int32_t key = FavoritesKey(profile_id);
  std::vector<Favorite>& list = favorites_[key];
  if (from < 0 || from >= static_cast<int>(list.size())) {
    return false;
  }
  Favorite f = std::move(list[from]);
  list.erase(list.begin() + from);
  to = std::clamp(to, 0, static_cast<int>(list.size()));
  list.insert(list.begin() + to, std::move(f));
  NotifyFavorites(key);
  return true;
}

void SpacesService::ClearFavorites(int32_t profile_id) {
  const int32_t key = FavoritesKey(profile_id);
  if (favorites_[key].empty()) {
    return;
  }
  favorites_[key].clear();
  NotifyFavorites(key);
}

void SpacesService::SetSeparateFavorites(bool on, bool copy) {
  if (on == separate_favorites_) {
    return;
  }
  std::vector<Favorite>& shared = favorites_[0];
  if (on) {
    // Each profile starts with today's list, or empty; the default keeps it.
    for (const SpaceProfile& p : space_profiles_) {
      favorites_[p.id] = copy ? shared : std::vector<Favorite>();
    }
  } else {
    // One list again (2026-10-30): the default's, then each profile's
    // in the order they were made, a URL already in it not added twice.
    for (const SpaceProfile& p : space_profiles_) {
      const auto it = favorites_.find(p.id);
      if (it == favorites_.end()) {
        continue;
      }
      for (const Favorite& f : it->second) {
        if (std::ranges::none_of(shared, [&](const Favorite& have) {
              return have.url == f.url;
            })) {
          shared.push_back(f);
        }
      }
    }
    std::erase_if(favorites_, [](const auto& entry) { return entry.first != 0; });
  }
  separate_favorites_ = on;
  NotifyFavorites(kAllFavorites);
}

// --- auto-archive ------------------------------------------------------------

int SpacesService::archive_hours() const {
  return std::max(0, profile_->GetPrefs()->GetInteger(kArchiveHoursPref));
}

void SpacesService::SetArchiveHours(int hours) {
  profile_->GetPrefs()->SetInteger(kArchiveHoursPref, std::max(0, hours));
  NotifySpaces();
}

int SpacesService::space_unload_minutes() const {
  return std::max(0, profile_->GetPrefs()->GetInteger(kSpaceUnloadMinutesPref));
}

void SpacesService::SetSpaceUnloadMinutes(int minutes) {
  profile_->GetPrefs()->SetInteger(kSpaceUnloadMinutesPref,
                                   std::max(0, minutes));
}

void SpacesService::UnloadIdleSpaces() {
  const int minutes = space_unload_minutes();
  if (minutes <= 0) {
    space_last_shown_.clear();
    return;
  }
  const int test_seconds = TestUnloadSeconds();
  const base::TimeDelta idle_after =
      test_seconds ? base::Seconds(test_seconds) : base::Minutes(minutes);
  const base::TimeTicks now = base::TimeTicks::Now();
  // On screen in some window: in use now. A space not seen since the
  // setting came on (or since Loafer started) counts from now, so nothing
  // is unloaded the moment it's switched on.
  std::set<int32_t> shown;
  for (BrowserWindowInterface* browser : GetAllBrowserWindowInterfaces()) {
    if (ShouldTrackBrowser(browser)) {
      shown.insert(GetActiveSpace(browser->GetSessionID().id()));
    }
  }
  for (const int32_t id : shown) {
    space_last_shown_[id] = now;
  }
  for (const Space& space : spaces_) {
    space_last_shown_.try_emplace(space.id, now);
  }
  performance_manager::Graph* graph =
      performance_manager::PerformanceManager::GetGraph();
  auto* helper =
      graph ? graph->GetRegisteredObjectAs<
                  performance_manager::policies::PageDiscardingHelper>()
            : nullptr;
  if (!helper) {
    return;
  }
  std::vector<const performance_manager::PageNode*> idle;
  for (BrowserWindowInterface* browser : GetAllBrowserWindowInterfaces()) {
    // A private window's tabs are its own business, and go with it.
    if (!ShouldTrackBrowser(browser) || IsPrivateWindow(browser)) {
      continue;
    }
    TabStripModel* model = browser->GetTabStripModel();
    if (!model) {
      continue;
    }
    for (int i = 0; i < model->count(); ++i) {
      content::WebContents* contents = model->GetWebContentsAt(i);
      if (!contents || model->IsTabInForeground(i) ||
          !contents->GetPrimaryMainFrame()->IsRenderFrameLive()) {
        continue;  // on screen, or already unloaded
      }
      const int32_t space = GetTabSpace(contents);
      auto it = space_last_shown_.find(space);
      if (shown.contains(space) || it == space_last_shown_.end() ||
          now - it->second < idle_after) {
        continue;
      }
      if (base::WeakPtr<performance_manager::PageNode> node =
              performance_manager::PerformanceManager::
                  GetPrimaryPageNodeForWebContents(contents)) {
        idle.push_back(node.get());
      }
    }
  }
  // As Memory Saver discards (PROACTIVE): Chromium's own rules keep a tab
  // that plays, is in picture-in-picture, captures, holds typed input, ...
  if (!idle.empty()) {
    helper->ImmediatelyDiscardMultiplePages(
        idle, performance_manager::policies::DiscardEligibilityPolicy::
                  DiscardReason::PROACTIVE);
  }
}

// static
bool SpacesService::CanUnload(content::WebContents* contents) {
  if (!contents || loafer::shell::IsPlaceholderTab(contents) ||
      !contents->GetPrimaryMainFrame()->IsRenderFrameLive()) {
    return false;  // nothing running: unloaded already, or never loaded
  }
  // On screen in its window: never (2026-10-29). Chromium protects
  // the active tab too; said here so it's no matter of its rules.
  tabs::TabInterface* tab = tabs::TabInterface::MaybeGetFromContents(contents);
  if (!tab || tab->IsActivated()) {
    return false;
  }
  performance_manager::Graph* graph =
      performance_manager::PerformanceManager::GetGraph();
  auto* policy =
      graph ? performance_manager::policies::DiscardEligibilityPolicy::
                  GetFromGraph(graph)
            : nullptr;
  base::WeakPtr<performance_manager::PageNode> node =
      performance_manager::PerformanceManager::GetPrimaryPageNodeForWebContents(
          contents);
  if (!policy || !node) {
    return false;
  }
  // URGENT's rules are Memory Saver's protections of what's in use --
  // sound, picture-in-picture, typed input, capture, a kept site -- without
  // its guesses about what might be (notifications allowed, a title that
  // changed in the background), which a person asking needn't be second-
  // guessed on. Recent visibility doesn't count; recent sound neither, as
  // the row's bars are gone two seconds after it stops and Chromium's
  // minute would hide the item for no reason the user can see.
  using performance_manager::policies::CanDiscardResult;
  using performance_manager::policies::CannotDiscardReason;
  std::vector<CannotDiscardReason> reasons;
  const CanDiscardResult result = policy->CanDiscard(
      node.get(),
      performance_manager::policies::DiscardEligibilityPolicy::DiscardReason::
          URGENT,
      /*ignore_recent_visibility=*/true, &reasons);
  if (result == CanDiscardResult::kEligible) {
    return true;
  }
  return result == CanDiscardResult::kProtected &&
         std::ranges::all_of(reasons, [](CannotDiscardReason reason) {
           return reason == CannotDiscardReason::kRecentlyAudible;
         });
}

// static
int SpacesService::UnloadTabs(const std::vector<content::WebContents*>& tabs) {
  performance_manager::Graph* graph =
      performance_manager::PerformanceManager::GetGraph();
  auto* helper =
      graph ? graph->GetRegisteredObjectAs<
                  performance_manager::policies::PageDiscardingHelper>()
            : nullptr;
  if (!helper) {
    return 0;
  }
  std::vector<const performance_manager::PageNode*> nodes;
  for (content::WebContents* contents : tabs) {
    if (!CanUnload(contents)) {
      continue;
    }
    if (base::WeakPtr<performance_manager::PageNode> node =
            performance_manager::PerformanceManager::
                GetPrimaryPageNodeForWebContents(contents)) {
      nodes.push_back(node.get());
    }
  }
  // EXTERNAL: asked for by the user (as chrome.tabs.discard is), the check
  // above already made; Chromium then discards each without its own.
  if (!nodes.empty()) {
    helper->ImmediatelyDiscardMultiplePages(
        nodes, performance_manager::policies::DiscardEligibilityPolicy::
                   DiscardReason::EXTERNAL);
  }
  return static_cast<int>(nodes.size());
}

std::vector<content::WebContents*> SpacesService::TabsExcept(
    BrowserWindowInterface* window,
    content::WebContents* except) {
  std::vector<content::WebContents*> out;
  for (tabs::TabInterface* tab : ListedTabs(window)) {
    if (tab->GetContents() != except) {
      out.push_back(tab->GetContents());
    }
  }
  return out;
}

std::vector<content::WebContents*> SpacesService::SpaceTabs(
    BrowserWindowInterface* window,
    int32_t space_id) {
  std::vector<content::WebContents*> out;
  for (tabs::TabInterface* tab : ListedTabs(window)) {
    if (GetTabSpace(tab->GetContents()) == space_id) {
      out.push_back(tab->GetContents());
    }
  }
  return out;
}

// static
bool SpacesService::UnloadingOn(Profile* profile) {
  if (!profile || profile->IsOffTheRecord()) {
    return false;
  }
  // Memory Saver's switch is the browser's (Local State); idle spaces are
  // the profile's.
  namespace tuning = performance_manager::user_tuning::prefs;
  const PrefService* local = g_browser_process->local_state();
  return (local && local->GetInteger(tuning::kMemorySaverModeState) ==
                       static_cast<int>(tuning::MemorySaverModeState::kEnabled)) ||
         profile->GetPrefs()->GetInteger(kSpaceUnloadMinutesPref) > 0;
}

// static
std::string SpacesService::KeepLoadedRule(const GURL& url) {
  return url.SchemeIsHTTPOrHTTPS() ? std::string(url.host()) : std::string();
}

// static
bool SpacesService::IsKeptLoaded(Profile* profile, const std::string& rule) {
  return profile && !rule.empty() &&
         profile->GetPrefs()
             ->GetDict(performance_manager::user_tuning::prefs::
                           kTabDiscardingExceptionsWithTime)
             .contains(rule);
}

// static
void SpacesService::AddKeptLoaded(Profile* profile, const std::string& rule) {
  if (profile && !rule.empty()) {
    performance_manager::user_tuning::prefs::AddSiteToTabDiscardExceptionsList(
        profile->GetPrefs(), rule);
  }
}

// static
void SpacesService::RemoveKeptLoaded(Profile* profile,
                                     const std::string& rule) {
  if (profile && !rule.empty()) {
    ScopedDictPrefUpdate(profile->GetPrefs(),
                         performance_manager::user_tuning::prefs::
                             kTabDiscardingExceptionsWithTime)
        ->Remove(rule);
  }
}

void SpacesService::ArchiveStaleTabs() {
  const int hours = archive_hours();
  if (hours <= 0) {
    return;
  }
  const base::Time cutoff = base::Time::Now() - base::Hours(hours);
  for (BrowserWindowInterface* browser : GetAllBrowserWindowInterfaces()) {
    // A private window's tabs go with it (LOAF-140), not with the clock.
    if (!ShouldTrackBrowser(browser) || IsPrivateWindow(browser)) {
      continue;
    }
    TabStripModel* model = browser->GetTabStripModel();
    if (!model) {
      continue;
    }
    std::vector<content::WebContents*> stale;
    // In use: on screen (a split's two halves both are), playing, or used
    // since the cutoff.
    auto in_use = [&](int i) {
      content::WebContents* c = model->GetWebContentsAt(i);
      return !c || model->IsTabInForeground(i) || model->IsTabPinned(i) ||
             c->IsCurrentlyAudible() || c->GetLastActiveTime() > cutoff;
    };
    for (int i = 0; i < model->count(); ++i) {
      content::WebContents* contents = model->GetWebContentsAt(i);
      if (in_use(i)) {
        continue;
      }
      // A split is in use when either half is (LOAF-115): never one half
      // closed alone.
      if (tabs::TabInterface* tab = model->GetTabAtIndex(i); tab->IsSplit()) {
        bool partner_in_use = false;
        if (const split_tabs::SplitTabData* data =
                model->GetSplitData(*tab->GetSplit())) {
          for (tabs::TabInterface* half : data->ListTabs()) {
            partner_in_use |= half != tab && in_use(model->GetIndexOfTab(half));
          }
        }
        if (partner_in_use) {
          continue;
        }
      }
      // A tab standing in for a pinned URL slot of its space is not "today".
      const Space* space = GetSpace(GetTabSpace(contents));
      bool is_slot = false;
      const GURL& url = contents->GetLastCommittedURL();
      if (space) {
        for (const SpacePin& p : space->pins) {
          if (p.url.GetWithEmptyPath() == url.GetWithEmptyPath() &&
              p.url.GetPath() == url.GetPath()) {
            is_slot = true;
            break;
          }
        }
      }
      for (const Favorite& f :
           favorites(space ? ProfileForSpace(space->id) : 0)) {
        if (f.url.GetWithEmptyPath() == url.GetWithEmptyPath() &&
            f.url.GetPath() == url.GetPath()) {
          is_slot = true;
          break;
        }
      }
      if (!is_slot) {
        stale.push_back(contents);
      }
    }
    for (content::WebContents* contents : stale) {
      const int index = model->GetIndexOfWebContents(contents);
      if (index != TabStripModel::kNoTab && model->count() > 1) {
        model->CloseWebContentsAt(index, TabCloseTypes::CLOSE_NONE);
      }
    }
  }
}

void SpacesService::AddObserver(Observer* observer) {
  observers_.AddObserver(observer);
}

void SpacesService::RemoveObserver(Observer* observer) {
  observers_.RemoveObserver(observer);
}

// --- tab strip tracking ----------------------------------------------------

bool SpacesService::ShouldTrackBrowser(BrowserWindowInterface* browser) {
  // This profile's normal windows, and its private ones (LOAF-140): their
  // tabs join the private space and their placeholder takes its black. What
  // a private window does is kept in memory -- its space is a window space,
  // and Chromium's session never tracks it.
  return browser &&
         (browser->GetProfile() == profile_ || IsPrivateWindow(browser)) &&
         browser->GetType() == BrowserWindowInterface::TYPE_NORMAL;
}

void SpacesService::AdoptSpace(int32_t window_id, int32_t space_id) {
  active_space_by_window_[window_id] = space_id;
  ApplySpaceOutline(window_id);
  for (Observer& o : observers_) {
    o.OnActiveSpaceChanged(window_id, space_id);
  }
}

void SpacesService::OnTabStripModelChanged(
    TabStripModel* tab_strip_model,
    const TabStripModelChange& change,
    const TabStripSelectionChange& selection) {
  // The same tab with a new page underneath: Chromium unloading it (a
  // discard -- a closing window's tabs, LOAF-129, or memory saver) swaps in
  // a fresh WebContents, and our data -- space, pin, name, place in the
  // shared order -- is on the old one. Carried over, or the tab turned up
  // in the default space, a pin's tab as an ordinary one, at the end.
  if (change.type() == TabStripModelChange::kReplaced) {
    const TabStripModelChange::Replace* replace = change.GetReplace();
    const SpaceTabData* old_data =
        SpaceTabData::FromWebContents(replace->old_contents);
    if (old_data && replace->new_contents) {
      SpaceTabData::CreateForWebContents(replace->new_contents);
      SpaceTabData* data = SpaceTabData::FromWebContents(replace->new_contents);
      data->set_space_id(old_data->space_id());
      data->set_pin_id(old_data->pin_id());
      data->set_name(old_data->name());
      if (old_data->has_order()) {
        data->set_order(old_data->order());
      }
      PersistTag(replace->new_contents);
    }
    for (auto& [window_id, tab] : frozen_tabs_) {
      if (tab.get() == replace->old_contents && replace->new_contents) {
        tab = replace->new_contents->GetWeakPtr();
      }
    }
  }
  // A tab leaving for another window is removed here, then inserted there:
  // remember where it came from.
  if (change.type() == TabStripModelChange::kRemoved) {
    for (const auto& removed : change.GetRemove()->contents) {
      if (removed.remove_reason ==
          TabRemovedReason::kInsertedIntoOtherTabStrip) {
        moving_from_[removed.contents] = WindowOfModel(tab_strip_model);
      } else {
        moving_from_.erase(removed.contents);
        // Closed: nothing left for its picture to bring back.
        std::vector<int32_t> stale;
        for (const auto& [window_id, tab] : frozen_tabs_) {
          if (!tab || tab.get() == removed.contents) {
            stale.push_back(window_id);
          }
        }
        for (int32_t window_id : stale) {
          Unfreeze(window_id);
        }
      }
    }
  }
  // A tab a page of another space opened came on screen (LOAF-681).
  bool opened_elsewhere = false;
  if (change.type() == TabStripModelChange::kInserted) {
    for (const auto& inserted : change.GetInsert()->contents) {
      if (OnTabInserted(inserted.contents) &&
          inserted.contents == selection.new_contents) {
        opened_elsewhere = true;
      }
    }
  }
  // After the inserts, so a tab inserted and activated in one change is
  // already known. A restored window reopens in the space of the tab it was
  // showing: session restore inserts the tabs, then activates the one that
  // was selected, and a window only ever shows its active space's tabs
  // (LOAF-59).
  // Off screen where it went, a tab another window shows a picture of goes
  // back there (LOAF-386): switched away from, or its space was. Posted, out
  // of the model's notification; checked again then, as a switch straight
  // back keeps it.
  if (selection.active_tab_changed() && selection.old_contents &&
      selection.old_contents != selection.new_contents &&
      !frozen_tabs_.empty()) {
    if (BrowserWindowInterface* home = PictureHome(selection.old_contents)) {
      base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
          FROM_HERE,
          base::BindOnce(&SpacesService::ReturnHome, weak_factory_.GetWeakPtr(),
                         selection.old_contents->GetWeakPtr(),
                         home->GetSessionID().id()));
    }
  }
  if (selection.active_tab_changed() && selection.new_contents) {
    // Shown in another storage than its space's profile wants (LOAF-301):
    // the space was given another profile, "As I open them". It reopens now,
    // in its place -- posted, out of the model's notification.
    if (InOtherStorage(selection.new_contents)) {
      base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
          FROM_HERE,
          base::BindOnce(
              [](base::WeakPtr<SpacesService> self,
                 base::WeakPtr<content::WebContents> contents) {
                if (self && contents) {
                  self->ReopenInItsStorage(contents.get());
                }
              },
              weak_factory_.GetWeakPtr(), selection.new_contents->GetWeakPtr()));
    }
    const SessionID window = sessions::SessionTabHelper::IdForWindowContainingTab(
        selection.new_contents);
    const int32_t window_id = window.is_valid() ? window.id() : 0;
    // Anything but the empty window on screen ends a picture there.
    if (!loafer::shell::IsPlaceholderTab(selection.new_contents)) {
      Unfreeze(window_id);
    }
    // Closing a tab lets Chromium pick the next one by opener or position,
    // whatever its space: closing a space's last tab showed another space's
    // page under this space's name (LOAF-68). Put the active space back on
    // screen -- its latest remaining tab, or its empty window. Not from
    // inside the model's close notification (its re-entrancy guard, as in
    // LOAF-57): posted. The same for a tab opened by a page of a space that
    // isn't on screen: it's in that space's list, not over this one.
    if ((change.type() == TabStripModelChange::kRemoved || opened_elsewhere) &&
        !loafer::shell::IsPlaceholderTab(selection.new_contents) &&
        !adopt_from_active_tab_.count(window_id) &&
        GetTabSpace(selection.new_contents) != GetActiveSpace(window_id)) {
      base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
          FROM_HERE, base::BindOnce(
                         [](base::WeakPtr<SpacesService> self, int32_t id) {
                           // Not over a picture a pulled tab left there.
                           if (self && !self->frozen_tabs_.contains(id)) {
                             self->ShowSpace(self->FindWindow(id),
                                             self->GetActiveSpace(id));
                           }
                         },
                         weak_factory_.GetWeakPtr(), window_id));
    }
    // Session restore activates the first tab it inserts on its own, and the
    // tab the window was showing only later (ShowBrowser). So while it runs,
    // every activation has its say and the last one wins; the first one used
    // to decide, and a window left on a space whose tab was not first in the
    // strip reopened in another space (LOAF-84). OnSessionRestored() ends
    // it. Outside a session restore -- a window reopened from Recently
    // closed -- the first activation decides, as before.
    if (adopt_from_active_tab_.contains(window_id)) {
      if (!SessionRestore::IsRestoring(profile_)) {
        adopt_from_active_tab_.erase(window_id);
      }
      const SpaceTabData* data =
          SpaceTabData::FromWebContents(selection.new_contents);
      if (data && GetSpace(data->space_id()) &&
          data->space_id() != GetActiveSpace(window_id)) {
        AdoptSpace(window_id, data->space_id());
      }
    }
  }
  NotifyListedTabs();
}

void SpacesService::OnSessionRestored(Profile* profile,
                                      int num_tabs_restored) {
  if (profile != profile_) {
    return;
  }
  // Every restored window is on the tab it was showing now; that tab's space
  // is the window's, and from here on only the user switches it.
  const std::set<int32_t> windows = std::exchange(adopt_from_active_tab_, {});
  for (int32_t window_id : windows) {
    BrowserWindowInterface* window = FindWindow(window_id);
    TabStripModel* model = window ? window->GetTabStripModel() : nullptr;
    content::WebContents* active =
        model ? model->GetActiveWebContents() : nullptr;
    const SpaceTabData* data =
        active ? SpaceTabData::FromWebContents(active) : nullptr;
    if (data && GetSpace(data->space_id()) &&
        data->space_id() != GetActiveSpace(window_id)) {
      AdoptSpace(window_id, data->space_id());
    }
  }
}

bool SpacesService::PinHasOtherTab(content::WebContents* contents,
                                   int32_t pin_id) const {
  const int32_t space = GetTabSpace(contents);
  for (BrowserWindowInterface* window : GetAllBrowserWindowInterfaces()) {
    TabStripModel* model = window ? window->GetTabStripModel() : nullptr;
    for (int i = 0; model && i < model->count(); ++i) {
      content::WebContents* other = model->GetWebContentsAt(i);
      if (other != contents && GetTabPin(other) == pin_id &&
          GetTabSpace(other) == space) {
        return true;
      }
    }
  }
  return false;
}

int32_t SpacesService::OpenersSpace(content::WebContents* contents,
                                    int32_t window_id) const {
  content::RenderFrameHost* frame = contents->GetOpener();
  // Without one (noopener), whose page opened it is still known.
  content::WebContents* opener =
      frame ? content::WebContents::FromRenderFrameHost(frame)
            : contents->GetFirstWebContentsInLiveOriginalOpenerChain();
  if (!opener || !window_id || !SpaceTabData::FromWebContents(opener) ||
      sessions::SessionTabHelper::IdForWindowContainingTab(opener).id() !=
          window_id) {
    return 0;
  }
  const int32_t space = GetTabSpace(opener);
  // It opened in its opener's storage, so in no space that wants another.
  return GetSpace(space) && SpaceFitsWindow(space, window_id) &&
                 ProfileForSpace(space) == SpaceProfileOf(contents)
             ? space
             : 0;
}

bool SpacesService::OnTabInserted(content::WebContents* contents) {
  const SessionID window =
      sessions::SessionTabHelper::IdForWindowContainingTab(contents);
  const int32_t window_id = window.is_valid() ? window.id() : 0;
  // A tab opened on the placeholder URL is the empty-window placeholder,
  // whichever fallback opened it: startup, session restore with nothing to
  // restore, or the last tab closing. Marking here covers them all; marking
  // twice is harmless.
  if (loafer::shell::IsStartupPlaceholderURL(contents->GetVisibleURL())) {
    loafer::shell::MarkPlaceholderTab(contents);
  }
  // Paint the window now rather than waiting for a space switch: a new
  // window used to open in the theme's colour and only take the space's
  // colour once something happened (2026-09-22).
  if (window_id) {
    ApplySpaceOutline(window_id);
  }
  int32_t from_window = 0;
  if (auto it = moving_from_.find(contents); it != moving_from_.end()) {
    from_window = it->second;
    moving_from_.erase(it);
    SyncSessionForMove(contents, from_window, window_id);
  }
  SpaceTabData* data = SpaceTabData::FromWebContents(contents);
  // A tab keeps its space only where that space is shown: moved into a
  // window with a space of its own it joins that, and out of one into
  // another window, that window's space (LOAF-124).
  if (data && GetSpace(data->space_id()) &&
      (!window_id || SpaceFitsWindow(data->space_id(), window_id))) {
    // Restored (or moved-in) tab with a valid tag. If this window has no
    // active space yet -- session restore -- the first tagged tab decides
    // for now, repainting like a switch, and the tab restore then activates
    // decides finally (OnTabStripModelChanged).
    if (!active_space_by_window_.count(window_id)) {
      AdoptSpace(window_id, data->space_id());
      adopt_from_active_tab_.insert(window_id);
    }
    // A pin has one tab. A pin's closed tab brought back by Ctrl+Shift+T
    // after the pin was opened again comes back an ordinary tab (LOAF-502).
    if (data->pin_id() && PinHasOtherTab(contents, data->pin_id())) {
      data->set_pin_id(0);
    }
    PlaceInOrder(contents);
    PersistTag(contents);  // the session id is only valid once inserted
    return false;
  }
  // New tab: it belongs to the window's active space, or, opened by a page,
  // to that page's -- which may be off screen by then (LOAF-681): listed in
  // the space on screen it had the other one's logins.
  const int32_t active = GetActiveSpace(window_id);
  const int32_t openers = OpenersSpace(contents, window_id);
  PlaceInOrder(contents);
  TagTab(contents, openers ? openers : active);
  for (Observer& o : observers_) {
    o.OnTabSpaceChanged(contents);
  }
  return openers && openers != active;
}

}  // namespace loafer
