#include "chrome/browser/ui/loafer/sync/sync_service_factory.h"

#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/loafer/sync/sync_service.h"

namespace loafer::sync {

// static
SyncService* SyncServiceFactory::GetForProfile(Profile* profile) {
  return static_cast<SyncService*>(
      GetInstance()->GetServiceForBrowserContext(profile, true));
}

// static
SyncServiceFactory* SyncServiceFactory::GetInstance() {
  static base::NoDestructor<SyncServiceFactory> instance;
  return instance.get();
}

SyncServiceFactory::SyncServiceFactory()
    : ProfileKeyedServiceFactory(
          "LoaferSyncService",
          ProfileSelections::Builder()
              .WithRegular(ProfileSelection::kOriginalOnly)
              .WithGuest(ProfileSelection::kNone)
              .Build()) {
  DependsOn(SpacesServiceFactory::GetInstance());
}

SyncServiceFactory::~SyncServiceFactory() = default;

std::unique_ptr<KeyedService>
SyncServiceFactory::BuildServiceInstanceForBrowserContext(
    content::BrowserContext* context) const {
  return std::make_unique<SyncService>(Profile::FromBrowserContext(context));
}

bool SyncServiceFactory::ServiceIsCreatedWithBrowserContext() const {
  return true;
}

bool SyncServiceFactory::ServiceIsNULLWhileTesting() const {
  return true;
}

}  // namespace loafer::sync
