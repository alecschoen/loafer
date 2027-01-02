// The reader view (LOAF-600): a page's article alone, in the space's colours
// and Loafer's font, over the page it is on.
//
// Every tab is watched. Once a page has loaded, a small script says whether
// there's an article in it (resources/loafer_reader/offer.js); the sidebar
// then offers it, a book in the search bar. Opened, reader.js draws it in the
// page itself, in Loafer's isolated world: nothing of the site ever comes
// into a page of Loafer's, no address changes, and the page is as it was when
// the reader closes. It goes with its page: a reload shows the page again.
#ifndef CHROME_BROWSER_UI_LOAFER_SHELL_READER_H_
#define CHROME_BROWSER_UI_LOAFER_SHELL_READER_H_

#include "base/callback_list.h"
#include "base/functional/callback_forward.h"

class BrowserWindowInterface;
class PrefRegistrySimple;

namespace content {
class WebContents;
}

namespace loafer::reader {

// "loafer.reader.text_size" (px), "loafer.reader.width" ("narrow", "normal",
// "wide") and "loafer.reader.colours" ("space", "paper"): the reader's "Aa".
// Local State, as the interface font is: how a person reads, everywhere.
extern const char kTextSizePref[];
extern const char kWidthPref[];
extern const char kColoursPref[];
void RegisterLocalStatePrefs(PrefRegistrySimple* registry);

// From TabFeatures, for each tab.
void Watch(content::WebContents* contents);

// What the search bar shows for a tab.
struct State {
  // There's an article here.
  bool offered = false;
  // It is being read.
  bool shown = false;
  bool operator==(const State&) const = default;
};
State StateOf(content::WebContents* contents);

// Runs when any tab's State changes.
base::CallbackListSubscription OnChanged(
    base::RepeatingCallback<void(content::WebContents*)> callback);

// The search bar's book, the command (IDC_LOAFER_READER_VIEW) and the
// command bar's "Reader view": the window's page as an article, or back.
// Says so where there's no article to be found.
void Toggle(BrowserWindowInterface* window);

}  // namespace loafer::reader

#endif  // CHROME_BROWSER_UI_LOAFER_SHELL_READER_H_
