#include "content/public/browser/loafer_space_storage.h"

#include "base/strings/strcat.h"
#include "content/public/browser/browser_context.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/storage_partition_config.h"
#include "url/gurl.h"

namespace content {

namespace {
constexpr char kMark = '@';
constexpr char kSeparator = '#';  // notification_id_generator.cc's
}  // namespace

bool IsLoaferSpaceStorage(const StoragePartitionConfig& storage) {
  return storage.partition_domain() == kLoaferSpaceStorageDomain;
}

std::string LoaferNotificationMark(const StoragePartitionConfig& storage) {
  return IsLoaferSpaceStorage(storage)
             ? base::StrCat({std::string_view(&kMark, 1u),
                             storage.partition_name()})
             : std::string();
}

std::string LoaferStorageOfNotification(std::string_view notification_id) {
  const std::string_view head =
      notification_id.substr(0, notification_id.find(kSeparator));
  const size_t mark = head.find(kMark);
  return mark == std::string_view::npos ? std::string()
                                        : std::string(head.substr(mark + 1));
}

StoragePartition* LoaferPartitionOfNotification(
    BrowserContext* context,
    std::string_view notification_id,
    const GURL& origin) {
  const std::string storage = LoaferStorageOfNotification(notification_id);
  if (storage.empty()) {
    return context->GetStoragePartitionForUrl(origin);
  }
  return context->GetStoragePartition(StoragePartitionConfig::Create(
      context, kLoaferSpaceStorageDomain, storage, /*in_memory=*/false));
}

}  // namespace content
