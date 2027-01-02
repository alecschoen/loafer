#include "chrome/browser/ui/webui/loafer_settings/loafer_settings_index.h"

#include <utility>

#include "base/containers/flat_map.h"
#include "base/functional/bind.h"
#include "base/no_destructor.h"
#include "base/time/time.h"
#include "chrome/browser/profiles/profile.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/site_instance.h"
#include "content/public/browser/web_contents.h"
#include "mojo/public/cpp/bindings/callback_helpers.h"
#include "ui/base/page_transition_types.h"
#include "url/gurl.h"

namespace {

// The Settings page, told by ?index that it answers the bar.
constexpr char kIndexURL[] = "chrome://loafer-settings.top-chrome/?index";
// How long the page stays after the last question.
constexpr base::TimeDelta kIdle = base::Seconds(60);

base::flat_map<Profile*, std::unique_ptr<LoaferSettingsIndex>>& Indexes() {
  static base::NoDestructor<
      base::flat_map<Profile*, std::unique_ptr<LoaferSettingsIndex>>>
      indexes;
  return *indexes;
}

}  // namespace

// static
LoaferSettingsIndex* LoaferSettingsIndex::Get(Profile* profile) {
  if (!profile) {
    return nullptr;
  }
  profile = profile->GetOriginalProfile();
  auto& indexes = Indexes();
  auto it = indexes.find(profile);
  if (it == indexes.end()) {
    it = indexes
             .emplace(profile,
                      base::WrapUnique(new LoaferSettingsIndex(profile)))
             .first;
  }
  return it->second.get();
}

// static
void LoaferSettingsIndex::OnPageReady(content::WebContents* contents,
                                      loafer_settings::mojom::Page* page) {
  for (auto& [profile, index] : Indexes()) {
    if (index->contents_ && index->contents_.get() == contents) {
      index->page_ = page;
      auto waiting = std::move(index->waiting_);
      for (auto& then : waiting) {
        std::move(then).Run(page);
      }
      return;
    }
  }
}

// static
void LoaferSettingsIndex::OnPageGone(content::WebContents* contents) {
  for (auto& [profile, index] : Indexes()) {
    if (index->contents_ && index->contents_.get() == contents) {
      index->page_ = nullptr;
    }
  }
}

// static
bool LoaferSettingsIndex::IsIndexContents(content::WebContents* contents) {
  for (auto& [profile, index] : Indexes()) {
    if (index->contents_ && index->contents_.get() == contents) {
      return true;
    }
  }
  return false;
}

LoaferSettingsIndex::LoaferSettingsIndex(Profile* profile)
    : profile_(profile) {
  profile_observation_.Observe(profile);
}

LoaferSettingsIndex::~LoaferSettingsIndex() = default;

void LoaferSettingsIndex::Prepare() {
  Touch();
  if (!contents_) {
    Load();
  }
}

void LoaferSettingsIndex::GetIndex(IndexCallback callback) {
  // Answered empty if the page goes before it answers.
  auto answer = mojo::WrapCallbackWithDefaultInvokeIfNotRun(
      std::move(callback),
      std::vector<loafer_settings::mojom::SettingGroupPtr>(),
      std::vector<loafer_settings::mojom::SettingRowPtr>());
  WithPage(base::BindOnce(
      [](IndexCallback answer, loafer_settings::mojom::Page* page) {
        page->GetIndex(std::move(answer));
      },
      std::move(answer)));
}

void LoaferSettingsIndex::Flip(const std::string& key, FlipCallback callback) {
  auto answer = mojo::WrapCallbackWithDefaultInvokeIfNotRun(
      std::move(callback), false, false);
  WithPage(base::BindOnce(
      [](const std::string& key, FlipCallback answer,
         loafer_settings::mojom::Page* page) {
        page->FlipRow(key, std::move(answer));
      },
      key, std::move(answer)));
}

void LoaferSettingsIndex::Set(const std::string& key,
                              int32_t value,
                              SetCallback callback) {
  auto answer = mojo::WrapCallbackWithDefaultInvokeIfNotRun(
      std::move(callback), false, 0);
  WithPage(base::BindOnce(
      [](const std::string& key, int32_t value, SetCallback answer,
         loafer_settings::mojom::Page* page) {
        page->SetRow(key, value, std::move(answer));
      },
      key, value, std::move(answer)));
}

void LoaferSettingsIndex::WithPage(
    base::OnceCallback<void(loafer_settings::mojom::Page*)> then) {
  Touch();
  if (page_) {
    std::move(then).Run(page_);
    return;
  }
  waiting_.push_back(std::move(then));
  if (!contents_) {
    Load();
  }
}

void LoaferSettingsIndex::Load() {
  content::WebContents::CreateParams params(profile_);
  // A site instance for the page's own URL, as Chromium's top-chrome pages
  // (and Loafer's Settings window, through WebUIContentsWrapper) get one
  // (webui_contents_preload_manager.cc): then it joins the top-chrome
  // renderer. Without it, it took the spare renderer and Chromium started a
  // new spare: 22-32 MB more for its minute alive (LOAF-230).
  params.site_instance =
      content::SiteInstance::CreateForURL(profile_, GURL(kIndexURL));
  contents_ = content::WebContents::Create(params);
  contents_->GetController().LoadURL(GURL(kIndexURL), content::Referrer(),
                                     ui::PAGE_TRANSITION_AUTO_TOPLEVEL,
                                     std::string());
}

void LoaferSettingsIndex::Unload() {
  page_ = nullptr;
  // The questions still waiting are answered empty as their callbacks go.
  waiting_.clear();
  contents_.reset();
}

void LoaferSettingsIndex::Touch() {
  idle_.Start(FROM_HERE, kIdle,
              base::BindOnce(&LoaferSettingsIndex::Unload,
                             weak_factory_.GetWeakPtr()));
}

void LoaferSettingsIndex::OnProfileWillBeDestroyed(Profile* profile) {
  // The page goes before its profile does, and this with it.
  Unload();
  profile_observation_.Reset();
  Indexes().erase(profile);
}
