#ifndef CHROME_BROWSER_UI_LOAFER_SPACES_SPACES_SERVICE_FACTORY_H_
#define CHROME_BROWSER_UI_LOAFER_SPACES_SPACES_SERVICE_FACTORY_H_

#include "base/no_destructor.h"
#include "chrome/browser/profiles/profile_keyed_service_factory.h"

class Profile;

namespace loafer {

class SpacesService;

// Modeled on PinnedTabServiceFactory: one service per regular profile,
// created with the profile so it observes tab strips from the first window.
class SpacesServiceFactory : public ProfileKeyedServiceFactory {
 public:
  static SpacesService* GetForProfile(Profile* profile);
  static SpacesServiceFactory* GetInstance();

 private:
  friend base::NoDestructor<SpacesServiceFactory>;
  SpacesServiceFactory();
  ~SpacesServiceFactory() override;

  // BrowserContextKeyedServiceFactory:
  std::unique_ptr<KeyedService> BuildServiceInstanceForBrowserContext(
      content::BrowserContext* context) const override;
  bool ServiceIsCreatedWithBrowserContext() const override;
  bool ServiceIsNULLWhileTesting() const override;
};

}  // namespace loafer

#endif  // CHROME_BROWSER_UI_LOAFER_SPACES_SPACES_SERVICE_FACTORY_H_
