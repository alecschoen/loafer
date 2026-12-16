#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"

#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/themes/theme_service_factory.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"

namespace loafer {

// static
SpacesService* SpacesServiceFactory::GetForProfile(Profile* profile) {
  return static_cast<SpacesService*>(
      GetInstance()->GetServiceForBrowserContext(profile, true));
}

// static
SpacesServiceFactory* SpacesServiceFactory::GetInstance() {
  static base::NoDestructor<SpacesServiceFactory> instance;
  return instance.get();
}

SpacesServiceFactory::SpacesServiceFactory()
    : ProfileKeyedServiceFactory(
          "LoaferSpacesService",
          // A private window's profile gets the normal profile's service
          // (LOAF-140): its window has a space of its own there, in memory,
          // and its sidebar's handler refuses whatever would save. With
          // kOriginalOnly it got none, and its sidebar stayed blind: no
          // tabs, no spaces, Chromium's colours.
          ProfileSelections::Builder()
              .WithRegular(ProfileSelection::kRedirectedToOriginal)
              .WithGuest(ProfileSelection::kOriginalOnly)
              .Build()) {
  // It resets a theme left from the space colour's profile-wide days.
  DependsOn(ThemeServiceFactory::GetInstance());
}

SpacesServiceFactory::~SpacesServiceFactory() = default;

std::unique_ptr<KeyedService>
SpacesServiceFactory::BuildServiceInstanceForBrowserContext(
    content::BrowserContext* context) const {
  return std::make_unique<SpacesService>(Profile::FromBrowserContext(context));
}

bool SpacesServiceFactory::ServiceIsCreatedWithBrowserContext() const {
  return true;
}

bool SpacesServiceFactory::ServiceIsNULLWhileTesting() const {
  return true;
}

}  // namespace loafer
