// Loafer: which space a tab belongs to, and which pin, if it is a pin's tab.
// Tabs are not in folders: folders hold pins, in the pinned area (LOAF-82).
//
// In-memory tag attached to the WebContents. SpacesService is the only writer;
// it also persists the tag through SessionService tab extra data so it
// survives a restart (restored in browser_tabrestore.cc via
// SpacesService::RestoreFromExtraData). No Chromium header is modified for
// this: WebContentsUserData is the sanctioned per-tab attachment point.

#ifndef CHROME_BROWSER_UI_LOAFER_SPACES_SPACE_TAB_DATA_H_
#define CHROME_BROWSER_UI_LOAFER_SPACES_SPACE_TAB_DATA_H_

#include <cstdint>
#include <string>

#include "content/public/browser/web_contents_user_data.h"

namespace loafer {

class SpaceTabData : public content::WebContentsUserData<SpaceTabData> {
 public:
  ~SpaceTabData() override;

  int32_t space_id() const { return space_id_; }
  void set_space_id(int32_t space_id) { space_id_ = space_id; }
  // The pin this tab belongs to (0 = none). It follows the tab wherever it
  // navigates; SpacesService::GetTabPin checks it still names a pin.
  int32_t pin_id() const { return pin_id_; }
  void set_pin_id(int32_t pin_id) { pin_id_ = pin_id; }
  // A name the user gave the tab in the sidebar, shown instead of the page's
  // title; empty = none (LOAF-101). It stays wherever the tab navigates.
  const std::string& name() const { return name_; }
  void set_name(const std::string& name) { name_ = name; }
  // Where the tab stands in the shared order of the windows that list it
  // (LOAF-129): Today lists its space's tabs by this, whichever window each
  // lives in. Unset until the service places the tab.
  // The device a mirrored tab came from while it hasn't been opened here,
  // and whether it was closed there while it was on screen here: it closes
  // once it's left (LOAF-437). In memory only.
  const std::string& mirrored_from() const { return mirrored_from_; }
  void set_mirrored_from(const std::string& device) { mirrored_from_ = device; }
  const std::string& closed_on() const { return closed_on_; }
  void set_closed_on(const std::string& device) { closed_on_ = device; }
  bool has_order() const { return has_order_; }
  double order() const { return order_; }
  void set_order(double order) {
    order_ = order;
    has_order_ = true;
  }

 private:
  friend class content::WebContentsUserData<SpaceTabData>;
  explicit SpaceTabData(content::WebContents* contents);

  int32_t space_id_ = 0;
  int32_t pin_id_ = 0;
  std::string name_;
  std::string mirrored_from_;
  std::string closed_on_;
  double order_ = 0;
  bool has_order_ = false;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

}  // namespace loafer

#endif  // CHROME_BROWSER_UI_LOAFER_SPACES_SPACE_TAB_DATA_H_
