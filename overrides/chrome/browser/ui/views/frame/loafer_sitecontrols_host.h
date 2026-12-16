// Loafer: shows the site-controls panel (LOAF-13) in a WebUI bubble over the
// page, just below the sidebar's search bar. Owned by the window's sidebar
// page handler; opened and closed by the sliders button in the search bar.
#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SITECONTROLS_HOST_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SITECONTROLS_HOST_H_

#include <memory>
#include <string>

#include "base/containers/flat_map.h"
#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/scoped_observation.h"
#include "base/time/time.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/views/widget/widget.h"
#include "ui/views/widget/widget_observer.h"

namespace content {
class WebContents;
}

class BrowserView;
class BrowserWindowInterface;
class LoaferSiteControlsPageHandler;
class WebUIBubbleManager;

class LoaferSiteControlsHost : public views::WidgetObserver {
 public:
  using Look = base::flat_map<std::string, std::string>;
  // Told whenever the panel appears or goes, so the button can show it.
  using ShownCallback = base::RepeatingCallback<void(bool shown)>;

  LoaferSiteControlsHost(BrowserView* browser_view, ShownCallback on_shown);
  LoaferSiteControlsHost(const LoaferSiteControlsHost&) = delete;
  LoaferSiteControlsHost& operator=(const LoaferSiteControlsHost&) = delete;
  ~LoaferSiteControlsHost() override;

  // The host for |browser|'s window, if its sidebar made one: the panel's page
  // handler finds its look and registers itself through this.
  static LoaferSiteControlsHost* ForBrowser(BrowserWindowInterface* browser);

  // Whether the panel has anything to show for |contents|: a real tab (not
  // the empty window's placeholder) on an http or https page. Chromium's
  // page info must never be built for its own pages -- chrome://, devtools,
  // view-source, extensions -- which Chrome gives a bubble of their own; it
  // DCHECKs (LOAF-13). One rule, for the button and for the browser side.
  static bool CanShowFor(content::WebContents* contents);

  // Opens the panel below |anchor| (the search bar, in screen coordinates)
  // drawn in |look|, or closes it if it is open.
  void Toggle(const gfx::Rect& anchor, Look look);
  void Close();
  bool IsShowing() const;

  const Look& look() const { return look_; }
  void SetPageHandler(LoaferSiteControlsPageHandler* handler);

  // views::WidgetObserver:
  void OnWidgetVisibilityChanged(views::Widget* widget, bool visible) override;
  void OnWidgetDestroying(views::Widget* widget) override;

 private:
  std::unique_ptr<WebUIBubbleManager> MakeManager();
  bool ShowBubbleNow(const gfx::Rect& anchor);
  void Shown(bool shown);
  // The panel grows from its button as it shows (LOAF-340), on every show:
  // the page is kept, but each show is a new bubble.
  void GrowIn(views::Widget* bubble);

  raw_ptr<BrowserView> browser_view_;
  ShownCallback on_shown_;
  std::unique_ptr<WebUIBubbleManager> bubble_manager_;
  Look look_;
  // The search bar it hangs from, in screen coordinates: its button is at
  // the bar's end, where the panel grows from.
  gfx::Rect anchor_;
  raw_ptr<LoaferSiteControlsPageHandler> page_handler_ = nullptr;
  // A click on the button while the panel is open first closes the panel
  // (it loses focus), then reaches the button; this keeps that click from
  // opening it again.
  base::TimeTicks last_closed_;
  bool shown_ = false;
  base::ScopedObservation<views::Widget, views::WidgetObserver>
      widget_observation_{this};
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SITECONTROLS_HOST_H_
