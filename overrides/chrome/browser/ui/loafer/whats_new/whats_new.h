// Loafer (LOAF-279): "What's new" -- the release notes, in plain words, and
// when to show them. After Loafer starts on a newer version than this user
// data dir last ran (or a newer Chromium), the first window's sidebar shows a
// card for a few minutes; clicked, the notes open in the command bar's popup
// as pages, as the quick start does. ⋯ > What's new and Settings > About
// open them again.
//
// The notes are written here with each feature, as the quick start's steps
// are: no issue numbers, no internals, a line or two a person would want to
// know. A feature isn't finished until it has its note (CONTRIBUTING.md,
// "What's new stays current"). Fixes
// too small to notice get none -- their issues are listed in no_note.txt.
//
// A note is written unreleased (release ""), naming the issues it covers;
// the Release that ships it stamps it with its version afterwards (LOAF-281:
// scripts/release-notes.py, run by the Release chain), so no one guesses a
// build number. An unreleased note counts as this
// build's: a Dev build shows it.
#ifndef CHROME_BROWSER_UI_LOAFER_WHATS_NEW_WHATS_NEW_H_
#define CHROME_BROWSER_UI_LOAFER_WHATS_NEW_WHATS_NEW_H_

#include <string>
#include <vector>

class PrefRegistrySimple;

namespace loafer::whats_new {

// Local State: the Loafer version ("0.4.68") and the Chromium version
// ("155.0.8059.79") this user data dir last ran, as far as What's new
// knows. Set whenever a run takes its update.
extern const char kLastVersionPref[];
extern const char kLastChromiumPref[];
// Local State: the version the last update came from ("0.8.21"), kept until
// the next one (LOAF-558), so ⋯ > What's new and Settings > About show
// everything since then, not only this version's notes.
extern const char kFromVersionPref[];
void RegisterLocalStatePrefs(PrefRegistrySimple* registry);

enum class Kind { kNew, kBetter, kFixed };

struct Note {
  // The Release that shipped it, "0.MINOR.BUILD", or "" until one does.
  const char* release;
  Kind kind;
  // The LOAF issues it covers, "271,276": never shown, for the Release
  // chain's check that every issue in a release is accounted for.
  const char* issues;
  const char* title;
  const char* text;
  // A Lucide icon for its page: a space's (space_icons.ts) or one of the
  // command bar's own (lucide_icons.ts).
  const char* icon;
  // The setting it brought (LOAF-670), its row's key in Loafer's Settings
  // ("cancelled-certs-row"): What's new shows its switch or its choices, on
  // a new feature's own page, or for the others on "Yours to choose" with
  // |setting_text| under its name. "" for none.
  const char* setting = "";
  const char* setting_text = "";
  // For what is more than a switch: a button on its page, "Make a theme",
  // and the place in Settings it opens.
  const char* button = "";
  const char* route = "";
};

// Whether a note names |key| as its setting: the only ones What's new may
// change.
bool NamesSetting(const std::string& key);

// The Release a note came in, "0.9.0", or |version| -- this build's -- while
// it's unreleased.
std::string ReleaseOf(const Note& note, const std::string& version);

struct Update {
  Update();
  Update(const Update&);
  Update& operator=(const Update&);
  ~Update();

  // This build's version, "0.4.68".
  std::string version;
  // The version the update came from, "0.8.21"; "" when unknown (a profile
  // from before What's new, or a first run).
  std::string from;
  // What changed in Chromium, "" when nothing did.
  std::string chromium_line;
  // Newest first.
  std::vector<Note> notes;

  bool empty() const { return notes.empty() && chromium_line.empty(); }
  // Whether the notes came in more than one Release: updates were skipped,
  // and the card says "New since 0.8.21" (LOAF-558).
  bool SpansReleases() const;
};

// What this run brings since the versions last run, taken once per run --
// the first normal window's sidebar asks -- and recorded as seen at once. It
// is empty on a user data dir's first run (|new_profile|: the quick start is
// its welcome), when nothing a person would notice changed, and while
// DevTools drives the browser without --loafer-whats-new, as the verifiers'
// fresh profiles by the dozen would each get it. Later calls in the run
// return it again, for the window the card opens.
const Update& TakeUpdate(bool new_profile);
// Whether TakeUpdate() has run and found something.
bool HasUpdate();
// Whether one of that update's notes names a setting (LOAF-670).
bool HasSettings();

// For ⋯ > What's new and Settings > About, any time: every note since the
// version the last update came from (LOAF-558) -- and at least the latest
// Release's, and any not yet released -- and the Chromium it's built on.
Update CurrentNotes();

// Every note up to this build, newest first: the Releases' list behind
// "Earlier Releases" (LOAF-558).
std::vector<Note> AllNotes();

// This build's version, "0.4.68": kLoaferVersion without its commit.
std::string ShortVersion();

}  // namespace loafer::whats_new

#endif  // CHROME_BROWSER_UI_LOAFER_WHATS_NEW_WHATS_NEW_H_
