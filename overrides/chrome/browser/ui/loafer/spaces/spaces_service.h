// Loafer spaces (Arc-style).
//
// A space is a view-layer filter over the one TabStripModel: every tab
// carries a space id in SpaceTabData; the sidebar renders only the active
// space's tabs. Space metadata, the pinned URL slots and the folders they sit
// in live in profile prefs. Tab tags survive restarts through SessionService
// tab extra data.
//
// Folders are our own tree in the pinned area (they nest; Chromium tab
// groups do not), so nothing here touches TabGroupModel. They hold pins, not
// tabs (LOAF-82): pins and folders share one order within each folder, and
// within the pinned area itself (folder 0).

#ifndef CHROME_BROWSER_UI_LOAFER_SPACES_SPACES_SERVICE_H_
#define CHROME_BROWSER_UI_LOAFER_SPACES_SPACES_SERVICE_H_

#include <cstdint>
#include <map>
#include <memory>
#include <initializer_list>
#include <optional>
#include <set>
#include <string>
#include <utility>
#include <vector>

#include "base/callback_list.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/observer_list.h"
#include "base/observer_list_types.h"
#include "base/scoped_observation.h"
#include "base/timer/timer.h"
#include "chrome/browser/ui/loafer/shell/space_pattern.h"
#include "chrome/browser/ui/browser_tab_strip_tracker_delegate.h"
#include "chrome/browser/ui/browser_window/public/browser_collection_observer.h"
#include "chrome/browser/ui/color/loafer_themes.h"
#include "chrome/browser/ui/tabs/split_tab_metrics.h"
#include "chrome/browser/ui/tabs/tab_strip_model_observer.h"
#include "chrome/browser/ui/tabs/tab_strip_user_gesture_details.h"
#include "components/keyed_service/core/keyed_service.h"
#include "components/prefs/pref_change_registrar.h"
#include "components/split_tabs/split_tab_visual_data.h"
#include "third_party/skia/include/core/SkColor.h"
#include "content/public/browser/render_widget_host_view.h"
#include "url/gurl.h"

class BrowserTabStripTracker;
class GlobalBrowserCollection;
class LoaferFrozenPage;
class BrowserWindowInterface;
class Profile;

namespace content {
class WebContents;
}
namespace tabs {
class TabInterface;
class TabModel;
}
namespace user_prefs {
class PrefRegistrySyncable;
}

namespace loafer {

struct SpaceFolder {
  int32_t id = 0;
  std::string name;
  int32_t parent_id = 0;  // 0 = the pinned area itself
  std::string color;      // "#rrggbb" or empty = inherit space accent
  bool collapsed = false;
  // Among everything in |parent_id|, pins and folders alike: 0, 1, 2, ...
  int32_t position = 0;
};

struct SpacePin {
  // Stable across reorders and unpins of other pins, unlike its index; a
  // pin's tab is bound to this (LOAF-60). Drawn from the same counter as
  // space and folder ids.
  int32_t id = 0;
  GURL url;
  std::string title;
  // The folder the pin is in, 0 = the pinned area itself (LOAF-82), and its
  // place there among pins and folders alike: 0, 1, 2, ...
  int32_t folder_id = 0;
  int32_t position = 0;
  // A name the user gave the pin, shown before any page title; empty = none
  // (LOAF-101). |title| is the pinned page's own, and follows it (LOAF-100).
  std::string name;
};

// Favorites (Arc's top grid): URL slots shared by every space -- or, with
// separate favourites on (LOAF-380), by every space of one profile.
struct Favorite {
  GURL url;
  std::string title;
};

struct Space {
  Space();
  Space(const Space&);
  Space& operator=(const Space&);
  ~Space();

