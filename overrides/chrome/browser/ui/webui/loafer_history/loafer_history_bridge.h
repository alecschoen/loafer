#ifndef CHROME_BROWSER_UI_WEBUI_LOAFER_HISTORY_LOAFER_HISTORY_BRIDGE_H_
#define CHROME_BROWSER_UI_WEBUI_LOAFER_HISTORY_LOAFER_HISTORY_BRIDGE_H_

#include <string>
#include <vector>

#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "base/task/cancelable_task_tracker.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "components/history/core/browser/history_service.h"
#include "components/history/core/browser/history_service_observer.h"
#include "url/gurl.h"

class Profile;

namespace loafer {

// One page in the history as Loafer lists it (LOAF-283): a page once a day,
// at its latest visit that day, as Chromium's history page lists them.
struct HistoryEntry {
  GURL url;
  std::u16string title;
  base::Time time;
};

// The profile's history for Loafer's history page (LOAF-283): what it lists,
// what it removes, and word when it changes. A private window's profile keeps no history: it lists nothing.
class LoaferHistoryBridge : public history::HistoryServiceObserver {
 public:
  using QueryCallback = base::OnceCallback<void(std::vector<HistoryEntry> entries,
                                                bool reached_beginning)>;

  // |changed| runs, at most four times a second, when a page is visited or
  // history is removed -- by Loafer or anywhere else.
  LoaferHistoryBridge(Profile* profile, base::RepeatingClosure changed);
  LoaferHistoryBridge(const LoaferHistoryBridge&) = delete;
  LoaferHistoryBridge& operator=(const LoaferHistoryBridge&) = delete;
  ~LoaferHistoryBridge() override;

  // Newest first, matching |text| (all when empty), from |begin| up to |end|
  // (null: unbounded), at most |max| (0: all).
  void Query(const std::u16string& text,
             base::Time begin,
             base::Time end,
             int max,
             QueryCallback callback);

  // Each entry as listed: every visit to its page on the day of its time.
  void Remove(const std::vector<HistoryEntry>& entries);

  // Every visit to |host|'s pages between |begin| and |end| (null:
  // unbounded).
  void RemoveSite(const std::string& host, base::Time begin, base::Time end);

  // history::HistoryServiceObserver:
  void OnURLVisited(history::HistoryService* history_service,
                    const history::VisitedURLInfo& visited_url_info) override;
  void OnURLsModified(history::HistoryService* history_service,
                      const history::URLRows& changed_urls) override;
  void OnHistoryDeletions(history::HistoryService* history_service,
                          const history::DeletionInfo& deletion_info) override;
  void HistoryServiceBeingDeleted(
      history::HistoryService* history_service) override;

 private:
  void Changed();

  raw_ptr<history::HistoryService> history_;
  base::RepeatingClosure changed_;
  base::OneShotTimer batch_;
  base::CancelableTaskTracker tracker_;
  base::ScopedObservation<history::HistoryService,
                          history::HistoryServiceObserver>
      observation_{this};
  base::WeakPtrFactory<LoaferHistoryBridge> weak_factory_{this};
};

}  // namespace loafer

#endif  // CHROME_BROWSER_UI_WEBUI_LOAFER_HISTORY_LOAFER_HISTORY_BRIDGE_H_
