// Loafer: a space's profile's storage (LOAF-301). See below.

#ifndef CHROME_BROWSER_UI_LOAFER_SPACES_SPACE_STORAGE_H_
#define CHROME_BROWSER_UI_LOAFER_SPACES_SPACE_STORAGE_H_

#include <cstdint>
#include <map>
#include <memory>
#include <string>

#include "base/memory/scoped_refptr.h"
#include "content/public/browser/loafer_space_storage.h"
#include "content/public/browser/storage_partition_config.h"

class BrowserWindowInterface;
namespace base {
class Time;
}
class GURL;
struct NavigateParams;
class Profile;

namespace content {
class BrowsingDataFilterBuilder;
class NavigationThrottleRegistry;
class SiteInstance;
class WebContents;
}  // namespace content

// A space's profile (LOAF-301): its own cookies, site data and logins, as
// Arc's. Not a Chromium profile -- a window holds one of those -- but a
// storage partition of this one, "loafer"/"p<id>", which Chromium keeps a tab
// in from its first page to its last. Profile 0 is the default partition,
// every space's to start. History, saved passwords, autofill and site
// settings stay the profile's own, shared by all.
//
// A tab can't change its partition: where its storage has to change -- a
// page typed into a tab of another profile, a tab moved to a space on
// another one -- a new tab takes its place.
namespace loafer {

inline constexpr const char* kSpaceStorageDomain =
    content::kLoaferSpaceStorageDomain;

// The partition of |space_profile_id|; 0 or less, the default.
content::StoragePartitionConfig SpaceStorage(Profile* profile,
                                             int32_t space_profile_id);

// The space profile |contents|' pages are in: 0 for the default partition
// (and for any other that isn't a space's).
int32_t SpaceProfileOf(content::WebContents* contents);

// Pages kept in a space's storage: the web's, and their source
// (view-source:). loafer:// and extension pages,
// files and the like stay in the default partition, where they work.
bool UsesSpaceStorage(const GURL& url);

// For a new tab in |window| opening |url|, from |source| (the tab it was
// opened from; may be null): a SiteInstance in its space's storage, or null
// to leave it to Chromium -- the default profile, a private window, a page
// that isn't the web's.
scoped_refptr<content::SiteInstance> SiteInstanceForNewTab(
    BrowserWindowInterface* window,
    content::WebContents* source,
    const GURL& url);

// For a tab coming back -- a restart, Ctrl+Shift+T -- showing |url|: a
// SiteInstance in the storage of the space its session |extra_data| names,
// or null for the default.
scoped_refptr<content::SiteInstance> SiteInstanceForRestoredTab(
    Profile* profile,
    const std::map<std::string, std::string>& extra_data,
    const GURL& url);

// For an empty tab taking |old|'s place -- Chromium unloading it -- a
// SiteInstance in |old|'s storage, or null when that's the default.
scoped_refptr<content::SiteInstance> SiteInstanceForReplacing(
    content::WebContents* old);

// Whether |url|, opened by the browser in |contents| -- typed, from the
// command bar, a favourite -- needs another tab: |contents|' storage isn't
// the one its space's profile wants for it.
bool NeedsOtherStorage(BrowserWindowInterface* window,
                       content::WebContents* contents,
                       const GURL& url);

// Puts a new, empty tab in the right storage for |url| in |contents|' place
// in |window|'s strip -- its space, pin and name carried over, as an
// unloaded tab's are -- and returns it, to load |url| in. |contents| is
// destroyed once the call stack has unwound. Null if it isn't in |window|.
content::WebContents* SwapForStorage(BrowserWindowInterface* window,
                                     content::WebContents* contents,
                                     const GURL& url);

// For a page a site opens with no tab to go by (LOAF-696) -- its worker's
// clients.openWindow(), a notification pressed once its page is gone: aims
// |params| at a window showing a space that uses |storage|, the site's
// logins there, whichever space is on screen. Failing one, the window used
// last switches to one: the space where |site| is open, else the first. False
// if no space uses |storage| any more: open nothing. What isn't a space's
// site -- a private window's, an extension, an app of its own -- is left to
// Chromium.
bool AimAtStorage(NavigateParams& params,
                  const content::StoragePartitionConfig& storage,
                  const GURL& site);

// The storage a notification was shown from.
content::StoragePartitionConfig StorageOfNotification(
    Profile* profile,
    const std::string& notification_id);

// Whether that storage was a space profile's that is deleted since. Asking
// for it would make it anew.
bool NotificationStorageGone(Profile* profile,
                             const std::string& notification_id);

// Follows a link from a page kept in the default storage (a file, the
// history) to the web in its space's storage, in a tab in its place.
void MaybeAddStorageThrottle(content::NavigationThrottleRegistry& registry);

// Clearing browsing data (Chromium's Clear browsing data, Loafer's clear on
// quit): the same, from each space profile's storage too, which Chromium's
// own clearing never reached. |filter| as the clearing's; one already for a
// storage of its own is left alone (so this doesn't run again for these).
void ClearSpaceStorages(Profile* profile,
                        const base::Time& begin,
                        const base::Time& end,
                        uint64_t remove_mask,
                        content::BrowsingDataFilterBuilder* filter,
                        uint64_t origin_type_mask);

}  // namespace loafer

#endif  // CHROME_BROWSER_UI_LOAFER_SPACES_SPACE_STORAGE_H_
