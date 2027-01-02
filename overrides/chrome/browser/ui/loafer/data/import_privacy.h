// Loafer: what a settings file would do to your privacy (LOAF-685). A file
// to import (LOAF-157) can come from anyone, and can hold another DNS
// server, another search engine, the ad blocker switched off. Each such
// change is named in the preview with a switch of its own, off at first;
// one left off keeps what this profile has.
#ifndef CHROME_BROWSER_UI_LOAFER_DATA_IMPORT_PRIVACY_H_
#define CHROME_BROWSER_UI_LOAFER_DATA_IMPORT_PRIVACY_H_

#include <set>
#include <string>
#include <vector>

#include "base/values.h"

class Profile;

namespace loafer {

// One change, as the preview's row says it.
struct PrivacyChange {
  std::string id;
  std::string label;
  std::string sub;
};

// Takes out what no file may set, whoever made it: a permission for every
// site, a DNS server that isn't one, a search engine without a secure
// address, but for one on this computer or its own network, and one whose
// keyword nobody can type.
void RefuseUnsafe(base::DictValue& data);

// What |data| would loosen in |profile|, as it is now. Nothing that is the
// same here, or stricter in the file.
std::vector<PrivacyChange> PrivacyChangesIn(Profile* profile,
                                            const base::DictValue& data);

// Takes out of |data| every such change whose id isn't in |accepted|. With
// |replace|, which clears a site's own rules first, the profile's own are
// put in it where dropping one would loosen something.
void KeepOwnPrivacy(Profile* profile,
                    const std::set<std::string>& accepted,
                    bool replace,
                    base::DictValue& data);

}  // namespace loafer

#endif  // CHROME_BROWSER_UI_LOAFER_DATA_IMPORT_PRIVACY_H_