  int32_t id = 0;
  std::string name;
  // Opaque here: "icon:<name>" is one of the sidebar's line icons, other
  // text an emoji, empty none (LOAF-74). Stored and restored as-is.
  std::string emoji;
  std::string color;  // "#rrggbb"
  // A gradient space's second colour, "#rrggbb"; empty for a solid colour
  // (LOAF-73). The window runs from |color| to it at 165 degrees.
  std::string color2;
  // The sidebar's text on this space (LOAF-73): "light", "dark", or "auto",
  // which picks whichever reads on the colour.
  std::string text = "auto";
  // Its theme (LOAF-589): one of loafer_themes.h's by id, or empty, the same
  // as everywhere (shell::Theme()). |look|: which of a theme's looks it takes,
  // by id, or empty, the first. One this Loafer doesn't have, a newer one's,
  // is kept and passed on, and shown as Loafer's look (LOAF-594). What it
  // shows is ShownLook(); the colours, icon and text above are Loafer's look,
  // kept meanwhile.
  std::string theme;
  std::string look;
  // Its profile (LOAF-301): whose cookies, site data and logins its tabs'
  // pages have -- a SpaceProfile's id, or 0 for the default, every space's
  // to start. Several spaces can share one.
  int32_t profile_id = 0;
  std::vector<SpaceFolder> folders;
  std::vector<SpacePin> pins;
};

// A profile spaces can be given (LOAF-301): its own storage
// (space_storage.h), named. The default one, id 0, isn't listed.
struct SpaceProfile {
  int32_t id = 0;
  std::string name;
  // "#rrggbb": its chip and its mark in the space editor and Settings.
  std::string color;
};

// What a space is drawn in: its own colours, or its theme's (LOAF-589).
// |text| is the space's "auto", "light" or "dark", or a theme's look by its id
// ("oxford", "oxford-gold") -- it goes with the colours everywhere they go, to
// every page too (spaceShades() in loafer_space_colors.ts), so it's what says
// which theme they are.
struct SpaceLook {
  std::string color;
  std::string color2;
  std::string text;
};

class SpacesService : public KeyedService,
                      public TabStripModelObserver,
                      public BrowserTabStripTrackerDelegate,
                      public BrowserCollectionObserver {
 public:
  class Observer : public base::CheckedObserver {
   public:
    // Space list or any space's metadata / folders / pins changed.
    virtual void OnSpacesChanged() {}
    // The active space of a window (by SessionID value) changed.
    virtual void OnActiveSpaceChanged(int32_t window_id, int32_t space_id) {}
    // A tab moved to another space, or was bound to a pin.
    virtual void OnTabSpaceChanged(content::WebContents* contents) {}
    // A favorites list changed: the one FavoritesKey() gives |profile_id|,
    // or kAllFavorites for every one -- the switch flipped, a profile's
    // list dropped (LOAF-380).
    virtual void OnFavoritesChanged(int32_t profile_id) {}
    // Something about any window's tabs changed -- opened, closed, moved,
    // reordered, loading, retitled. Sidebars listing tabs of several windows
    // (LOAF-129) follow them all.
    virtual void OnListedTabsChanged() {}
    // A tab moved to a space on another profile reopened there (LOAF-301):
    // |fresh| is the new tab, in |space_id|; UndoReopen() puts the original
    // back while it's held.
    virtual void OnTabReopened(content::WebContents* fresh, int32_t space_id) {}
  };

  // Session extra-data keys (see browser_tabrestore.cc hook). Sessions from
  // before LOAF-82 also carry "loafer.folder", a tab's folder; it is ignored.
  static const char kSpaceExtraDataKey[];
  // A tab's tags for the session file: its space, pin, name and order. Also
  // written when Chromium rewrites the file whole (session_service_base.cc,
  // LOAF-301), which keeps only what it knows of a tab -- every tag not
  // written since was lost, and the tab came back without its space.
  static std::vector<std::pair<const char*, std::string>> SessionExtraData(
      content::WebContents* contents);
  // The pin a tab is bound to (LOAF-60), so it comes back bound (LOAF-59).
  static const char kPinExtraDataKey[];
  // The name the user gave the tab (LOAF-101).
  static const char kNameExtraDataKey[];
  // The tab's place in the shared order (LOAF-129).
  static const char kOrderExtraDataKey[];
  // Unloading what nobody looks at (LOAF-233), both off by default: the
  // tabs of a space no window has shown for this many minutes (0 = never),
  // and, after a restart, tabs loading only when opened -- the latter read
  // by name in Chromium's BackgroundTabLoadingPolicy (gen-memory.py).
  static const char kSpaceUnloadMinutesPref[];
  static const char kLoadTabsWhenOpenedPref[];
  // Whether moving a playing tab -- or one in a call, or sharing the screen
  // -- to a space on another profile asks first (LOAF-301). Default true.
  static const char kAskBeforeMovingLivePref[];
  // Whether the sidebar shows a space's profile beside its name (LOAF-597).
  // Default true.
  static const char kShowProfilePref[];

  static void RegisterProfilePrefs(user_prefs::PrefRegistrySyncable* registry);
  // Called by tab restore before the tab is inserted anywhere.
  static void RestoreFromExtraData(
      content::WebContents* contents,
      const std::map<std::string, std::string>& extra_data);

  explicit SpacesService(Profile* profile);
  SpacesService(const SpacesService&) = delete;
  SpacesService& operator=(const SpacesService&) = delete;
  ~SpacesService() override;

  // KeyedService:
  void Shutdown() override;

  // --- spaces ---------------------------------------------------------------
  // The saved spaces, without any window's own (see SpacesFor()).
  const std::vector<Space>& spaces() const { return spaces_; }
  const Space* GetSpace(int32_t id) const;
  int32_t default_space_id() const;
  int32_t CreateSpace(const std::string& name,
                      const std::string& emoji,
                      const std::string& color,
                      const std::string& color2,
                      const std::string& text);
  bool RenameSpace(int32_t id, const std::string& name);
  bool SetSpaceEmoji(int32_t id, const std::string& emoji);
  // |color2| empty makes the space solid.
  bool SetSpaceColor(int32_t id,
                     const std::string& color,
                     const std::string& color2);
  // "auto", "light" or "dark"; anything else is refused.
  bool SetSpaceText(int32_t id, const std::string& text);
  // Its theme (LOAF-589) and the look it takes in it, by id; each empty for
  // the same as everywhere and the first. Refused only if it couldn't be one
  // (IsThemeId()): one this Loafer doesn't have, from another device, is kept.
  bool SetSpaceTheme(int32_t id,
                     const std::string& theme,
                     const std::string& look);
  // The spaces, a window's own one too, that have |theme| as theirs, and
  // taking it off them all: they are the same as everywhere again (LOAF-592).
  std::vector<int32_t> SpacesWearing(const std::string& theme) const;
  void TakeOffTheme(const std::string& theme);
  // The theme |space| wears: its own, else the one for everywhere. Loafer's
  // for one this Loafer doesn't have.
  static std::string ShownTheme(const Space& space);
  static SpaceLook ShownLook(const Space& space);
  // Paint |window_id| as if its space were |color| (to |color2|, if that is
  // set) -- the frame around the page and an empty window's tint -- without
  // changing any space: the space sheet's live preview (LOAF-73). An empty
  // |color| ends the preview and puts the space's own colour back. |look|: the
  // theme's look they are, by id, or empty, as a swipe's blend is. |blend|: the
  // two looks that one is of, for their patterns.
  struct PatternBlend {
    std::string from, to;  // looks by id, or empty
    double at = 0;         // of the way to |to|
  };
  void PreviewWindowColor(int32_t window_id,
                          const std::string& color,
                          const std::string& color2,
                          const std::string& look,
                          const std::optional<PatternBlend>& blend);
  // Tabs of a deleted space move to the default space. The last space
  // cannot be deleted.
  bool DeleteSpace(int32_t id);
  bool ReorderSpace(int32_t id, int index);

  // Whether |contents|, off screen where it went, is about to go back to the
  // window showing its picture (LOAF-386): it isn't popped out into
  // picture-in-picture on the way (LOAF-388).
  static bool IsGoingHome(content::WebContents* contents);
  // Whether |window_id| shows the picture a borrowed tab left (LOAF-129):
  // its empty window is under it, but it isn't empty to look at, and doesn't
  // hold a hidden sidebar's peek out (LOAF-391).
  bool ShowsPicture(int32_t window_id) const {
    return frozen_tabs_.contains(window_id);
  }

  // --- profiles (LOAF-301) --------------------------------------------------
  // The profiles besides the default, in the order made.
  const std::vector<SpaceProfile>& space_profiles() const {
    return space_profiles_;
  }
  // The default, id 0: every space's to start, the default storage. It can
  // be renamed and given a colour, never deleted.
  const SpaceProfile& default_space_profile() const {
    return default_profile_;
  }
  const SpaceProfile* GetSpaceProfile(int32_t id) const;
  // Returns the new profile's id; 0 for an empty name.
  int32_t CreateSpaceProfile(const std::string& name);
  bool RenameSpaceProfile(int32_t id, const std::string& name);
  bool SetSpaceProfileColor(int32_t id, const std::string& color);
  // Its cookies, site data and logins, from its storage on disk; 0 is the
  // default's. Its tabs open now stay as they are until reloaded.
  void ClearSpaceProfileData(int32_t id);
  // Its spaces go back to the default, and its storage -- cookies, site
  // data, logins -- is deleted from disk.
  bool DeleteSpaceProfile(int32_t id);
  // |profile_id| 0 is the default. The space's open tabs keep the storage
  // they have; the sidebar asks whether to reopen them.
  bool SetSpaceProfile(int32_t space_id, int32_t profile_id);
  // The profile a space's tabs' pages belong in: 0 for the default, a
  // window's own space, or one that's gone.
  int32_t ProfileForSpace(int32_t space_id) const;
  // ...for |contents|: its space's, or else its window's space's.
  int32_t ProfileForTab(content::WebContents* contents) const;
  // ...for a new tab in |window|, from |source| (may be null): the space it
  // opens in -- |source|'s, or the one |window| shows.
  int32_t ProfileForNewTab(BrowserWindowInterface* window,
                           content::WebContents* source) const;

  // --- a window's own space (LOAF-124) ---------------------------------------
  // A window made by dragging a tab out of the sidebar has one space of its
  // own, "New window" in dark blue -- or the look last chosen in one's
  // editor (LOAF-127) -- instead of the saved ones: no other
  // window lists it, it is never saved, and it goes when its window closes.
  // Its window is left out of the session, so a restart brings back only the
  // windows with the saved spaces (2026-09-25).
  static constexpr char kWindowSpaceName[] = "New window";
  // Its colour until one is chosen in such a window's space editor, which
  // then becomes the look of every one made after (LOAF-127).
  static constexpr char kWindowSpaceColor[] = "#1e2b4a";
  // A private window's (LOAF-140): the same kind of space, black and masked,
  // for every window of this profile's off-the-record profile -- a new one,
  // or one a private tab was dragged out into. Nothing of it is saved.
  static constexpr char kPrivateSpaceName[] = "Private";
  static constexpr char kPrivateSpaceColor[] = "#000000";
  static constexpr char kPrivateSpaceIcon[] = "icon:venetian-mask";
  // A window of this profile's off-the-record profile.
  bool IsPrivateWindow(BrowserWindowInterface* window) const;
  // Gives |window| its own space and puts it there; the tabs moved in after
  // join it. Returns the space's id.
  int32_t CreateWindowSpace(BrowserWindowInterface* window);
  bool HasWindowSpace(int32_t window_id) const;
  // The spaces |window_id| lists and can switch to: its own, or the saved
  // ones.
  std::vector<const Space*> SpacesFor(int32_t window_id) const;

  // --- the shared list (LOAF-129) --------------------------------------------
  // Normal windows share one list of tabs, as Arc's do (LOAF-111): each
  // one's sidebar lists the tabs of all of them, a tab lives in one window at
  // a time, and a window's Today runs in one order, shared by all. A window
  // with a space of its own (LOAF-124) lists only its own tabs.
  bool IsSharedWindow(BrowserWindowInterface* window) const;
  // The windows whose tabs |window|'s sidebar lists: |window| first, then
  // the other normal windows if it shares.
  std::vector<BrowserWindowInterface*> ListedWindows(
      BrowserWindowInterface* window) const;
  // Their tabs, the empty-window placeholders left out, in the shared order.
  std::vector<tabs::TabInterface*> ListedTabs(
      BrowserWindowInterface* window) const;
  // Puts |contents| at |index| among its space's Today tabs as the windows
  // listing it show them (counted without it; out of range: the end), and
  // next to its neighbours in its own window's strip, so what Chromium does
  // by strip order -- the tab shown after a close -- follows the sidebar.
  void MoveInOrder(content::WebContents* contents, int index);
  // The window |contents| is in, or null.
  static BrowserWindowInterface* WindowOf(content::WebContents* contents);
  // Moves |contents| into |to| if it lives in another window, and returns
  // its index there (kNoTab if it can't). With |leave_picture|, a tab that
  // was on screen where it lived leaves a still, dimmed picture of its page
  // there, as Arc does, over that window's empty window; a click on it
  // brings the tab back (LOAF-129). Not activated in |to|.
  int PullTab(content::WebContents* contents,
              BrowserWindowInterface* to,
              bool leave_picture);
  // Split view (LOAF-112): shows |join| beside |stay|, the page on screen in
  // |window|, as one split -- |join| first (left, or on top) with
  // |join_first|. |join| comes into |window| if it lives in another one, and
  // into |stay|'s space, as both halves are one space's (LOAF-110); it takes
  // the place just before or after |stay| in the shared order, so the
  // sidebar, the strip and a restart all keep the two together. False, with
  // nothing changed, when the two can't be split: the same tab twice, a
  // placeholder, one already in a split, or a pin's tab of another space.
  // |join| is the active half after.
  bool SplitTabs(BrowserWindowInterface* window,
                 content::WebContents* stay,
                 content::WebContents* join,
                 bool join_first,
                 split_tabs::SplitTabLayout layout,
                 split_tabs::SplitTabCreatedSource source,
                 double ratio = 0.5);
  // Whether |contents| could join the page on screen in |window| as a split
  // (the checks of SplitTabs(), before anything moves).
  bool CanSplitWith(BrowserWindowInterface* window,
                    content::WebContents* join) const;
  // |window| is closing (UnloadController): a normal window hands its tabs
  // to the other normal window used last, in their places in the shared
  // order; that window stays on what it shows (LOAF-129). Live, as they are,
  // and before any page is asked whether it may leave (LOAF-379): called
  // first as the close starts, then again once nothing can keep the window,
  // which finds nothing left to move. Nothing moves while Loafer quits, or
  // with no other normal window.
  void OnWindowClosing(BrowserWindowInterface* window);

  // --- active space per window ---------------------------------------------
  int32_t GetActiveSpace(int32_t window_id) const;
  void SetActiveSpace(BrowserWindowInterface* window, int32_t space_id);
  // Paints a hairline of the space's colour around the whole window, so the
  // space you are in is legible without reading the sidebar, and themes
  // Chromium's own surfaces in it -- menus, bubbles and dialogs -- in the
  // space's colours: always, since "Colour the window too" went (LOAF-195).
  // |cross_fade|: a space switch, the window's colour fading to the new one
  // (LOAF-341) rather than snapping; never under --loafer-no-animations.
  void ApplySpaceOutline(int32_t window_id, bool cross_fade = false);
  // The colour standing for the window's space: its colour, or a gradient's
  // midpoint, a preview's while one runs. None without a space.
  std::optional<SkColor> WindowColor(int32_t window_id) const;
  // The theme's look |window_id| is painted in (LOAF-594), or null: the
  // space's own colours, or a blend of two.
  const ThemeLook* WindowThemeLook(int32_t window_id) const;
  // Its colour and, for a gradient, the second end: what the window paints,
  // for the hidden sidebar's peek card (LOAF-172). None without a space.
  std::optional<std::pair<SkColor, std::optional<SkColor>>> WindowColors(
      int32_t window_id) const;
  // The pattern over those (LOAF-594).
  shell::SpacePattern WindowPattern(int32_t window_id) const;
  // Whether |window_id|'s sidebar draws its text dark (LOAF-376): the hidden
  // sidebar's edge mark takes the shade the sidebar's pill has, strong on a
  // light space and faint on a dark one. False without a space.
  bool WindowDarkText(int32_t window_id) const;
  // What the theme |window_id| wears draws round the page, for what lies over
  // it (LOAF-597): the hidden sidebar out, Windows' strip of buttons.
  struct Edge {
    // The line, in the page's margin; none in Loafer's own look.
    std::optional<SkColor> line;
    float width = 0;
    // A hard shadow's colour, and how far down and right it falls; 0 for the
    // soft one.
    SkColor shadow = SK_ColorBLACK;
    int drop = 0;
    friend bool operator==(const Edge&, const Edge&) = default;
  };
  Edge WindowEdge(int32_t window_id) const;
  void ApplySpaceOutlineEverywhere();
  // A website's popup window (LOAF-268) wears the colours of the space it
  // was opened from: |opener|'s tab space, or its window's own space (a
  // private window's black). Called as Chromium opens the popup, noopener
  // ones included; repaints it. The popup keeps that space for its life,
  // following that space's edits, not the opener window's switches.
  void NotePopupOpened(content::WebContents* opener,
                       BrowserWindowInterface* popup);
  // "Open as a tab" on a popup's bar (LOAF-268): its page moves into the
  // window that opened it -- else this profile's window used last, else a
  // new one -- into the popup's space, shown there; the emptied popup then
  // closes by itself (LOAF-256).
  // |space| non-zero: into that space instead (LOAF-504's space chip).
  void OpenPopupAsTab(BrowserWindowInterface* popup, int32_t space = 0);
  // A link window (LOAF-504): a popup-type window a link from another app
  // opened, in the space of the window used last. Its bar has back and
  // forward and the space chip; it isn't saved for the next launch.
  void NoteLinkWindow(BrowserWindowInterface* window);
  bool IsLinkWindow(int32_t window_id) const;
  // The space a link window's page goes to: the one it wears.
  int32_t LinkWindowSpace(int32_t window_id) const { return LookSpace(window_id); }
  // An empty window's placeholder page shows a lighter shade of its
  // window's space colour instead of the theme's blank page (LOAF-66).
  // ApplySpaceOutline re-tints on space switch and colour change; this
  // is for a placeholder that was just created.
  void TintPlaceholder(content::WebContents* contents);
  // delta +1 / -1 wraps around.
  void CycleSpace(BrowserWindowInterface* window, int delta);

  // The tabs the window's sidebar lists in its active space -- every normal
  // window's, as they share one list (LOAF-129) -- in its order (LOAF-70):
  // the pinned area's open pins, folder by folder as the tree runs --
  // collapsed folders included -- then the Today tabs in strip order. No
  // placeholder, nothing of another space.
  std::vector<tabs::TabInterface*> TabsInSidebarOrder(
      BrowserWindowInterface* window) const;
  // The tab-switching commands (Ctrl+Tab, Ctrl+PgUp/PgDn, Ctrl+1..9) within
  // the active space, in that order: next and previous wrap, 1..8 the Nth
  // tab (nothing past the end), 9 the last. Returns false for any other
  // command, and for Ctrl+Tab in Chromium's most-recently-used mode (|mru|),
  // which is left as it is; true when handled, even if nothing moved.
  bool HandleTabSelectionCommand(BrowserWindowInterface* window,
                                 int command_id,
                                 bool mru,
                                 const TabStripUserGestureDetails& gesture);

  // --- tabs -----------------------------------------------------------------
  int32_t GetTabSpace(content::WebContents* contents) const;
  // A tab in a split leaves it and goes alone, the other half staying as a
  // tab; with |whole_split|, both halves go, still one split (LOAF-115).
  // Returns the tab's contents now: |contents|, or the fresh one a move to
  // another profile reopened it as -- |contents| is then out of its window,
  // held for Undo, and a caller still placing or showing the tab must go on
  // with the one returned (LOAF-515). Null when it couldn't be reopened.
  content::WebContents* MoveTabToSpace(content::WebContents* contents,
                                       int32_t space_id,
                                       bool whole_split = false);
  // To a space on another profile (LOAF-301), a tab can't take its pages
  // along: it reopens there, under that profile, and the original is held
  // out of sight for kReopenUndo, for UndoReopen() to put back as it was.
  // What a move would lose, for the sidebar to ask first: nothing, or
  // something live -- playing, a call, a screen share -- unless asking is off
  // (kAskBeforeMovingLivePref). A page's "Leave site?" handler isn't asked
  // after: many sites have one whatever was done in them, and Undo brings
  // the original back, typing and all.
  enum class MoveLoss { kNothing, kLive };
  MoveLoss WhatMoveLoses(content::WebContents* contents,
                         int32_t space_id,
                         bool whole_split) const;
  bool MoveReopens(content::WebContents* contents, int32_t space_id) const;
  static constexpr base::TimeDelta kReopenUndo = base::Seconds(5);
  bool UndoReopen();
  // The tab |tab_id| (its handle) was reopened as, while the original is
  // held for Undo; null otherwise. A page's calls about the tab sent along
  // with the move -- the sidebar's drop pins or places it right after --
  // reach the fresh one (LOAF-515).
  content::WebContents* ReopenedAs(int32_t tab_id) const;
  // |contents|' page again in the storage its space's profile wants, in its
  // place: a space given another profile, its tabs "Reopen them now" or as
  // each is next shown ("As I open them").
  void ReopenInItsStorage(content::WebContents* contents);
  // Whether |contents|' storage isn't the one its space's profile wants.
  bool InOtherStorage(content::WebContents* contents) const;

  // --- folders (nested, in the pinned area) ----------------------------------
  // A new folder goes to |index| among |parent_id|'s pins and folders (0 =
  // the pinned area), or at its end if |index| is out of range.
  int32_t CreateFolder(int32_t space_id,
                       const std::string& name,
                       int32_t parent_id,
                       int index = -1);
  bool RenameFolder(int32_t space_id, int32_t folder_id, const std::string& n);
  bool SetFolderCollapsed(int32_t space_id, int32_t folder_id, bool collapsed);
  bool SetFolderColor(int32_t space_id, int32_t folder_id, const std::string& c);
  // Moves the folder, with everything in it, to |index| among |parent_id|'s
  // pins and folders (counted without it). Refused into itself or one of its
  // own subfolders.
  bool MoveFolder(int32_t space_id,
                  int32_t folder_id,
                  int32_t parent_id,
                  int index);
  // Deletes the folder with everything in it, subfolders and pins
  // (2026-09-24, as Arc does). The pins' open tabs stay open, as Today tabs.
  bool DeleteFolder(int32_t space_id, int32_t folder_id);

  // --- pinned URL slots -----------------------------------------------------
  // A pin is a URL slot with at most one tab bound to it. The binding lives
  // on the tab and follows it wherever it navigates; closing the tab is how a
  // pin is reset. Returns the new pin's id, or 0 if |url| is invalid. Two
  // pins may share a URL (LOAF-105): each has its own tab, bound by id. The
  // pin goes to |index| among |folder_id|'s pins and folders, or at its end
  // if |index| is out of range.
  int32_t AddPin(int32_t space_id,
                 const GURL& url,
                 const std::string& title,
                 int32_t folder_id = 0,
                 int index = -1);
  // |index| is into pins(), not a position on screen.
  bool RemovePin(int32_t space_id, int index);
  // Puts back what the last RemovePin or DeleteFolder removed (LOAF-120):
  // the pin, or the folder with everything that was in it, with the same
  // ids, in the same place. A tab still open on one of those pins is its tab
  // again: the tab kept the pin's id, and GetTabPin counts it once the pin
  // exists. One level, in memory only; the next removal replaces it, and it
  // lapses after kUndoWindow. False if there is nothing to put back.
  bool RestoreRemoved();
  static constexpr base::TimeDelta kUndoWindow = base::Seconds(8);
  // Moves the pin to |index| among |folder_id|'s pins and folders (counted
  // without it).
  bool MovePin(int32_t space_id, int32_t pin_id, int32_t folder_id, int index);
  // A pin dragged into another space (LOAF-139): into |folder_id| there, at
  // |index|, with its tab, if it is open, still its tab. Not into or out of
  // a window's own space, which has no pins of the saved ones' (LOAF-124).
  bool MovePinToSpace(int32_t from_space,
                      int32_t pin_id,
                      int32_t to_space,
                      int32_t folder_id,
                      int index);
  // Points the pin at |url|, keeping its id, folder and place, so a tab
  // bound to it stays bound (LOAF-100). Its stored title is cleared, to be
  // filled from the page. Refused (false) for an invalid URL; another pin
  // may have the same one (LOAF-105).
  bool SetPinUrl(int32_t space_id, int32_t pin_id, const GURL& url);
  // The pinned page's own title, as last seen; a no-op if unchanged.
  void SetPinTitle(int32_t space_id, int32_t pin_id, const std::string& title);
  // The user's name for the pin; empty clears it (LOAF-101).
  bool RenamePin(int32_t space_id, int32_t pin_id, const std::string& name);
  // Pin id -> the pin in |space_id|, or null.
  const SpacePin* FindPin(int32_t space_id, int32_t pin_id) const;
  void BindTabToPin(content::WebContents* contents, int32_t pin_id);
  // The pin |contents| is bound to, or 0. A binding counts only while its pin
  // still exists in the tab's current space, so unpinning or moving the tab
  // to another space quietly ends it.
  int32_t GetTabPin(content::WebContents* contents) const;
  // The user's name for a tab, shown instead of its title in the sidebar;
  // empty clears it (LOAF-101). Kept in the session with the space and pin.
  void SetTabName(content::WebContents* contents, const std::string& name);
  std::string GetTabName(content::WebContents* contents) const;
  // Whether |a| and |b| are the same page: origin and path, as the sidebar's
  // samePage() reads them -- a query or fragment doesn't make another page.
  static bool SamePage(const GURL& a, const GURL& b);

  // --- keys (LOAF-186) --------------------------------------------------------
  // Loafer's own keyboard commands that act on spaces, pins and splits
  // (chrome_command_ids.h, IDC_LOAFER_SELECT_SPACE_1 .. IDC_LOAFER_FOCUS_SPLIT_2),
  // for |window|: Alt+1..9 a space by its place, Ctrl+D pin or unpin the tab
  // on screen, Ctrl+Shift+K clear the space, Alt+Shift+W separate the split
  // on screen, Ctrl+Shift+1 / 2 focus its first or second half.
  void RunKeyCommand(BrowserWindowInterface* window, int command_id);
  // The |index|th (0-based) space |window| lists; nothing past the last.
  void SelectSpace(BrowserWindowInterface* window, int index);
  // A pin of its own for |contents|, at |position| in |folder_id| of
  // |space_id| (-1: the end), the tab bound to it and its name given to it
  // (LOAF-101, LOAF-105). The pin's id, 0 if none was made.
  int32_t PinTab(int32_t space_id,
                 content::WebContents* contents,
                 int32_t folder_id,
                 int32_t position);
  // Closes |space_id|'s tabs in every window |window| lists (LOAF-129),
  // except those on screen -- both halves of a split on screen -- and
  // model-pinned ones: the sidebar's Clear, and Ctrl+Shift+K.
  void ClearSpaceTabs(BrowserWindowInterface* window, int32_t space_id);

  // --- back to the tab it came from (LOAF-184) --------------------------------
  // Chromium's BackToOpenerController closes a tab opened from a link in
  // another tab when back has no earlier page, and shows that tab. Loafer
  // ends that link where the maintainer decided (2026-09-29): the tab moved to
  // another space, or bound to a pin -- and it stays ended.
  static void ForgetOpener(content::WebContents* contents);
  // The title of the tab back would return to, "" when back has an earlier
  // page or no tab to return to: the sidebar's tooltip (LOAF-185).
  static std::u16string BackToOpenerTitle(content::WebContents* contents);

  // --- favorites -------------------------------------------------------------
  // One list, the default profile's, shared by every space; or, with
  // separate favourites on (LOAF-380), a list per profile, each space
  // showing its profile's. Every call takes a profile id -- a space's
  // ProfileForSpace() -- and with the switch off, or for a profile that's
  // gone, it means the default's list.
  static constexpr int32_t kAllFavorites = -1;
  int32_t FavoritesKey(int32_t profile_id) const;
  const std::vector<Favorite>& favorites(int32_t profile_id) const;
  bool AddFavorite(int32_t profile_id, const GURL& url, const std::string& title);
  bool RemoveFavorite(int32_t profile_id, int index);
  bool MoveFavorite(int32_t profile_id, int from, int to);
  void ClearFavorites(int32_t profile_id);
  bool separate_favorites() const { return separate_favorites_; }
  // On: every profile gets a copy of the default's list, or, without
  // |copy|, starts empty. Off: one list again, the default's first, then
  // each profile's in the order made, without doubles by URL.
  void SetSeparateFavorites(bool on, bool copy);

  // --- auto-archive ------------------------------------------------------------
  // Unpinned, inactive, silent tabs untouched for this many hours are closed
  // (Arc's "archive"); 0 disables. They stay in history and Recently closed.
  int archive_hours() const;
  void SetArchiveHours(int hours);
  // Runs one sweep now (also on a timer).
  void ArchiveStaleTabs();

  // --- unloading idle spaces (LOAF-233) ----------------------------------------
  // The tabs of a space no window has shown for this many minutes are
  // unloaded the way Memory Saver unloads a tab, with its protections
  // (playing, picture-in-picture, typed input, ...); 0, the default, is off.
  int space_unload_minutes() const;
  void SetSpaceUnloadMinutes(int minutes);
  // Runs one sweep now (also on a timer).
  void UnloadIdleSpaces();

  // --- unloading on demand (LOAF-401) ------------------------------------------
  // Whether |contents| would unload if asked now: a live page, not on screen
  // in any window, and none of Memory Saver's protections -- playing,
  // picture-in-picture, typed input, capturing, DevTools, a site kept
  // loaded, ... (Chromium's own test). Sound that stopped a moment ago
  // doesn't keep it: only playing does.
  static bool CanUnload(content::WebContents* contents);
  // Unloads those of |tabs| that CanUnload, as Memory Saver does
  // (Chromium's discarding); they reload when opened. Returns how many.
  static int UnloadTabs(const std::vector<content::WebContents*>& tabs);
  // What |window|'s sidebar lists, for "Unload other tabs" (every tab but
  // |except|) and "Unload this space".
  std::vector<content::WebContents*> TabsExcept(BrowserWindowInterface* window,
                                                content::WebContents* except);
  std::vector<content::WebContents*> SpaceTabs(BrowserWindowInterface* window,
                                               int32_t space_id);

  // --- the same tabs on every device (LOAF-437) ----------------------------------
  // Opens |url| as an unloaded tab of |space_id|, at the end of the window
  // last used that shows the space; it loads when it's opened. |device| is
  // the device it came from, for the sidebar's tag. Null when no window
  // shows the space.
  content::WebContents* OpenAsleep(int32_t space_id,
                                   const GURL& url,
                                   const std::u16string& title,
                                   const std::string& device);
  // A tab's SpaceTabData mirror state changed: the sidebars draw it again.
  void NotifyTabStateChanged() { NotifyListedTabs(); }

  // --- sites always kept loaded (LOAF-248) --------------------------------------
  // Chromium's own list (performance_tuning.tab_discarding.exceptions_with_time:
  // rule -> when added), which Memory Saver and idle spaces both honour.
  // Whether anything unloads tabs now: Memory Saver, or idle spaces.
  static bool UnloadingOn(Profile* profile);
  // The rule a tab's site goes in as: its host, "" for a page that isn't
  // http(s).
  static std::string KeepLoadedRule(const GURL& url);
  static bool IsKeptLoaded(Profile* profile, const std::string& rule);
  // Adds |rule| as Chromium adds one (stamped now); validating a typed rule
  // is the caller's (Settings uses Chromium's own URL-filter check).
  static void AddKeptLoaded(Profile* profile, const std::string& rule);
  static void RemoveKeptLoaded(Profile* profile, const std::string& rule);

  void AddObserver(Observer* observer);
  void RemoveObserver(Observer* observer);

  // TabStripModelObserver:
  void OnTabStripModelChanged(TabStripModel* tab_strip_model,
                              const TabStripModelChange& change,
                              const TabStripSelectionChange& selection) override;
  // A pin's tab on the pinned page lends the pin its title (LOAF-100).
  void OnTabChangedAt(tabs::TabInterface* tab,
                      TabChangeType change_type) override;
  // A split made, swapped, restacked or ended: the sidebars' pills follow
  // (LOAF-113).
  void OnSplitTabChanged(const SplitTabChange& change) override;

  // BrowserTabStripTrackerDelegate:
  bool ShouldTrackBrowser(BrowserWindowInterface* browser) override;

  // BrowserCollectionObserver: a new normal window opens on the space of the
  // window it was opened from (LOAF-129); a closed window's own space goes
  // with it. An activated window is the one used last (LOAF-173).
  void OnBrowserCreated(BrowserWindowInterface* browser) override;
  void OnBrowserClosed(BrowserWindowInterface* browser) override;
  void OnBrowserActivated(BrowserWindowInterface* browser) override;

 private:
  // The normal window used last, for a new window's space (LOAF-173): the one
  // activated, or whose space was switched, last. 0 when none is open.
  int32_t last_used_window_ = 0;
  void NoteUsed(BrowserWindowInterface* window);

  // A window's colours: one, or the two ends of a gradient.
  struct Look {
    SkColor from = SK_ColorBLACK;
    std::optional<SkColor> to;
    // The theme's look it is (LOAF-589), or null: a line around the page, and
    // an empty window the same colour as the rest.
    raw_ptr<const ThemeLook> theme = nullptr;
    // Over the colours. A blend has one without being any theme's look.
    shell::SpacePattern pattern;
    // Around the page, in a theme whose lines are more than none.
    std::optional<SkColor> line;
    float line_width = 1;
    // How far a theme's hard shadows fall, and their colour; 0 for soft ones.
    int hard_shadow = 0;
    SkColor shadow = SK_ColorBLACK;
    // One colour standing for the look: the midpoint of a gradient. For
    // what cannot be a gradient -- the window theme, the widget background.
    SkColor Average() const;
  };
  // The lighter shade of |window_id|'s look an empty window shows, or
  // nullopt if the space has no usable colour.
  std::optional<Look> PlaceholderTintFor(int32_t window_id) const;
  // What |window_id| is painted with: a preview if one is running, else its
  // active space's colours.
  std::optional<Look> WindowLook(int32_t window_id) const;
  // |shown|: a space's text choice, or its theme's look (ShownLook()).
  static Look MakeLook(SkColor from,
                       std::optional<SkColor> to,
                       const std::string& shown);
  // |space|'s colours, if its colour parses.
  static std::optional<Look> LookOf(const Space& space);
  // Whether the sidebar draws |space| (in |look|) with dark text: its text
  // setting, or for "auto" the sidebar's own rule (LOAF-166).
  static bool SidebarDarkText(const Space& space, const Look& look);
  Space* FindSpace(int32_t id);
  // The window whose own space |space_id| is, or 0 for a saved space.
  int32_t OwnerOf(int32_t space_id) const;
  // Whether |window_id| can show |space_id|: its own space if it has one,
  // else a saved space.
  bool SpaceFitsWindow(int32_t space_id, int32_t window_id) const;
  // The window showing |model|, or 0.
  int32_t WindowOfModel(const TabStripModel* model) const;
  // Gives a tab without a place in the shared order one: next to its
  // neighbour in its window's strip, as Chromium placed it.
  void PlaceInOrder(content::WebContents* contents);
  void SetOrder(content::WebContents* contents, double order);
  // Numbers the shared order of the windows |window| lists 1, 2, 3, ...
  // again, when two neighbours have come too close to put a tab between.
  void RenumberOrder(BrowserWindowInterface* window);
  void NotifyListedTabs();
  // The picture a pulled tab leaves (PullTab): shown over |window|'s empty
  // window, for |tab|; dropped as soon as anything else is on screen there.
  // |rects|: where each picture goes in the card -- one, empty, for the
  // whole card; a split's two halves' places (LOAF-115).
  void Freeze(BrowserWindowInterface* window,
              base::WeakPtr<content::WebContents> tab,
              std::vector<gfx::Rect> rects);
  void Unfreeze(int32_t window_id);
  void OnFrozenCapture(int32_t window_id,
                       base::WeakPtr<content::WebContents> tab,
                       size_t piece,
                       int dip_width,
                       const content::CopyFromSurfaceResult& result);
  // The picture clicked: the tab back into |window_id|, on screen.
  void BringBack(int32_t window_id);
  // The window showing a picture of |contents| (LOAF-386), if one other than
  // the one it's in does and could take it back: open, shared, not closing.
  BrowserWindowInterface* PictureHome(content::WebContents* contents) const;
  // |contents| -- a split whole -- off screen where it went, back into
  // |home| and shown there, live, where its picture was (LOAF-386). No
  // picture is left behind, and |home| isn't raised.
  void ReturnHome(base::WeakPtr<content::WebContents> contents,
                  int32_t home_id);
  // The tabs at |indices| of |from| into |to|, at its end, live and in one
  // go: a page goes on as it was, a split or group moves whole, none becomes
  // the shown tab and no window is raised (LOAF-379).
  static void MoveLive(TabStripModel* from,
                       const std::vector<int>& indices,
                       TabStripModel* to);
  // |contents|'s index in |model|, and its split partner's if it's in one.
  static std::vector<int> IndicesWithSplit(TabStripModel* model,
                                           content::WebContents* contents);
  // |window|'s empty-window placeholder on screen, made if it has none.
  void ShowEmptyWindow(BrowserWindowInterface* window);
  // A tab moved between a window the session saves and a window's own
  // space, which it doesn't: the session is told, so the tab is saved where
  // it now is, or no longer saved where it was.
  void SyncSessionForMove(content::WebContents* contents,
                          int32_t from_window,
                          int32_t to_window);
  SpaceFolder* FindFolder(Space* space, int32_t folder_id);
  // Whether |folder_id| is |ancestor_id| or inside it.
  static bool IsWithin(const Space& space,
                       int32_t folder_id,
                       int32_t ancestor_id);
  // Put the pin or folder |id| at |index| among |parent_id|'s children and
  // number that folder's children 0, 1, 2, ... again; the parent it leaves,
  // if another, is renumbered too. |index| out of range means the end.
  static void PlaceItem(Space& space,
                        bool is_folder,
                        int32_t id,
                        int32_t parent_id,
                        int index);
  // Number |parent_id|'s children 0, 1, 2, ... in their current order.
  static void Renumber(Space& space, int32_t parent_id);
  void Load();
  void Save();
  void NotifySpaces();
  // Attach the tag in memory and persist it to the session.
  void TagTab(content::WebContents* contents, int32_t space_id);
  void PersistTag(content::WebContents* contents);
  // Put |window_id| in |space_id| after the fact (session restore), with the
  // same repaint and notifications as SetActiveSpace.
  void AdoptSpace(int32_t window_id, int32_t space_id);
  // Put |space_id|'s most recently used tab on screen in |window|, or the
  // window's empty-window placeholder if the space has no tabs there
  // (LOAF-68). A switch used to change only the sidebar's filter, leaving
  // the previous space's page showing.
  void ShowSpace(BrowserWindowInterface* window, int32_t space_id);
  BrowserWindowInterface* FindWindow(int32_t window_id) const;
  // True if it joined a space that isn't on screen: its opener's.
  bool OnTabInserted(content::WebContents* contents);
  // The space of the page that opened |contents|, a tab in the same window;
  // 0 for a tab no page opened.
  int32_t OpenersSpace(content::WebContents* contents, int32_t window_id) const;
  // Whether another tab of |contents|' space is |pin_id|'s (LOAF-502).
  bool PinHasOtherTab(content::WebContents* contents, int32_t pin_id) const;
  // A session restore is complete: every restored window is on the tab it
  // was showing, and takes that tab's space (LOAF-84).
  void OnSessionRestored(Profile* profile, int num_tabs_restored);
  std::string NextColor() const;

  // What the last removal took, for RestoreRemoved(): the top item (a pin,
  // or a folder) and its place, and everything that went with it.
  struct Removal {
    Removal();
    Removal(Removal&&);
    Removal& operator=(Removal&&);
    ~Removal();
    int32_t space_id = 0;
    bool is_folder = false;
    int32_t top_id = 0;
    int32_t parent_id = 0;
    int32_t position = 0;
    std::vector<SpaceFolder> folders;
    std::vector<SpacePin> pins;
  };
  void KeepRemoval(Removal removal);

  raw_ptr<Profile> profile_;
  std::vector<Space> spaces_;
  // Windows' own spaces, by window id (LOAF-124). In memory only.
  std::map<int32_t, Space> window_spaces_;
  // The ones of those that are private windows' (LOAF-140): their look is
  // fixed, and never the breakout windows' default.
  std::set<int32_t> private_space_ids_;
  // A breakout window's space's look chosen in its editor: kept as the
  // default for the next ones (LOAF-127): keys "color", "color2", "text".
  // And "theme" and "look", with "oxford" ("gold" or "dark") beside it for a
  // Loafer from before looks had names.
  void SaveWindowLook(int32_t space_id,
                      std::initializer_list<std::pair<const char*, std::string>>
                          values);
  // The theme for everywhere changed, or one of the person's own.
  void OnThemeChanged();
  PrefChangeRegistrar theme_prefs_;
  base::CallbackListSubscription own_themes_;
  // Tabs on their way from one window to another: the window they left
  // (OnTabStripModelChanged, removed, then inserted).
  std::map<content::WebContents*, int32_t> moving_from_;
  // Windows showing the picture a pulled tab left (LOAF-129), by window id:
  // the tab, and the picture's window, kept for the next time.
  std::map<int32_t, base::WeakPtr<content::WebContents>> frozen_tabs_;
  std::map<int32_t, std::unique_ptr<LoaferFrozenPage>> frozen_pages_;
  // By profile id, 0 the default's: today's list, saved as "favorites" so
  // older builds still read it; the others under "favorites_by_profile".
  // With the switch off only 0 is used.
  std::map<int32_t, std::vector<Favorite>> favorites_;
  bool separate_favorites_ = false;
  void NotifyFavorites(int32_t profile_id);
  int32_t next_id_ = 1;  // shared by spaces and folders
  std::vector<SpaceProfile> space_profiles_;
  SpaceProfile default_profile_{0, "Default", ""};
  int32_t next_profile_id_ = 1;
  // The page a cross-profile move reopened (LOAF-301), held for its undo:
  // the page alone, its tab ended. A tab outside every window has features
  // that look for its window, and its page runs on -- a navigation's end
  // or a tab's ten-second metric found none and crashed (LOAF-578).
  struct HeldTab {
    HeldTab();
    HeldTab(HeldTab&&);
    HeldTab& operator=(HeldTab&&);
    ~HeldTab();
    std::unique_ptr<content::WebContents> contents;
    int32_t tab_id = 0;  // the ended tab's handle, for ReopenedAs()
    int32_t window_id = 0;
    bool was_muted = false;
    base::WeakPtr<content::WebContents> fresh;
  };
  HeldTab held_;
  base::OneShotTimer held_timer_;
  content::WebContents* ReopenInSpace(content::WebContents* contents,
                                     int32_t space_id);
  void DropHeldTab();
  std::optional<Removal> last_removal_;
  base::OneShotTimer removal_expiry_;
  base::RepeatingTimer archive_timer_;
  base::RepeatingTimer unload_timer_;
  // When each space was last on screen in some window (LOAF-233).
  std::map<int32_t, base::TimeTicks> space_last_shown_;
  std::map<int32_t, int32_t> active_space_by_window_;
  // Popup windows and the space whose colours each wears (LOAF-268).
  std::map<int32_t, int32_t> popup_space_by_window_;
  // ...and the window each was opened from, for "Open as a tab".
  std::map<int32_t, int32_t> popup_opener_window_;
  // Link windows, by window id (LOAF-504).
  std::set<int32_t> link_windows_;
  // The space a window is painted in: a popup's own, else its active one.
  int32_t LookSpace(int32_t window_id) const;
  // Windows showing a preview colour from the space sheet, by window id.
  std::map<int32_t, Look> preview_look_by_window_;
  // Restored windows whose space was taken from their first tagged tab; the
  // tab they end up showing has the final say (LOAF-59). During a session
  // restore that is the last tab activated, confirmed when the restore
  // completes (LOAF-84); otherwise the first.
  std::set<int32_t> adopt_from_active_tab_;
  base::CallbackListSubscription session_restored_subscription_;
  base::ObserverList<Observer> observers_;
  std::unique_ptr<BrowserTabStripTracker> tracker_;
  base::ScopedObservation<GlobalBrowserCollection, BrowserCollectionObserver>
      browsers_observation_{this};
  base::WeakPtrFactory<SpacesService> weak_factory_{this};
};

}  // namespace loafer

#endif  // CHROME_BROWSER_UI_LOAFER_SPACES_SPACES_SERVICE_H_
