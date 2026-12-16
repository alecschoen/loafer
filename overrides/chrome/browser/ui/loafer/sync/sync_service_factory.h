#ifndef CHROME_BROWSER_UI_LOAFER_SYNC_SYNC_SERVICE_FACTORY_H_
#define CHROME_BROWSER_UI_LOAFER_SYNC_SYNC_SERVICE_FACTORY_H_

#include "base/no_destructor.h"
#include "chrome/browser/profiles/profile_keyed_service_factory.h"

class Profile;

namespace loafer::sync {

class SyncService;

// One per regular profile, made with it: a set-up sync connects at start.
// None for private windows or guests.
class SyncServiceFactory : public ProfileKeyedServiceFactory {
 public:
  static SyncService* GetForProfile(Profile* profile);
  static SyncServiceFactory* GetInstance();

 private:
  friend base::NoDestructor<SyncServiceFactory>;
  SyncServiceFactory();
  ~SyncServiceFactory() override;

  // BrowserContextKeyedServiceFactory:
  std::unique_ptr<KeyedService> BuildServiceInstanceForBrowserContext(
      content::BrowserContext* context) const override;
  bool ServiceIsCreatedWithBrowserContext() const override;
  bool ServiceIsNULLWhileTesting() const override;
};

}  // namespace loafer::sync

#endif  // CHROME_BROWSER_UI_LOAFER_SYNC_SYNC_SERVICE_FACTORY_H_
