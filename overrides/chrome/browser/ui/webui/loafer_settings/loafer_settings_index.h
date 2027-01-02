// The command bar's @settings (LOAF-315): Loafer's Settings page, loaded
// hidden, answering what the bar asks of it.
//
// Every row of the Settings window, and what each switch does, is made by
// the window's page (rows.ts and its groups), so the bar asks a live copy of
// that page rather than a list kept beside it: loaded with ?index, in a
// WebContents that is never shown and isn't a tab, it builds every group and
// answers GetIndex (each group and row as it is now) and FlipRow (a switch
// clicked, its group's own code running as a click in the window would).
// One per profile -- the normal one's, as the window's -- started when the
// bar offers @settings and gone after a minute without a question.
#ifndef CHROME_BROWSER_UI_WEBUI_LOAFER_SETTINGS_LOAFER_SETTINGS_INDEX_H_
#define CHROME_BROWSER_UI_WEBUI_LOAFER_SETTINGS_LOAFER_SETTINGS_INDEX_H_

#include <memory>
#include <string>
#include <vector>

#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "base/timer/timer.h"
#include "chrome/browser/profiles/profile_observer.h"
#include "chrome/browser/ui/webui/loafer_settings/loafer_settings.mojom.h"

class Profile;

namespace content {
class WebContents;
}

class LoaferSettingsIndex : public ProfileObserver {
 public:
  using IndexCallback = base::OnceCallback<void(
      std::vector<loafer_settings::mojom::SettingGroupPtr> groups,
      std::vector<loafer_settings::mojom::SettingRowPtr> rows)>;
  using FlipCallback = base::OnceCallback<void(bool ok, bool on)>;
  using SetCallback = base::OnceCallback<void(bool ok, int32_t value)>;

  // |profile|'s, the normal profile's for a private one; made if needed.
  static LoaferSettingsIndex* Get(Profile* profile);
  // The hidden page's handler is up (LoaferSettingsUI): |page| answers now.
  // A no-op for any other Settings page -- the window's.
  static void OnPageReady(content::WebContents* contents,
                          loafer_settings::mojom::Page* page);
  // Its handler went (the page reloaded or its renderer gone): it answers
  // nothing until it's up again.
  static void OnPageGone(content::WebContents* contents);
  // Whether |contents| is a hidden index page, not the window's.
  static bool IsIndexContents(content::WebContents* contents);

  LoaferSettingsIndex(const LoaferSettingsIndex&) = delete;
  LoaferSettingsIndex& operator=(const LoaferSettingsIndex&) = delete;
  ~LoaferSettingsIndex() override;

  // Starts the page loading, ahead of the first question.
  void Prepare();
  // Every group and row, once the page has built them; empty if it can't.
  void GetIndex(IndexCallback callback);
  // The switch |key| flipped, as a click on it.
  void Flip(const std::string& key, FlipCallback callback);
  // The switch |key| on (1) or off (0), or its choice |value| taken, as a
  // click on it (LOAF-670).
  void Set(const std::string& key, int32_t value, SetCallback callback);

 private:
  explicit LoaferSettingsIndex(Profile* profile);

  // Runs |then| with the page once it answers, loading it if it isn't.
  void WithPage(base::OnceCallback<void(loafer_settings::mojom::Page*)> then);
  void Load();
  void Unload();
  // A question came: the page stays another minute.
  void Touch();

  // ProfileObserver:
  void OnProfileWillBeDestroyed(Profile* profile) override;

  raw_ptr<Profile> profile_;
  std::unique_ptr<content::WebContents> contents_;
  // The page's own remote, held by its handler in |contents_|; null until
  // the handler is up, and again once |contents_| goes.
  raw_ptr<loafer_settings::mojom::Page> page_ = nullptr;
  std::vector<base::OnceCallback<void(loafer_settings::mojom::Page*)>> waiting_;
  base::OneShotTimer idle_;
  base::ScopedObservation<Profile, ProfileObserver> profile_observation_{this};
  base::WeakPtrFactory<LoaferSettingsIndex> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_WEBUI_LOAFER_SETTINGS_LOAFER_SETTINGS_INDEX_H_
