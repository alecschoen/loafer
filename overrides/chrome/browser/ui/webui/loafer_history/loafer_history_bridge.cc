#include "chrome/browser/ui/webui/loafer_history/loafer_history_bridge.h"

#include <set>
#include <utility>

#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "chrome/browser/history/history_service_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "components/history/core/browser/history_types.h"
#include "components/keyed_service/core/service_access_type.h"

namespace loafer {

namespace {

// How often a change goes out: a page loading visits several URLs in a row
// (redirects, a title arriving), and the lists reload once for them all.
constexpr base::TimeDelta kBatch = base::Milliseconds(250);

}  // namespace

LoaferHistoryBridge::LoaferHistoryBridge(Profile* profile,
                                         base::RepeatingClosure changed)
    : changed_(std::move(changed)) {
  // None for a private window's profile, which keeps no history: the
  // factory would hand it the normal profile's.
  if (!profile->IsOffTheRecord()) {
    history_ = HistoryServiceFactory::GetForProfile(
        profile, ServiceAccessType::EXPLICIT_ACCESS);
  }
  if (history_) {
    observation_.Observe(history_.get());
  }
}

LoaferHistoryBridge::~LoaferHistoryBridge() = default;

void LoaferHistoryBridge::Query(const std::u16string& text,
                                base::Time begin,
                                base::Time end,
                                int max,
                                QueryCallback callback) {
  if (!history_) {
    std::move(callback).Run({}, true);
    return;
  }
  history::QueryOptions options;
  options.begin_time = begin;
  options.end_time = end;
  options.max_count = max;
  // A page once a day, as Chromium's history page lists it.
  options.duplicate_policy = history::QueryOptions::REMOVE_DUPLICATES_PER_DAY;
  history_->QueryHistory(
      text, options,
      base::BindOnce(
          [](QueryCallback callback, history::QueryResults results) {
            std::vector<HistoryEntry> entries;
            entries.reserve(results.size());
            for (const history::URLResult& r : results) {
              entries.push_back({r.url(), r.title(), r.visit_time()});
            }
            // Nothing more in the range, as BrowsingHistoryService reads it
            // (M159 replaced reached_beginning() with has_more_results()).
            std::move(callback).Run(std::move(entries),
                                    !results.has_more_results());
          },
          std::move(callback)),
      &tracker_);
}

void LoaferHistoryBridge::Remove(const std::vector<HistoryEntry>& entries) {
  if (!history_ || entries.empty()) {
    return;
  }
  // As Chromium's page removes an entry (BrowsingHistoryService::
  // RemoveVisits): its URL's visits over that whole day.
  std::vector<history::ExpireHistoryArgs> expire;
  for (const HistoryEntry& e : entries) {
    history::ExpireHistoryArgs args;
    args.SetTimeRangeForOneDay(e.time);
    args.urls.insert(e.url);
    expire.push_back(std::move(args));
  }
  history_->ExpireHistory(expire, base::DoNothing(), &tracker_);
}

void LoaferHistoryBridge::RemoveSite(const std::string& host,
                                     base::Time begin,
                                     base::Time end) {
  if (!history_ || host.empty()) {
    return;
  }
  // The site's pages in that time, then their visits in it.
  history::QueryOptions options;
  options.begin_time = begin;
  options.end_time = end;
  options.duplicate_policy = history::QueryOptions::REMOVE_ALL_DUPLICATES;
  history_->QueryHistory(
      std::u16string(), options,
      base::BindOnce(
          [](base::WeakPtr<LoaferHistoryBridge> self, std::string host,
             base::Time begin, base::Time end,
             history::QueryResults results) {
            if (!self || !self->history_) {
              return;
            }
            std::set<GURL> urls;
            for (const history::URLResult& r : results) {
              if (r.url().host() == host) {
                urls.insert(r.url());
              }
            }
            if (urls.empty()) {
              return;
            }
            self->history_->ExpireHistoryBetween(
                urls, std::nullopt, begin, end.is_null() ? base::Time::Now() : end,
                /*user_initiated=*/true, base::DoNothing(), &self->tracker_);
          },
          weak_factory_.GetWeakPtr(), host, begin, end),
      &tracker_);
}

void LoaferHistoryBridge::OnURLVisited(
    history::HistoryService* history_service,
    const history::VisitedURLInfo& visited_url_info) {
  Changed();
}

void LoaferHistoryBridge::OnURLsModified(
    history::HistoryService* history_service,
    const history::URLRows& changed_urls) {
  Changed();
}

void LoaferHistoryBridge::OnHistoryDeletions(
    history::HistoryService* history_service,
    const history::DeletionInfo& deletion_info) {
  Changed();
}

void LoaferHistoryBridge::HistoryServiceBeingDeleted(
    history::HistoryService* history_service) {
  observation_.Reset();
  tracker_.TryCancelAll();
  history_ = nullptr;
}

void LoaferHistoryBridge::Changed() {
  if (batch_.IsRunning()) {
    return;
  }
  batch_.Start(FROM_HERE, kBatch, changed_);
}

}  // namespace loafer
