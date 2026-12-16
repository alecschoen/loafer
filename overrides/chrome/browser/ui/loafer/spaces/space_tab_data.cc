#include "chrome/browser/ui/loafer/spaces/space_tab_data.h"

namespace loafer {

SpaceTabData::SpaceTabData(content::WebContents* contents)
    : content::WebContentsUserData<SpaceTabData>(*contents) {}

SpaceTabData::~SpaceTabData() = default;

WEB_CONTENTS_USER_DATA_KEY_IMPL(SpaceTabData);

}  // namespace loafer
