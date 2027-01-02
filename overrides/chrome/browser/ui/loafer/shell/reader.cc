#include "chrome/browser/ui/loafer/shell/reader.h"

#include <algorithm>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/json/json_writer.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/strings/strcat.h"
#include "base/strings/stringprintf.h"
#include "base/strings/utf_string_conversions.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/values.h"
#include "chrome/app/chrome_command_ids.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/loafer/shell/lucide_icons.h"
#include "chrome/browser/ui/loafer/shell/motion.h"
#include "chrome/browser/ui/loafer/shell/page_colors.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/loafer/shell/ui_font.h"
#include "chrome/browser/ui/loafer/shortcuts/shortcuts.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/toasts/api/toast_id.h"
#include "chrome/browser/ui/toasts/toast_controller.h"
#include "chrome/browser/ui/toasts/toast_service.h"
#include "chrome/common/chrome_isolated_world_ids.h"
#include "chrome/grit/loafer_reader_resources.h"
#include "components/prefs/pref_change_registrar.h"
#include "components/prefs/pref_registry_simple.h"
#include "components/prefs/pref_service.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_contents_user_data.h"
#include "ui/base/resource/resource_bundle.h"
#include "ui/color/color_id.h"
#include "ui/color/color_provider.h"
#include "ui/gfx/color_utils.h"
#include "ui/native_theme/native_theme.h"
#include "url/gurl.h"

