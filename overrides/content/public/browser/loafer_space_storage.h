// Loafer (LOAF-696): what content/ needs to know of a space's own storage
// (chrome/browser/ui/loafer/spaces/space_storage.h), so its notifications
// find their way back to it. A notification's id is all that comes back when
// it's pressed, so the id of one from such a storage names it: a mark behind
// the id's first letter, before the site's address, where no site can write.
// Ids from the default storage are Chromium's own, unchanged.
#ifndef CONTENT_PUBLIC_BROWSER_LOAFER_SPACE_STORAGE_H_
#define CONTENT_PUBLIC_BROWSER_LOAFER_SPACE_STORAGE_H_

#include <string>
#include <string_view>

#include "content/common/content_export.h"

class GURL;

namespace content {

class BrowserContext;
class StoragePartition;
class StoragePartitionConfig;

// The domain of every space's own storage partition.
inline constexpr char kLoaferSpaceStorageDomain[] = "loafer";

CONTENT_EXPORT bool IsLoaferSpaceStorage(const StoragePartitionConfig& storage);

// The mark for ids of notifications from |storage|: empty when it isn't a
// space's own.
std::string LoaferNotificationMark(const StoragePartitionConfig& storage);

// The name of the partition |notification_id| is marked with, or empty.
CONTENT_EXPORT std::string LoaferStorageOfNotification(
    std::string_view notification_id);

// Where |notification_id| of |origin| is kept, and its service worker.
StoragePartition* LoaferPartitionOfNotification(
    BrowserContext* context,
    std::string_view notification_id,
    const GURL& origin);

}  // namespace content

#endif  // CONTENT_PUBLIC_BROWSER_LOAFER_SPACE_STORAGE_H_