namespace loafer::reader {

const char kTextSizePref[] = "loafer.reader.text_size";
const char kWidthPref[] = "loafer.reader.width";
const char kColoursPref[] = "loafer.reader.colours";

namespace {

constexpr int kMinTextSize = 14;
constexpr int kMaxTextSize = 30;
constexpr int kDefaultTextSize = 18;

base::RepeatingCallbackList<void(content::WebContents*)>& Changed() {
  static base::NoDestructor<
      base::RepeatingCallbackList<void(content::WebContents*)>>
      list;
  return *list;
}

PrefService* LocalState() {
  return g_browser_process ? g_browser_process->local_state() : nullptr;
}

std::string Resource(int id) {
  return ui::ResourceBundle::GetSharedInstance().LoadDataResourceString(id);
}

std::string Css(SkColor c) {
  return base::StringPrintf("rgb(%d %d %d / %.3f)", SkColorGetR(c),
                            SkColorGetG(c), SkColorGetB(c),
                            SkColorGetA(c) / 255.0);
}

// Everything reader.js draws with, from the page's colour (its two ends on a
// gradient space, one above the other otherwise) and its text's.
base::DictValue Look(SkColor from, SkColor to, SkColor text, bool dark) {
  const SkColor middle = color_utils::AlphaBlend(from, to, 0.5f);
  auto mixed = [&](float alpha) {
    return Css(color_utils::AlphaBlend(text, middle, alpha));
  };
  auto over = [&](float alpha) {
    return Css(SkColorSetA(text, static_cast<U8CPU>(alpha * 255)));
  };
  base::DictValue look;
  look.Set("page", from == to
                       ? Css(from)
                       : base::StrCat({"linear-gradient(165deg, ", Css(from),
                                       ", ", Css(to), ")"}));
  look.Set("text", Css(text));
  look.Set("dim", mixed(0.82f));
  look.Set("mid", mixed(0.5f));
  look.Set("line", over(0.16f));
  look.Set("pill", over(dark ? 0.12f : 0.07f));
  // The buttons float over the text: solid.
  look.Set("solid", mixed(dark ? 0.14f : 0.09f));
  look.Set("solid-hover", mixed(dark ? 0.22f : 0.15f));
  look.Set("menu", Css(color_utils::AlphaBlend(SK_ColorWHITE, middle,
                                               dark ? 0.08f : 0.45f)));
  look.Set("chosen", dark ? over(0.24f) : "#ffffff");
  look.Set("scheme", dark ? "dark" : "light");
  return look;
}

// A space's colour as the reader's page: lighter than the window, as much as
// the empty window's page with dark text, and only a little with light text.
// A mid colour goes darker instead, until light text reads on it: the
// sidebar's few words may do with less, a whole article can't.
SkColor Shade(SkColor space, SkColor text, bool dark) {
  SkColor page = color_utils::AlphaBlend(
      SK_ColorWHITE, space, dark ? 0.06f : shell::EmptyPageLighten());
  for (int i = 0; dark && i < 8 && color_utils::GetContrastRatio(text, page) <
                                       color_utils::kMinimumReadableContrastRatio;
       ++i) {
    page = color_utils::AlphaBlend(SK_ColorBLACK, page, 0.1f);
  }
  return page;
}

// Near white, or near black when the computer is set to dark.
base::DictValue Paper() {
  const bool dark =
      ui::NativeTheme::GetInstanceForNativeUi()->preferred_color_scheme() ==
      ui::NativeTheme::PreferredColorScheme::kDark;
  return dark ? Look(SkColorSetRGB(0x1b, 0x1b, 0x1d),
                     SkColorSetRGB(0x1b, 0x1b, 0x1d),
                     SkColorSetRGB(0xe8, 0xe6, 0xe3), true)
              : Look(SkColorSetRGB(0xfc, 0xfb, 0xf8),
                     SkColorSetRGB(0xfc, 0xfb, 0xf8),
                     SkColorSetRGB(0x1d, 0x1d, 0x1f), false);
}

class ReaderWatcher : public content::WebContentsObserver,
                      public content::WebContentsUserData<ReaderWatcher> {
 public:
  ~ReaderWatcher() override = default;

  State state() const { return state_; }

  void Toggle() {
    if (!CanRun()) {
      SayNone();
      return;
    }
    if (state_.shown) {
      // With what "Aa" was set to, if that was a moment ago.
      Run("(r => r && (r.close(), r.state()))(window.__loaferReader)",
          base::BindOnce([](base::Value value) {
            if (value.is_dict()) {
              KeepChoices(value.GetDict());
            }
          }));
      Set({.offered = state_.offered, .shown = false});
      return;
    }
    std::string script = Resource(IDR_LOAFER_READER_READER_JS);
    constexpr std::string_view kConfig = "$CONFIG";
    const size_t at = script.find(kConfig);
    if (at == std::string::npos) {
      return;
    }
    script.replace(at, kConfig.size(), Config());
    // Readability's own names stay in a scope of theirs. Not "return" and the
    // script: it starts with a comment, whose line's end would end that.
    Run(base::StrCat({"(() => {", Resource(IDR_LOAFER_READER_READABILITY_JS),
                      "\nconst files = ", script, "\nreturn files;\n})()"}),
        base::BindOnce(&ReaderWatcher::OnOpened, weak_factory_.GetWeakPtr(),
                       ++document_));
  }

  // content::WebContentsObserver:
  void PrimaryPageChanged(content::Page& page) override {
    ++document_;
    check_.Stop();
    ask_.Stop();
    Set({});
  }
  void DidFinishNavigation(content::NavigationHandle* handle) override {
    if (!handle->IsInPrimaryMainFrame() || !handle->HasCommitted()) {
      return;
    }
    if (handle->IsSameDocument()) {
      // Another article in the same document, as many sites do it, once it
      // has had time to come. A move within the page asks again for nothing.
      if (handle->GetURL().GetWithoutRef() !=
          handle->GetPreviousPrimaryMainFrameURL().GetWithoutRef()) {
        if (state_.shown) {
          Run("window.__loaferReader?.close()", base::NullCallback());
        }
        Set({});
        CheckIn(base::Milliseconds(1200));
      }
    } else if (handle->IsServedFromBackForwardCache()) {
      // As it was left, the reader too.
      CheckIn(base::Milliseconds(0));
      Ask();
    }
  }
  void DOMContentLoaded(content::RenderFrameHost* rfh) override {
    if (rfh->IsInPrimaryMainFrame()) {
      CheckIn(base::Milliseconds(600));
    }
  }
  // What came after: text a script put there.
  void DocumentOnLoadCompletedInPrimaryMainFrame() override {
    CheckIn(base::Milliseconds(300));
  }
  // The reader's own buttons and Escape are the page's to handle: after
  // anything pressed, it is asked how it is.
  void DidGetUserInteraction(const blink::WebInputEvent& event) override {
    if (state_.shown) {
      asks_left_ = 3;
      ask_.Start(FROM_HERE, base::Milliseconds(200), this,
                 &ReaderWatcher::Ask);
    }
  }
  void OnColorProviderChanged() override { Update(); }
  void OnVisibilityChanged(content::Visibility visibility) override {
    if (visibility == content::Visibility::VISIBLE) {
      Update();
    }
  }

 private:
  friend class content::WebContentsUserData<ReaderWatcher>;

  explicit ReaderWatcher(content::WebContents* contents)
      : content::WebContentsObserver(contents),
        content::WebContentsUserData<ReaderWatcher>(*contents) {
    if (PrefService* local_state = LocalState()) {
      prefs_.Init(local_state);
      for (const char* pref : {kTextSizePref, kWidthPref, kColoursPref,
                               shell::kUiFontPref, shell::kThemePref,
                               shortcuts::kPrefName}) {
        prefs_.Add(pref, base::BindRepeating(&ReaderWatcher::Update,
                                             base::Unretained(this)));
      }
    }
  }

  // Websites' pages only: never Loafer's, Chromium's or an extension's.
  bool CanRun() {
    content::RenderFrameHost* rfh = web_contents()->GetPrimaryMainFrame();
    return rfh && rfh->IsRenderFrameLive() && rfh->IsActive() &&
           rfh->GetLastCommittedURL().SchemeIsHTTPOrHTTPS() &&
           !rfh->IsErrorDocument();
  }

  void Run(std::string_view script,
           content::RenderFrameHost::JavaScriptResultCallback callback) {
    web_contents()->GetPrimaryMainFrame()->ExecuteJavaScriptInIsolatedWorld(
        base::UTF8ToUTF16(script), std::move(callback),
        ISOLATED_WORLD_ID_CHROME_INTERNAL);
  }

  void Set(State state) {
    if (state == state_) {
      return;
    }
    state_ = state;
    Changed().Notify(web_contents());
  }

  // --- is there an article ---
  void CheckIn(base::TimeDelta delay) {
    check_.Start(FROM_HERE, delay, this, &ReaderWatcher::Check);
  }
  void Check() {
    if (!CanRun()) {
      return;
    }
    Run(Resource(IDR_LOAFER_READER_OFFER_JS),
        base::BindOnce(&ReaderWatcher::OnChecked, weak_factory_.GetWeakPtr(),
                       document_));
  }
  void OnChecked(int document, base::Value offered) {
    if (document == document_) {
      Set({.offered = offered.is_bool() && offered.GetBool(),
           .shown = state_.shown});
    }
  }

  // --- the reader itself ---
  void OnOpened(int document, base::Value opened) {
    if (document != document_) {
      return;
    }
    if (!opened.is_dict()) {
      Set({});
      SayNone();
      return;
    }
    Set({.offered = true, .shown = true});
    SendFaces(document, std::move(opened));
  }

  // Of Loafer's font, the alphabets this article is written in: all of them
  // together are megabytes.
  void SendFaces(int document, base::Value asked) {
    const base::ListValue* wanted =
        asked.is_dict() ? asked.GetDict().FindList("faces") : nullptr;
    if (document != document_ || !wanted || wanted->empty()) {
      return;
    }
    const std::vector<shell::UiFontFile> files = shell::UiFontFiles();
    base::ListValue faces;
    for (const base::Value& i : *wanted) {
      if (i.is_int() && i.GetInt() >= 0 &&
          static_cast<size_t>(i.GetInt()) < files.size()) {
        const shell::UiFontFile& file = files[i.GetInt()];
        faces.Append(base::DictValue()
                         .Set("range", file.range)
                         .Set("weight", file.weight)
                         .Set("data", shell::UiFontFileBase64(file)));
      }
    }
    Run(base::StrCat({"window.__loaferReader?.faces(",
                      base::WriteJson(faces).value_or("[]"), ")"}),
        base::NullCallback());
  }

  // As it is now: the colours, the font, the key.
  void Update() {
    if (!state_.shown || !CanRun()) {
      return;
    }
    Run(base::StrCat({"window.__loaferReader?.update(", Config(), ")"}),
        base::BindOnce(&ReaderWatcher::SendFaces, weak_factory_.GetWeakPtr(),
                       document_));
  }

  void Ask() {
    if (CanRun()) {
      Run("window.__loaferReader?.state()",
          base::BindOnce(&ReaderWatcher::OnState, weak_factory_.GetWeakPtr(),
                         document_));
    }
  }
  void OnState(int document, base::Value value) {
    if (document != document_ || !value.is_dict()) {
      return;
    }
    const base::DictValue& d = value.GetDict();
    const bool shown = d.FindBool("shown").value_or(false);
    // Also when it was closed by its own x or Escape since: a choice made just
    // before that counts.
    if (state_.shown) {
      KeepChoices(d);
    }
    Set({.offered = state_.offered || shown, .shown = shown});
    // A press held long, or a slow page: looked at again, twice.
    if (shown && --asks_left_ > 0) {
      ask_.Start(FROM_HERE, base::Milliseconds(700), this, &ReaderWatcher::Ask);
    }
  }
  // What "Aa" was set to. Only what it can be: the page can't reach the
  // reader, but it draws in the page's process.
  static void KeepChoices(const base::DictValue& d) {
    PrefService* local_state = LocalState();
    if (!local_state) {
      return;
    }
    if (std::optional<int> size = d.FindInt("size")) {
      local_state->SetInteger(kTextSizePref,
                              std::clamp(*size, kMinTextSize, kMaxTextSize));
    }
    Keep(d, "width", kWidthPref, {"narrow", "normal", "wide"});
    // A window without a space has only paper: not a choice made.
    if (d.FindBool("choose").value_or(false)) {
      Keep(d, "colours", kColoursPref, {"space", "paper"});
    }
  }
  static void Keep(const base::DictValue& d,
                   std::string_view key,
                   const char* pref,
                   std::initializer_list<std::string_view> known) {
    const std::string* value = d.FindString(key);
    if (value && std::ranges::find(known, *value) != known.end()) {
      LocalState()->SetString(pref, *value);
    }
  }

  std::string Config() {
    base::DictValue c;
    PrefService* local_state = LocalState();
    c.Set("size", std::clamp(local_state ? local_state->GetInteger(kTextSizePref)
                                         : kDefaultTextSize,
                             kMinTextSize, kMaxTextSize));
    c.Set("width", local_state ? local_state->GetString(kWidthPref) : "normal");
    c.Set("paper", Paper());
    std::optional<base::DictValue> space = SpaceColours();
    c.Set("choose", space.has_value());
    c.Set("colours", space && local_state
                         ? local_state->GetString(kColoursPref)
                         : "paper");
    c.Set("space", space ? std::move(*space) : Paper());
    c.Set("font", shell::UiFontStack());
    base::ListValue ranges;
    for (const shell::UiFontFile& file : shell::UiFontFiles()) {
      ranges.Append(file.range);
    }
    c.Set("ranges", std::move(ranges));
    c.Set("family", shell::UiFontFamily());
    c.Set("ms", static_cast<int>(
                    motion::Duration(motion::kStandard).InMilliseconds()));
    base::ListValue paths;
    for (const char* d : lucide::kX) {
      paths.Append(d);
    }
    c.Set("close", std::move(paths));
    const std::u16string key = shortcuts::ShortcutText(IDC_LOAFER_READER_VIEW);
    c.Set("closeLabel",
          base::StrCat({"Back to the page (",
                        key.empty() ? "Esc" : base::UTF16ToUTF8(key), ")"}));
    return base::WriteJson(c).value_or("{}");
  }

  // The space's colour or its two, a little lighter (Shade()).
  std::optional<base::DictValue> SpaceColours() {
    const ui::ColorProvider* page = shell::PageColorProvider(web_contents());
    if (!page) {
      return std::nullopt;
    }
    const SkColor text = page->GetColor(ui::kColorSysOnSurface);
    SkColor from = page->GetColor(ui::kColorSysSurface);
    SkColor to = from;
    SpacesService* spaces = SpacesServiceFactory::GetForProfile(
        Profile::FromBrowserContext(web_contents()->GetBrowserContext()));
    BrowserWindowInterface* window = SpacesService::WindowOf(web_contents());
    const auto colors =
        spaces && window ? spaces->WindowColors(window->GetSessionID().id())
                         : std::nullopt;
    const bool dark = shell::PageDarkScheme(web_contents()).value_or(false);
    if (colors) {
      from = Shade(colors->first, text, dark);
      to = colors->second ? Shade(*colors->second, text, dark) : from;
    }
    return Look(from, to, text, dark);
  }

  void SayNone() {
    BrowserWindowInterface* window = SpacesService::WindowOf(web_contents());
    ToastService* service = window ? ToastService::From(window) : nullptr;
    if (ToastController* toasts =
            service ? service->toast_controller() : nullptr) {
      ToastParams params(ToastId::kLoaferNoArticle);
      params.body_string_override = u"No article found on this page";
      toasts->MaybeShowToast(std::move(params));
    }
  }

  State state_;
  // Counts pages, and openings: an answer about an older one is dropped.
  int document_ = 0;
  int asks_left_ = 0;
  base::OneShotTimer check_;
  base::OneShotTimer ask_;
  PrefChangeRegistrar prefs_;
  base::WeakPtrFactory<ReaderWatcher> weak_factory_{this};

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(ReaderWatcher);

}  // namespace

void RegisterLocalStatePrefs(PrefRegistrySimple* registry) {
  registry->RegisterIntegerPref(kTextSizePref, kDefaultTextSize);
  registry->RegisterStringPref(kWidthPref, "normal");
  registry->RegisterStringPref(kColoursPref, "space");
}

void Watch(content::WebContents* contents) {
  if (contents) {
    ReaderWatcher::CreateForWebContents(contents);
  }
}

State StateOf(content::WebContents* contents) {
  const ReaderWatcher* watcher =
      contents ? ReaderWatcher::FromWebContents(contents) : nullptr;
  return watcher ? watcher->state() : State();
}

base::CallbackListSubscription OnChanged(
    base::RepeatingCallback<void(content::WebContents*)> callback) {
  return Changed().Add(std::move(callback));
}

void Toggle(BrowserWindowInterface* window) {
  TabStripModel* model = window ? window->GetTabStripModel() : nullptr;
  content::WebContents* contents =
      model ? model->GetActiveWebContents() : nullptr;
  if (ReaderWatcher* watcher =
          contents ? ReaderWatcher::FromWebContents(contents) : nullptr) {
    watcher->Toggle();
  }
}

}  // namespace loafer::reader
