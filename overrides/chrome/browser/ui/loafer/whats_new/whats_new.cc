#include "chrome/browser/ui/loafer/whats_new/whats_new.h"

#include <algorithm>

#include "base/command_line.h"
#include "base/no_destructor.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_split.h"
#include "base/strings/utf_string_conversions.h"
#include "base/version_info/version_info.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/ui/loafer/loafer_version.h"
#include "components/prefs/pref_registry_simple.h"
#include "components/prefs/pref_service.h"

namespace loafer::whats_new {

const char kLastVersionPref[] = "loafer.whats_new.version";
const char kLastChromiumPref[] = "loafer.whats_new.chromium";
const char kFromVersionPref[] = "loafer.whats_new.from";

namespace {

// The notes, newest first. Add a feature's note at the top in the commit
// that brings it, unreleased (.release = ""), with the issues it covers;
// the Release chain stamps it once shipped (scripts/release-notes.py).
// Keep exactly this shape: the scripts read it.
constexpr Note kNotes[] = {
    {.release = "", .kind = Kind::kNew, .issues = "600",
     .title = "Just the article",
     .text = "When a page has an article, a small book shows in the search "
             "bar. Press it, or F9, to read only the words and pictures, in "
             "your space's colours. Under Aa you pick the size, the width, "
             "or paper. Press the book again, or Esc, and you're back on the "
             "page.",
     .icon = "book-open"},
    {.release = "", .kind = Kind::kBetter, .issues = "629",
     .title = "Make Loafer harder to recognise",
     .text = "Sites can tell browsers apart by how they draw a picture. "
             "Loafer can now change a few dots in what they read back, "
             "differently on every site and after every restart. It makes "
             "following you harder, not impossible. If drawings or photos "
             "look wrong on a site, turn it off there, in its site controls.",
     .icon = "sparkles", .setting = "harder-to-recognise-row",
     .setting_text = "Pictures look a little different to every site."},
    {.release = "", .kind = Kind::kBetter, .issues = "669",
     .title = "On Windows, the Settings window snaps",
     .text = "Drag it to the side or the top of the screen and it takes half "
             "of it, or all of it, as your other windows do.",
     .icon = "sparkles"},
    {.release = "", .kind = Kind::kBetter, .issues = "696",
     .title = "Notifications in every space",
     .text = "Sites in a space with its own profile can show notifications "
             "now, once you allow them. Press one and the site opens with "
             "that space's logins, whichever space you are in.",
     .icon = "sparkles"},
    {.release = "", .kind = Kind::kBetter, .issues = "601",
     .title = "Links you copy without tracking",
     .text = "Many links carry extra parts that only say where you got them, "
             "such as utm_source and fbclid. When you copy a link, Loafer now "
             "leaves those out and tells you so. The rest of the link stays "
             "the same.",
     .icon = "sparkles", .setting = "copy-clean-links-row",
     .setting_text = "Leaves out what only says where you got a link."},
    {.release = "", .kind = Kind::kFixed, .issues = "699",
     .title = "Only real sites in the sites you keep",
     .text = "The list of sites that stay logged in when Loafer quits took "
             "endings such as co.uk, which kept every site under it. It now "
             "takes only a site, and whatever isn't one stays in the field.",
     .icon = "sparkles"},
    {.release = "", .kind = Kind::kBetter, .issues = "675",
     .title = "Extensions from other sites update",
     .text = "An extension you got from its own site now updates from there, "
             "whatever you chose for the Chrome Web Store. And one the store "
             "calls malware is switched off for as long as it says so. Loafer "
             "tells you, and Settings says why.",
     .icon = "sparkles"},
    {.release = "", .kind = Kind::kBetter, .issues = "676",
     .title = "More cancelled certificates are noticed",
     .text = "A site's certificate is signed by an authority, which has a "
             "certificate too. Loafer now also keeps a site closed when the "
             "authority's was cancelled, with Mozilla's list for those, on "
             "your own computer.",
     .icon = "sparkles"},
    {.release = "", .kind = Kind::kBetter, .issues = "671",
     .title = "Programs ask before you keep them",
     .text = "When downloads are saved without asking where, a program waits "
             "for your answer if a page started it by itself, or if you first "
             "opened that site today. Keep it or delete it, above your spaces.",
     .icon = "sparkles"},
    {.release = "", .kind = Kind::kBetter, .issues = "672",
     .title = "An old Loafer tells you",
     .text = "Part of Loafer's protection comes in lists that stop counting "
             "after 70 days. When yours is two months old and a newer Loafer "
             "is out, a card above your spaces says so.",
     .icon = "sparkles"},
    {.release = "", .kind = Kind::kBetter, .issues = "666",
     .title = "See how far a download is",
     .text = "A download that takes longer than a second shows in a card "
             "above your spaces: how much is in, and how long it still "
             "takes. Point at it to pause or cancel. When it's done, you "
             "can open it from there.",
     .icon = "sparkles"},
    {.release = "", .kind = Kind::kBetter, .issues = "648, 649",
     .title = "Pins keep their letter",
     .text = "In themes with letters, a pin keeps its own letter when its "
             "tab goes to another page. Point at it for an arrow back to "
             "the pin's page. The letter also follows the name you give a "
             "pin.",
     .icon = "sparkles"},
    {.release = "", .kind = Kind::kFixed, .issues = "684",
     .title = "The ad blocker can't close Loafer any more",
     .text = "Damaged text in a page or in one of the ad blocker's lists "
             "could close the whole browser. Loafer now skips it and carries "
             "on.",
     .icon = "sparkles"},
    {.release = "", .kind = Kind::kFixed, .issues = "678",
     .title = "The padlock tells the truth",
     .text = "A page you opened after a certificate warning still showed a "
             "padlock in the sidebar. It shows a warning sign now, as the "
             "site controls did already.",
     .icon = "sparkles"},
    {.release = "", .kind = Kind::kFixed, .issues = "681",
     .title = "A space keeps its logins to itself",
     .text = "In a space with its own profile, a page opened from your "
             "history or from a file, a download you retry, and a tab a page "
             "opens after you have moved on all stay signed in as that "
             "space. An address typed in an empty space opens there, not in "
             "the one you emptied before it.",
     .icon = "sparkles"},
    {.release = "", .kind = Kind::kFixed, .issues = "679",
     .title = "Some pages stay out of private windows",
     .text = "Settings, extensions and a few other pages could be asked for "
             "in a private window by their loafer:// address, and Loafer "
             "could close. They open in a normal window now, and extensions "
             "can't ask for them.",
     .icon = "sparkles"},
    {.release = "", .kind = Kind::kFixed, .issues = "673",
     .title = "A site's own floating window asks first",
     .text = "A playing video still pops out when you switch tabs. If a site "
             "wants to float a window of its own making instead, it asks you "
             "first.",
     .icon = "sparkles"},
    {.release = "", .kind = Kind::kFixed, .issues = "674",
     .title = "Extensions only when you ask",
     .text = "A page that sends an extension by itself no longer brings up "
             "the question to add it. The file waits in your downloads, and "
             "opening it there asks.",
     .icon = "sparkles"},
    {.release = "", .kind = Kind::kBetter, .issues = "685",
     .title = "An imported file asks before it changes your privacy",
     .text = "Another DNS server, another search engine, the ad blocker "
             "switched off: each is named before you import, with its own "
             "switch, off until you turn it on.",
     .icon = "sparkles"},
    {.release = "", .kind = Kind::kFixed, .issues = "680, 682, 686, 687, 688, 689, 692",
     .title = "Small safety fixes",
     .text = "Site controls close when the page goes to another site. "
             "Pasted code stays harmless. The tracker warning also "
             "shows on the first page you open. Retrying without "
             "private DNS counts for that one site. And files you "
             "import, or the ad blocker fetches, are checked more "
             "closely.",
     .icon = "sparkles"},
    {.release = "", .kind = Kind::kFixed, .issues = "693, 701, 703, 704",
     .title = "Sync: site searches and history",
     .text = "Add, change or remove a site search and your other "
             "devices follow right away. Ones Loafer only noticed on "
             "sites you visited stay on this one. A page you remove "
             "from the history stays out, and pages from your other "
             "devices keep their titles.",
     .icon = "sparkles"},
    {.release = "", .kind = Kind::kFixed, .issues = "665, 667, 668, 683, 695, 705",
     .title = "Small things that looked wrong",
     .text = "On Windows, a split keeps its round corners, a tab you "
             "drag out keeps its look, and only one line slides in "
             "with the top bar. In themes with hard shadows, these stay "
             "in the sidebar. And the last pages that said Chromium say "
             "Loafer.",
     .icon = "sparkles"},
    {.release = "1.1.2", .kind = Kind::kBetter, .issues = "614",
     .title = "Sites with a cancelled certificate don't open",
     .text = "A certificate proves a website is the real one. When it was "
             "stolen, for example, it gets cancelled. Loafer now knows which "
             "were, from Mozilla's list, and looks on your own computer, so "
             "nobody hears which site you open.",
     .icon = "sparkles", .setting = "cancelled-certs-row",
     .setting_text = "Checked on your own computer, so nobody hears which "
                     "site you open."},
    {.release = "1.1.2", .kind = Kind::kFixed, .issues = "647",
     .title = "The ad blocker stops frames too",
     .text = "Small pages from ad and tracking sites, built into the page "
             "you're on, could still load and see your IP address. The ad "
             "blocker now stops them as well.",
     .icon = "sparkles"},
    {.release = "1.1.2", .kind = Kind::kBetter, .issues = "639",
     .title = "Safer pairing between your devices",
     .text = "The six digits you compare when pairing two devices now protect "
             "you better against someone in between. Both devices need this "
             "version to pair. Devices you've paired already stay paired.",
     .icon = "sparkles"},
    {.release = "1.1.2", .kind = Kind::kBetter, .issues = "634",
     .title = "Widevine tells Google less",
     .text = "When Loafer looks for a new Widevine, it no longer says how much "
             "memory you have, what processor, which version of your system, "
             "your language or when it last looked. Nor does it report how a "
             "download went.",
     .icon = "sparkles"},
    {.release = "1.1.2", .kind = Kind::kBetter, .issues = "643, 644",
     .title = "Players and the theme picker fit every theme",
     .text = "A player keeps its theme's own background when you point at it, "
             "and in Settings the ring round a theme follows the drawing's "
             "shape, for the mouse and the Tab key.",
     .icon = "sparkles"},
    {.release = "1.1.2", .kind = Kind::kFixed, .issues = "550",
     .title = "Links that open another app",
     .text = "On KDE, some of these links came back as a website that couldn't "
             "be reached. They now go to the app, and the empty window they "
             "opened in closes by itself.",
     .icon = "sparkles"},
    {.release = "1.1.2", .kind = Kind::kFixed, .issues = "646",
     .title = "A long site name shows whose site it is",
     .text = "A name too long for the search bar now loses its start instead of "
             "its end, which is the part that says whose site you're on.",
     .icon = "sparkles"},
    {.release = "1.1.2", .kind = Kind::kFixed, .issues = "572, 595, 627, 636, 645, 651",
     .title = "Small things that looked wrong",
     .text = "Permission prompts are one colour on a space with a gradient, the "
             "chosen space's icon has its whole shadow, the offline dinosaur is "
             "always in your space's colours, and no bar across the window asks "
             "to continue where you left off, to be your default browser or, "
             "on Windows, to be pinned or open your PDFs.",
     .icon = "sparkles"},
    {.release = "1.1.2", .kind = Kind::kFixed, .issues = "650, 662, 663, 664",
     .title = "Windows: Settings and Oxford",
     .text = "The Settings window can be made larger or smaller by its edges "
             "and corners, moves by its top while you make a theme, and scrolls "
             "its list when it's small. In Oxford the line round the page is no "
             "longer doubled at the top left.",
     .icon = "sparkles"},
    {.release = "1.1.2", .kind = Kind::kFixed, .issues = "628, 640",
     .title = "Sync keeps your order, and finds its way back",
     .text = "Pairing two devices, or renaming a pin on one, no longer changes "
             "the order of the pins and folders on the other. And devices that "
             "sync through your server's relay find each other again when the "
             "connection drops after more than ten minutes.",
     .icon = "sparkles"},
    {.release = "1.1.2", .kind = Kind::kFixed, .issues = "630, 631, 632, 633",
     .title = "Nothing to Google by itself",
     .text = "A few things still asked Google when you used them: your "
             "location, a site that turns speech into text, and filling in a "
             "saved address. Loafer now stops anything it would send to "
             "Google itself, unless you switched on the Web Store or "
             "Widevine. Websites that use Google work as before.",
     .icon = "sparkles"},
    {.release = "1.1.1", .kind = Kind::kBetter, .issues = "608",
     .title = "Profile icons that match your theme",
     .text = "The profile's letter beside a space's name can be a circle, a "
             "tile, a ring or just the letter, in the profile's colour or the "
             "theme's. Each theme has its own, and you choose yours when you "
             "make a theme.",
     .icon = "sparkles"},
    {.release = "1.1.1", .kind = Kind::kBetter, .issues = "607",
     .title = "Drag past more than one space",
     .text = "Dragging the sidebar with the mouse no longer stops at the next "
             "space: keep going for the one after it. At the window's left "
             "edge, hold still and the spaces keep coming.",
     .icon = "sparkles"},
    {.release = "1.1.1", .kind = Kind::kFixed, .issues = "605, 606",
     .title = "Swiping past the last space or Downloads",
     .text = "On Windows, a hard swipe past the last space could leave the "
             "sidebar standing half open, and one past Downloads made it jump "
             "twice. Both now give a little and settle.",
     .icon = "sparkles"},
    {.release = "1.1.1", .kind = Kind::kFixed, .issues = "609",
     .title = "Moving the Settings window",
     .text = "In Oxford you could hardly take hold of the Settings window to "
             "move it. Its whole top works again, in every theme.",
     .icon = "sparkles"},
    {.release = "1.1.1", .kind = Kind::kFixed, .issues = "500",
     .title = "Swiping between spaces on a hidden sidebar",
     .text = "On Windows, two-finger swipes on the sidebar that slides out "
             "from the edge could stop halfway or go the wrong way. They now "
             "follow your fingers, as they do when it's always shown.",
     .icon = "sparkles"},
    {.release = "1.1.0", .kind = Kind::kNew, .issues = "592",
     .title = "Make your own theme",
     .text = "Pick the colours, corners, lines, fonts and the look of each "
             "part, and see your sidebar change as you do. It's in Settings, "
             "under Look and feel: Make a theme. Export yours to a file to "
             "share it, or add one someone gave you.",
     .icon = "palette", .button = "Make a theme",
     .route = "look/make-theme"},
    {.release = "1.1.0", .kind = Kind::kNew, .issues = "585,589,594",
     .title = "Five new themes",
     .text = "Oxford has serif names and thin lines, Slipper is round and "
             "soft, Plimsoll is handwriting on squared paper, Clog is loud, "
             "and Brogue is square and tight. Each comes in two looks. "
             "Turn one on for all of Loafer in Settings, under Look and "
             "feel, or for one space: click its name and pick a theme.",
     .icon = "sparkles"},
    {.release = "1.1.0", .kind = Kind::kNew, .issues = "518",
     .title = "Report a problem",
     .text = "Something wrong in Loafer? Type \"report\" in the command bar, or "
             "look in Settings, under About. It opens a form on GitHub with "
             "Loafer's version and your system filled in, for you to check "
             "and send. There's one for ideas too.",
     .icon = "message-square-warning"},
    {.release = "1.1.0", .kind = Kind::kBetter, .issues = "602,584",
     .title = "Linux: told when a new Loafer is out",
     .text = "Installed Loafer from the Arch package on GitHub? A small card "
             "in the sidebar now says when there's a newer one, and opens its "
             "page. Loafer downloads nothing by itself. Settings, under "
             "About, has the switch.",
     .icon = "circle-arrow-up"},
    {.release = "1.1.0", .kind = Kind::kBetter, .issues = "597",
     .title = "More room in the sidebar",
     .text = "The empty strip between the sidebar and the page is the "
             "sidebar's now, so names and titles get more room and the page "
             "stays where it was. Drag the sidebar's edge to resize it, as "
             "before.",
     .icon = "sparkles"},
    {.release = "1.1.0", .kind = Kind::kBetter, .issues = "597",
     .title = "Tidier space names",
     .text = "A long space name now shrinks to fit before it is cut short, "
             "and a space's profile is a small circle with its first letter "
             "in its colour. Don't want the circle? Turn it off in Settings, "
             "under Profiles.",
     .icon = "sparkles", .setting = "pref-showSpaceProfile-row",
     .setting_text = "Its first letter in its colour."},
    {.release = "1.1.0", .kind = Kind::kBetter, .issues = "597",
     .title = "Top buttons on one line",
     .text = "The menu, back and reload can sit beside the window buttons, "
             "which leaves more room for your tabs. Choose it in Settings, "
             "under Look and feel. It is the same in every space.",
     .icon = "sparkles", .setting = "top-buttons-row",
     .setting_text = "The menu, back and reload, under the window buttons or "
                     "beside them."},
    {.release = "1.1.0", .kind = Kind::kFixed, .issues = "507",
     .title = "Window buttons on an empty page on Windows",
     .text = "With the sidebar hidden and no page open, minimise, maximise "
             "and close couldn't be reached. Move the pointer to the top of "
             "the window and they slide out, as they do over a page.",
     .icon = "sparkles"},
    {.release = "1.1.0", .kind = Kind::kFixed, .issues = "591",
     .title = "Window buttons that don't flicker",
     .text = "Close, minimise and maximise light up together, but blinked "
             "off as the pointer went from one to the next. They stay lit "
             "now.",
     .icon = "sparkles"},
    {.release = "1.0.1", .kind = Kind::kFixed, .issues = "578",
     .title = "Moving a page to a space on another profile",
     .text = "Moving a page into a space signed in as another profile, from "
             "its menu or from a link's small window, could close Loafer a "
             "few seconds later. The page moves and stays open now, and "
             "Undo still brings back the very page.",
     .icon = "sparkles"},
    {.release = "1.0.1", .kind = Kind::kFixed, .issues = "576",
     .title = "The footer keeps your space in view",
     .text = "With more spaces than fit in the footer, the one you were on "
             "could be cut off or out of sight. The footer now glides along "
             "to keep it in the middle.",
     .icon = "sparkles"},
    {.release = "1.0.1", .kind = Kind::kFixed, .issues = "571",
     .title = "Installing over a removed Loafer on Windows",
     .text = "If an older Loafer's folder had been deleted by hand, the "
             "installer stopped with \"unspecified error\". It now installs "
             "as usual.",
     .icon = "sparkles"},
    {.release = "1.0.1", .kind = Kind::kBetter, .issues = "558",
     .title = "Catch up on the updates you skipped",
     .text = "Skipped an update or two? What's new now shows everything "
             "since the version you last used, each feature marked with "
             "the version it came in. And from the menu, Earlier Releases "
             "lists every Loafer Release and what it brought.",
     .icon = "sparkles"},
    {.release = "1.0.1", .kind = Kind::kFixed, .issues = "500",
     .title = "Swiping through spaces on Windows",
     .text = "A two-finger swipe could be ignored, jump the wrong way or "
             "push on past the last space. Each swipe now moves you one "
             "space, smoothly, however quickly they follow each other.",
     .icon = "sparkles"},
    {.release = "1.0.1", .kind = Kind::kFixed, .issues = "575",
     .title = "Extension popups open promptly on Windows",
     .text = "An extension's popup, a password manager's say, could open "
             "late or seem not to open at all while a page was busy. It now "
             "loads at full speed as soon as you click it.",
     .icon = "sparkles"},
    {.release = "1.0.1", .kind = Kind::kFixed, .issues = "573",
     .title = "Site icons in the command bar",
     .text = "The ready-made site searches and the search engines showed a "
             "globe until you had visited them, and a site's icon only "
             "appeared after a restart. They have their own icons from the "
             "start now, and a site's icon shows the next time you open the "
             "bar.",
     .icon = "sparkles"},
    {.release = "1.0.1", .kind = Kind::kFixed, .issues = "574",
     .title = "No empty search in the command bar",
     .text = "Typing a site's name or keyword also offered an empty "
             "\"<Type search term>\" row. Only the site is offered now, and "
             "Tab still searches it.",
     .icon = "sparkles"},
    {.release = "1.0.0", .kind = Kind::kBetter, .issues = "497,522",
     .title = "Signed downloads for Windows",
     .text = "Each Release now comes for Windows too, as an installer or a "
             "folder to unpack, signed so Windows can tell it's really from "
             "Loafer. From this version on, Loafer can find and install "
             "these updates by itself.",
     .icon = "shield"},
    {.release = "0.9.0", .kind = Kind::kNew, .issues = "527",
     .title = "Moving in from another browser",
     .text = "The quick start can now make Loafer your default browser, and "
             "bring over your bookmarks, history, search engines and "
             "autofill from Chrome, Edge, Brave, Vivaldi or Firefox. Your "
             "old bookmarks bar is pinned in your space as a folder, and "
             "Chrome's passwords come over from the file it exports. "
             "Settings' import finds those browsers too.",
     .icon = "house"},
    {.release = "0.9.0", .kind = Kind::kNew, .issues = "498",
     .title = "Loafer updates itself on Windows",
     .text = "Loafer on Windows now looks for a newer version twice a day, "
             "downloads it, checks it was signed by Loafer, and installs "
             "it in the background. A card in the sidebar says when it's "
             "ready: restart, and your windows and tabs stay open. Settings "
             "> About lets you choose updates on request, or none.",
     .icon = "circle-arrow-up"},
    {.release = "0.9.0", .kind = Kind::kFixed, .issues = "545",
     .title = "The blocker on the first page",
     .text = "The page Loafer opens with could show its ads and load its "
             "trackers, as they sometimes came before the blocker's lists "
             "were ready. That page now waits the moment it takes for them.",
     .icon = "sparkles"},
    {.release = "0.9.0", .kind = Kind::kFixed, .issues = "515",
     .title = "Dragging a tab into a space on another profile",
     .text = "Dragging a tab into a space signed in as another profile, "
             "into its tabs or its pins, closed Loafer, or lost the pin. It "
             "reopens there now, as moving it from its menu does, and let go "
             "on the pins it's pinned.",
     .icon = "sparkles"},
    {.release = "0.9.0", .kind = Kind::kFixed, .issues = "514",
     .title = "Going to a page open in another space",
     .text = "Opening a page that's already open in another space, from "
             "the command bar, now goes to that space with it, instead of "
             "showing the tab without its space.",
     .icon = "sparkles"},
    {.release = "0.9.0", .kind = Kind::kNew, .issues = "512,496",
     .title = "The Windows installer shows how it's going",
     .text = "Installing or updating Loafer on Windows now shows a small "
             "card with a bar and the step it's on, then how it ended: "
             "Loafer opens after a first install, and an update offers to "
             "open or restart it. Uninstalling asks with the same card, and "
             "keeps your spaces, tabs and settings unless you tick \"Also "
             "delete them\".",
     .icon = "rocket"},
    {.release = "0.9.0", .kind = Kind::kFixed, .issues = "511",
     .title = "Round corners on a tab dragged from the peek",
     .text = "A tab dragged out of the sidebar while it peeked out had "
             "square corners, filled with the space's colour. They're "
             "round again.",
     .icon = "sparkles"},
    {.release = "0.9.0", .kind = Kind::kFixed, .issues = "508,509",
     .title = "Dragging tabs out of the sidebar on Windows",
     .text = "On Windows, a tab dragged onto the page and back to the "
             "sidebar opened in a new window, and the window stood still "
             "while you dragged, so splitting a tab beside the page showed "
             "nowhere for it to go. The tab now lands back in the sidebar, "
             "and the split shows where it will open.",
     .icon = "sparkles"},
    {.release = "0.9.0", .kind = Kind::kNew, .issues = "504",
     .title = "Links from other apps open in a small window",
     .text = "A link you click in another app now opens in a small window "
             "of its own, with back and forward. \"Open in\" puts it in a "
             "space, the one you used last or any other from its arrow, and "
             "Ctrl+O does the same; or just close it. \"New small window\" in the command bar opens "
             "an empty one.",
     .icon = "mail", .setting = "pref-linkWindow-row"},
    {.release = "0.9.0", .kind = Kind::kBetter, .issues = "503",
     .title = "A closed folder keeps its open pages",
     .text = "Closing a folder used to hide every pin in it but the page on "
             "screen. Pins that are still open now stay listed under it, so "
             "you can see what's open; the closed ones fold away.",
     .icon = "sparkles"},
    {.release = "0.9.0", .kind = Kind::kFixed, .issues = "502",
     .title = "A pin's page comes back to its pin",
     .text = "Reopening a pinned tab's closed page with Ctrl+Shift+T brought "
             "it back as an ordinary tab in Today, in whichever space was on "
             "screen. It now comes back on its pin, in its own space, with "
             "its name. Tabs closed from the sidebar can be reopened too.",
     .icon = "sparkles"},
    {.release = "0.9.0", .kind = Kind::kBetter, .issues = "501",
     .title = "Folder names get the whole row",
     .text = "A folder's name now runs to the end of its row, as a tab's "
             "does. Its new subfolder and delete buttons appear over the end "
             "when you point at it.",
     .icon = "sparkles"},
    {.release = "0.9.0", .kind = Kind::kFixed, .issues = "493",
     .title = "Links open in spaces with their own profile",
     .text = "In a space with a profile of its own, some links that a page "
             "opens in a new tab left that tab blank, on about:blank. They "
             "now open their page.",
     .icon = "sparkles"},
    {.release = "0.8.66", .kind = Kind::kFixed, .issues = "492",
     .title = "Swiping between spaces, wherever the pointer is",
     .text = "A two-finger swipe on the sidebar sometimes wobbled back and "
             "forth and stayed put, or went two spaces at once, depending on "
             "where the pointer rested. It now moves one space every time, "
             "following your fingers.",
     .icon = "sparkles"},
    {.release = "0.8.66", .kind = Kind::kFixed, .issues = "491",
     .title = "Pinned pages get their icon",
     .text = "A page pinned before its icon had loaded kept a plain globe "
             "until the next launch. Its icon now shows as soon as the page "
             "has it.",
     .icon = "sparkles"},
    {.release = "0.8.66", .kind = Kind::kNew, .issues = "484",
     .title = "Pins show when they've wandered",
     .text = "When a pinned tab leaves its page, its row shows the page "
             "you're on: its icon, then a small slash before the title. Point "
             "at the icon to see the pin's own and click to go back; "
             "Ctrl-click keeps the page you're on in a tab of its own first.",
     .icon = "bookmark"},
    {.release = "0.8.66", .kind = Kind::kFixed, .issues = "483",
     .title = "No white flash between spaces",
     .text = "Switching between two spaces that both show dark text no "
             "longer turns the text white for a moment part-way. It changes "
             "only when the two spaces' text does, once, half-way.",
     .icon = "sparkles"},
    {.release = "0.8.66", .kind = Kind::kFixed, .issues = "480",
     .title = "No blank tab after a crash",
     .text = "After two crashes in a row, the window behind \"Restore "
             "pages?\" held a blank tab called loafer://newtab, and it stayed "
             "if you didn't restore. The window is empty there now, as at "
             "any other start.",
     .icon = "sparkles"},
    {.release = "0.8.66", .kind = Kind::kFixed, .issues = "478",
     .title = "Save as shows its own shortcut",
     .text = "The page's right-click menu showed Ctrl+S beside Save as, "
             "which shows and hides the sidebar. It now shows the key that "
             "saves the page, and follows it if you change it in Settings › "
             "Shortcuts.",
     .icon = "sparkles"},
    {.release = "0.8.66", .kind = Kind::kNew, .issues = "412",
     .title = "Names only your network knows",
     .text = "Secure DNS can't find a NAS or a router by a name only your "
             "network's DNS has. Add such names under Settings › Privacy › "
             "Names that skip secure DNS, or from a page's site controls when "
             "one couldn't be found: they're looked up on your network, and "
             "everything else stays on secure DNS.",
     .icon = "house"},
    {.release = "0.8.66", .kind = Kind::kNew, .issues = "421",
     .title = "A warning before a tracker's site",
     .text = "Following a tracking link or a redirect through an ad server "
             "now stops on a warning first, so the tracker can't set its "
             "cookies unless you choose to open it. Turn it off in Settings › "
             "Privacy › Ads and trackers.",
     .icon = "shield"},
    {.release = "0.8.66", .kind = Kind::kNew, .issues = "437",
     .title = "The same tabs on every device",
     .text = "Turn on \"The same open tabs on every device\" under Settings › "
             "Your data › What syncs, on each device: a tab opened on one "
             "opens on the others in the same space, asleep until you click "
             "it, and closing it closes it everywhere. The tab you're on never "
             "closes under you: it waits until you leave it, or you keep it.",
     .icon = "globe"},
    {.release = "0.8.21", .kind = Kind::kNew, .issues = "427,428,429,430,431,433,434,435,436",
     .title = "Sync between your devices",
     .text = "Your Loafers can now keep each other up to date: spaces, pins "
             "and folders, favourites and profiles, settings, blocked sites, "
             "open tabs, and history if you want it. They talk to each other "
             "directly, end-to-end encrypted, through a meeting point you run "
             "yourself, or on your home network with none. Pair a device in "
             "Settings › Your data, and choose whose setup to keep.",
     .icon = "globe"},
    {.release = "0.8.21", .kind = Kind::kFixed, .issues = "425",
     .title = "The pop-out button stays off players' own buttons",
     .text = "The picture-in-picture button on a video moves out of the way "
             "of the player's own buttons, like Plex's fullscreen, then stays "
             "put while you scroll. Under a site's top bar it hides, as the "
             "video does, instead of showing on top.",
     .icon = "sparkles"},
    {.release = "0.8.21", .kind = Kind::kFixed, .issues = "422",
     .title = "The hidden sidebar no longer sticks out",
     .text = "With the sidebar hidden, a quick flick past the window's left "
             "edge, out or out and back, could leave the sidebar out until "
             "you moved over the edge again. Now it slides away as it "
             "should.",
     .icon = "sparkles"},
    {.release = "0.8.21", .kind = Kind::kBetter, .issues = "330",
     .title = "Your font in menus, dialogs, error pages and DevTools",
     .text = "The font you pick in Settings › Look and feel now draws "
             "Loafer's menus, dialogs, bubbles and tooltips too, the page "
             "shown when a site can't be reached, and DevTools. Websites "
             "still can't see it: it isn't installed on your system, so it "
             "can't be used to tell you apart.",
     .icon = "sparkles"},
    {.release = "0.8.21", .kind = Kind::kBetter, .issues = "396",
     .title = "Quieter on sites that look for ad blockers",
     .text = "If a site complains about your ad blocker, turn on \"Leave "
             "this site's own ad boxes\" in its site controls. Ads and "
             "trackers from other sites stay blocked; the site's own boxes "
             "stay put, so it stops noticing. Settings › Privacy does it for "
             "every site.",
     .icon = "shield"},
    {.release = "0.8.21", .kind = Kind::kBetter, .issues = "420",
     .title = "Favourites change smoothly between profiles",
     .text = "When you switch to a space on another profile, its favourites "
             "come in with a short fade, and a site both profiles share "
             "glides to its new place instead of jumping.",
     .icon = "sparkles"},
    {.release = "0.8.21", .kind = Kind::kNew, .issues = "380",
     .title = "Favourites for each profile",
     .text = "Settings › Profiles can give each profile its own favourites, "
             "so your work sites sit in your work spaces and your own in "
             "yours. Each starts with a copy of today's favourites, or empty, "
             "as you choose. Switch back to Shared and they're one list "
             "again, nothing doubled.",
     .icon = "star"},
    {.release = "0.8.21", .kind = Kind::kFixed, .issues = "360",
     .title = "Plex and similar apps connect directly again",
     .text = "Some home servers, like Plex, sometimes couldn't be found "
             "through private DNS, so Plex Web fell back to its slower relay. "
             "Loafer now uses the address it gets even when the server's "
             "IPv6 answer fails, as other browsers do.",
     .icon = "sparkles"},
    {.release = "0.8.21", .kind = Kind::kFixed, .issues = "356",
     .title = "White spaces show their search field and buttons again",
     .text = "On a white or nearly white space, the search field, the "
             "switches and hover now show as a faint grey, and the tab you're "
             "on as a white card with a soft shadow. They used to disappear "
             "into the white.",
     .icon = "sparkles"},
    {.release = "0.8.21", .kind = Kind::kFixed, .issues = "414",
     .title = "Extension popups stay on screen with the sidebar hidden",
     .text = "With the sidebar hidden, an extension opened by its shortcut "
             "or from the site controls now opens on the page. It used to "
             "open off the left side of the window, out of reach when the "
             "window was at the screen's left edge.",
     .icon = "sparkles"},
    {.release = "0.8.21", .kind = Kind::kBetter, .issues = "405",
     .title = "Shortcuts in groups",
     .text = "Settings › Shortcuts sorts its keys into groups, Spaces, Tabs, "
             "The page and more, with a button for each on top to jump "
             "there. Space 1 to 9 share one row that opens. Full page "
             "screenshot can be given a key there now too.",
     .icon = "sparkles"},
    {.release = "0.8.21", .kind = Kind::kBetter, .issues = "408",
     .title = "Ctrl+, closes Settings too",
     .text = "In the Settings window, the key that opens it now closes it, "
             "as Ctrl+J opens and closes your downloads. In a browser window "
             "it still brings Settings back. If you've moved Settings to "
             "another key, that key does both.",
     .icon = "sparkles"},
    {.release = "0.8.21", .kind = Kind::kFixed, .issues = "407",
     .title = "Settings opens in your space's colours",
     .text = "The Settings window no longer shows a dark blue card for a "
             "moment as it opens: it appears in your space's colours from "
             "the start.",
     .icon = "sparkles"},
    {.release = "0.8.21", .kind = Kind::kNew, .issues = "401",
     .title = "Unload tabs right away",
     .text = "Right-click a tab in the sidebar to unload it, or every other "
             "tab, freeing their memory until you open them again. A space's "
             "icon unloads the whole space, and \"unload\" in the command bar "
             "does both. Tabs playing sound or with something typed in are "
             "kept, as Memory Saver keeps them.",
     .icon = "moon"},
    {.release = "0.8.21", .kind = Kind::kBetter, .issues = "402",
     .title = "The right arrow takes the rest of an address",
     .text = "When the command bar fills in the rest of an address in grey, "
             "the right arrow or End now takes it, as Tab already did.",
     .icon = "sparkles"},
    {.release = "0.8.21", .kind = Kind::kBetter, .issues = "404",
     .title = "The hidden sidebar comes out at once",
     .text = "With the sidebar hidden, it slides out as soon as the pointer "
             "reaches the window's left edge, with no wait. Moving past the "
             "edge, into the app beside the window, brings it out too, and "
             "it stays a moment for you to come back to it.",
     .icon = "sparkles"},
    {.release = "0.7.36", .kind = Kind::kNew, .issues = "395",
     .title = "Screenshots of a page",
     .text = "Ctrl+Shift+S takes a screenshot of the page as you see it, and "
             "\"screenshot\" in the command bar offers the whole page too, top "
             "to bottom. It's saved to your downloads and copied, ready to "
             "paste; in a private window, only copied.",
     .icon = "camera"},
    {.release = "0.7.36", .kind = Kind::kNew, .issues = "390",
     .title = "Pop a video out yourself",
     .text = "Point at a video and a button in its top right corner pops it "
             "out into picture in picture. Alt+P does the same for the video "
             "you're watching and brings it back, and \"pip\" in the command "
             "bar too. A video you pop out stays out until you bring it back.",
     .icon = "film"},
    {.release = "0.7.36", .kind = Kind::kNew, .issues = "389",
     .title = "Bring a popped-out video back",
     .text = "While a video is out in picture in picture, a \"Bring it "
             "back\" button sits in the page where the video was. Press it "
             "and the video is back in its place.",
     .icon = "film"},
    {.release = "0.7.36", .kind = Kind::kFixed, .issues = "391",
     .title = "The sidebar peeks over a moved tab's picture",
     .text = "With the sidebar hidden, it now slides out over the picture a "
             "tab leaves when you take it into another window. It used to "
             "come out underneath, only its shadow showing.",
     .icon = "sparkles"},
    {.release = "0.7.36", .kind = Kind::kFixed, .issues = "388",
     .title = "A video going back to its window keeps playing there",
     .text = "A video you took into another window, going back once you "
             "switch away from it there, no longer pops out into picture in "
             "picture on the way, where it got stuck.",
     .icon = "sparkles"},
    {.release = "0.7.36", .kind = Kind::kBetter, .issues = "386",
     .title = "A tab you borrowed goes back where it came from",
     .text = "With two windows open, a tab you clicked over from the other "
             "window goes back there once you're done with it: when you "
             "switch to another tab or close the window. It shows where its "
             "picture was, just as it was, video still playing.",
     .icon = "sparkles"},
    {.release = "0.7.36", .kind = Kind::kFixed, .issues = "387",
     .title = "Pins are drawn at full strength",
     .text = "A pin whose tab is closed was drawn faded. Now it looks like "
             "any other pin.",
     .icon = "sparkles"},
    {.release = "0.7.36", .kind = Kind::kNew, .issues = "381,383,384,385",
     .title = "Ads and trackers blocked, built in",
     .text = "Loafer now stops ads and trackers from loading, with no "
             "extension to install, using the well-known EasyList and "
             "EasyPrivacy lists and uBlock Origin's own, and hides the "
             "empty spaces they leave; uBlock Origin's scriptlets get past "
             "many anti-adblock walls and in-video ads. "
             "The site controls beside the search bar "
             "show what a page had blocked, and let you allow a site's ads, "
             "or its ads and trackers. The lists keep themselves current "
             "from easylist.to; Settings > Privacy has the switch, and "
             "can turn the updates off.",
     .icon = "shield"},
    {.release = "0.7.36", .kind = Kind::kNew, .issues = "301",
     .title = "Profiles for your spaces",
     .text = "Give a space a profile of its own and it keeps its own logins, "
             "cookies and site data: Work can be signed in to your work "
             "accounts while Home stays on yours, in the same window. Pick "
             "or make one in the space's editor; spaces can share one. A tab "
             "moved to a space on another profile opens there under that "
             "profile, and Undo puts it back as it was. History and saved "
             "passwords stay shared.",
     .icon = "users"},
    {.release = "0.7.36", .kind = Kind::kFixed, .issues = "379",
     .title = "Closing a window keeps its tabs as they were",
     .text = "With two windows open, closing one moves its tabs to the other "
             "just as they were: no reloading, nothing typed lost, a video "
             "still playing.",
     .icon = "sparkles"},
    {.release = "0.7.36", .kind = Kind::kFixed, .issues = "378",
     .title = "Each window keeps its sidebar its own way",
     .text = "Hiding or showing the sidebar now changes only the window "
             "you're in. New windows open the way you last left it.",
     .icon = "sparkles"},
    {.release = "0.7.36", .kind = Kind::kBetter, .issues = "376",
     .title = "See where a tab opened in the background went",
     .text = "A link you open in the background, with a middle-click or "
             "Ctrl+click, now lights up its new tab in the sidebar for a "
             "moment. With the sidebar hidden, a short mark shows at the "
             "window's edge instead.",
     .icon = "sparkles"},
    {.release = "0.7.36", .kind = Kind::kFixed, .issues = "382",
     .title = "The sidebar stays the sidebar",
     .text = "The lower part of the sidebar sometimes acted like the window's "
             "title bar: tabs there wouldn't drag, a swipe wouldn't change "
             "space, and a right-click showed the window's menu instead of "
             "the tab's. Only the bar at the sidebar's top moves the window "
             "now.",
     .icon = "sparkles"},
    {.release = "0.7.36", .kind = Kind::kBetter, .issues = "357",
     .title = "Favourites and players that leave room for your tabs",
     .text = "Favourites now stretch across the sidebar and keep to two rows, "
             "with the rest a click away behind \"+N\". Drag one to put it where "
             "you want it. With several things playing in a short window, the "
             "players fold into one strip; hover it to see them all.",
     .icon = "sparkles"},
    {.release = "0.7.36", .kind = Kind::kFixed, .issues = "347",
     .title = "Esc in the command bar steps back first",
     .text = "Pressing Esc in the command bar now takes a site's search off, or "
             "leaves @tabs, @history or @settings, before it closes the bar. "
             "It used to close the bar straight away.",
     .icon = "sparkles"},
    {.release = "0.7.36", .kind = Kind::kBetter, .issues = "328",
     .title = "Less motion everywhere, if you ask for it",
     .text = "With your desktop's animations turned off, the space swipe, the "
             "Downloads sheet, the hidden sidebar coming out and the loading "
             "line now just fade briefly instead of sliding, popping or "
             "shimmering.",
     .icon = "sparkles"},
    {.release = "0.7.36", .kind = Kind::kFixed, .issues = "329",
     .title = "Side menus in ⋯ stay open",
     .text = "A side menu in the ⋯ menu, such as Help, no longer closes the "
             "moment it opens when the pointer happens to rest on the menu.",
     .icon = "sparkles"},
    {.release = "0.7.36", .kind = Kind::kFixed, .issues = "327",
     .title = "The command bar in your colours from the start",
     .text = "In a brand new window the command bar no longer flashes an old "
             "dark blue before your space's colours arrive, and the letters on "
             "its results are easier to read.",
     .icon = "sparkles"},
    {.release = "0.7.36", .kind = Kind::kBetter, .issues = "354",
     .title = "Where a tab lands, in your space's shade",
     .text = "The line that shows where a dragged tab or pin will land now has "
             "the same see-through shade as the sidebar's scrollbars and text "
             "boxes, so it sits in your space's colours.",
     .icon = "sparkles"},
    {.release = "0.7.36", .kind = Kind::kFixed, .issues = "359",
     .title = "The hidden sidebar keeps its shadow with a menu open",
     .text = "With the sidebar hidden and slid out over the page, opening a "
             "menu that reaches past it no longer pulls the sidebar's shadow "
             "out to the menu's edge.",
     .icon = "sparkles"},
    {.release = "0.7.0", .kind = Kind::kBetter, .issues = "355",
     .title = "A full sidebar scrolls as one list",
     .text = "With lots of pins and tabs, the sidebar no longer squeezes them "
             "together or lets the pins spill over your tabs. Pins and tabs "
             "scroll together; scrolled down, the Today line and New Tab stay "
             "at the top. Drag a tab to the top or bottom edge to scroll, and "
             "the tab you switch to comes into view.",
     .icon = "sparkles"},
    {.release = "0.7.0", .kind = Kind::kBetter, .issues = "354",
     .title = "One way to show where a tab lands",
     .text = "Dragging a tab or pin, the sidebar now shows where it will land "
             "the same way everywhere: the rows part a little and a line in "
             "your space's colour marks the spot, among your tabs, among your "
             "pins and inside a folder.",
     .icon = "sparkles"},
    {.release = "0.7.0", .kind = Kind::kBetter, .issues = "352",
     .title = "Unpin a tab right where you want it",
     .text = "Drag a pinned tab down into your tabs and a gap shows where it "
             "will go, as when you move a tab; let go and it lands there.",
     .icon = "sparkles"},
    {.release = "0.7.0", .kind = Kind::kFixed, .issues = "353",
     .title = "Resize from the window's rounded corners",
     .text = "Grabbing a corner of the window where it's drawn now resizes it "
             "both ways. With the corners rounded, the spot that did was a "
             "little way out from the corner you could see.",
     .icon = "sparkles"},
    {.release = "0.7.0", .kind = Kind::kFixed, .issues = "348",
     .title = "Back from Downloads with the space's own icon",
     .text = "With Downloads open, clicking the icon of the space you came "
             "from did nothing. It takes you back to that space now, as the "
             "sheet's back arrow does.",
     .icon = "sparkles"},
    {.release = "0.7.0", .kind = Kind::kNew, .issues = "345",
     .title = "Swipe back and forward",
     .text = "Swipe sideways with two fingers on the touchpad and the page "
             "slides away under them, the page you're going back to waiting "
             "underneath. Let go past the middle, or flick, and you're there; "
             "let go early and it springs back.",
     .icon = "sparkles"},
    {.release = "0.7.0", .kind = Kind::kBetter, .issues = "332,333,334,335,336,337,338,350,351",
     .title = "A sidebar that moves",
     .text = "Tabs grow in and fold away, a pinned tab flies up to its place, "
             "folders slide open and a new space's colours merge in. "
             "The highlight at the bottom flows to the button you pick, or "
             "along with you as you swipe, a dragged row lifts as you pick "
             "it up and settles where you drop it, and the Undo bar slides "
             "in.",
     .icon = "sparkles"},
    {.release = "0.7.0", .kind = Kind::kBetter, .issues = "341,349",
     .title = "Spaces change colour smoothly",
     .text = "Switching spaces, the whole window and the sidebar merge from "
             "one space's colour into the next together instead of jumping, "
             "gradients too.",
     .icon = "sparkles"},
    {.release = "0.7.0", .kind = Kind::kBetter, .issues = "344",
     .title = "Tabs fade into each other",
     .text = "Choosing another tab no longer cuts straight to its page: the "
             "page you were on fades out over it in a moment. A split fades "
             "as one.",
     .icon = "sparkles"},
    {.release = "0.7.0", .kind = Kind::kBetter, .issues = "342",
     .title = "The sidebar slides out of the way",
     .text = "Hiding the sidebar with Ctrl+S or its button slides it away while "
             "the page grows into its room, and back when you show it.",
     .icon = "sparkles"},
    {.release = "0.7.0", .kind = Kind::kBetter, .issues = "339,340",
     .title = "The command bar and site controls ease in",
     .text = "The command bar fades in as it opens, its first results dropping "
             "in one after another, and fades away on Esc, or when you press "
             "the key that opened it again; typing stays instant. Site "
             "controls grow out of their button, and their switches and "
             "choices slide over instead of jumping.",
     .icon = "sparkles"},
    {.release = "0.7.0", .kind = Kind::kBetter, .issues = "343",
     .title = "Prompts grow from where they point",
     .text = "When a site or an extension asks for something, the question "
             "grows out of the search bar, or the page's corner, instead of "
             "just appearing, and fades away once you've answered.",
     .icon = "sparkles"},
    {.release = "0.7.0", .kind = Kind::kBetter, .issues = "331",
     .title = "Less motion, if you ask for it",
     .text = "All of Loafer's new movement follows your desktop: switch its "
             "animations off and each one becomes a short, gentle fade.",
     .icon = "sparkles"},
    {.release = "0.7.0", .kind = Kind::kFixed, .issues = "346",
     .title = "The peek lets go beside another app",
     .text = "With the sidebar hidden and the window next to another app, "
             "moving out of the peek to the left into that app left the "
             "sidebar out until you came back. It slides away now, after a "
             "moment's pause in case you overshot.",
     .icon = "sparkles"},
    {.release = "0.7.0", .kind = Kind::kNew, .issues = "326",
     .title = "One font, the same everywhere",
     .text = "Loafer now draws its sidebar, Settings, command bar and pages "
             "in Open Sans on every computer. Prefer another? Settings > Look "
             "and feel > Text has five more, your system's font included.",
     .icon = "pen-tool"},
    {.release = "0.7.0", .kind = Kind::kBetter, .issues = "230",
     .title = "Lighter on memory",
     .text = "Each window uses about 20 MB less: Loafer no longer loads two "
             "hidden pages of Chromium's address bar that it never shows, and "
             "finding a setting from the command bar no longer starts a "
             "process of its own.",
     .icon = "sparkles"},
    {.release = "0.7.0", .kind = Kind::kFixed, .issues = "321",
     .title = "A download put back opens again",
     .text = "A download you had dragged out to a folder and then put back "
             "could say \"Moved or deleted\" until Loafer restarted. It's a "
             "file again as soon as the downloads open, and opens with a click.",
     .icon = "sparkles"},
    {.release = "0.7.0", .kind = Kind::kFixed, .issues = "325",
     .title = "New private window, in your app menu too",
     .text = "Right-click Loafer in your desktop's app menu: it says New "
             "window and New private window now, as Loafer's own menu does, "
             "not Chromium's words.",
     .icon = "sparkles"},
    {.release = "0.6.2", .kind = Kind::kBetter, .issues = "316,171",
     .title = "A menu of Loafer's own",
     .text = "The ⋯ menu is Loafer's own now, in your space's colours: a new "
             "window or a private window, Find, Print and zoom on top, then "
             "this page, your data, tools and help, with the keys you've set. "
             "Quick start and What's new are under Help. Right-click the + at "
             "the bottom for a private window too.",
     .icon = "sparkles"},
    {.release = "0.6.2", .kind = Kind::kNew, .issues = "315",
     .title = "Find a setting from the command bar",
     .text = "Type @settings, then what you're looking for: Enter opens "
             "Settings right on it. Arrow onto a switch and press Space to "
             "flip it without leaving the bar.",
     .icon = "zap"},
    {.release = "0.6.2", .kind = Kind::kNew, .issues = "314",
     .title = "Drag a download into a folder",
     .text = "Drag a finished download out of the sidebar's downloads onto "
             "a folder, the desktop or a page. Moved into a folder, its file "
             "goes there, and the download says Moved.",
     .icon = "folder-open"},
    {.release = "0.6.2", .kind = Kind::kBetter, .issues = "215",
     .title = "loafer://settings opens Loafer's Settings",
     .text = "Typing loafer://settings, or following a link to one of its "
             "pages, now opens Loafer's Settings window at that place. "
             "Everything Chromium's own settings page had is there.",
     .icon = "sparkles"},
    {.release = "0.6.2", .kind = Kind::kFixed, .issues = "311",
     .title = "Only the downloads button lights up",
     .text = "With your downloads open, the space you came from no longer "
             "stays highlighted at the bottom of the sidebar.",
     .icon = "sparkles"},
    {.release = "0.6.2", .kind = Kind::kFixed, .issues = "313",
     .title = "No pale line beside the peeking sidebar",
     .text = "On some display scales a thin light line showed between the "
             "peeking sidebar and its shadow, most visible over light pages. "
             "The shadow now starts right at the sidebar's edge.",
     .icon = "sparkles"},
    {.release = "0.6.2", .kind = Kind::kBetter, .issues = "308",
     .title = "A clearer loafer://version",
     .text = "The version page now shows your version large beside its "
             "details, grouped into the build, this computer and variations, "
             "with a button that copies all of it.",
     .icon = "sparkles"},
    {.release = "0.6.2", .kind = Kind::kBetter, .issues = "299",
     .title = "Rounded extension popups",
     .text = "Extension popups, like a password manager's, now have rounded "
             "corners as Loafer's other popups do. Chromium made them square.",
     .icon = "sparkles"},
    {.release = "0.6.2", .kind = Kind::kBetter, .issues = "304,306,307",
     .title = "Error pages and warnings in your space's colours",
     .text = "\"This site can't be reached\", certificate warnings, the "
             "crashed page and the offline dinosaur game now take your space's "
             "colours, and follow it when you switch, with Loafer's buttons and "
             "new icons: a sad file when a site can't be reached, a knocked-out "
             "one when a page crashes.",
     .icon = "palette"},
    {.release = "0.6.2", .kind = Kind::kBetter, .issues = "303",
     .title = "loafer://flags and more in your space's colours",
     .text = "Flags, version, system, apps, policies, inspect and the proxy "
             "help page now take your space's colours, as history and "
             "bookmarks do, instead of Chromium's grey or white.",
     .icon = "palette"},
    {.release = "0.6.2", .kind = Kind::kFixed, .issues = "298",
     .title = "The hidden sidebar slides away again",
     .text = "Peeking out over the page, it could stay out after you closed "
             "a tab from it, or while the pointer rested on a link. It now "
             "slides away as soon as you leave it.",
     .icon = "sparkles"},
    {.release = "0.6.2", .kind = Kind::kFixed, .issues = "305",
     .title = "No secure-connection warning over a page that can't load",
     .text = "A site that couldn't be reached at all also showed \"This site "
             "doesn't support a secure connection\" on top, which hid the error "
             "page and its Retry without private DNS. Now only the error shows.",
     .icon = "shield"},
    {.release = "0.6.2", .kind = Kind::kFixed, .issues = "302",
     .title = "No internal page closes Loafer any more",
     .text = "Six of Chromium's sign-in pages closed the whole browser when "
             "their loafer:// address was opened. They, and other pages that "
             "only belong to Google's accounts, now show \"blocked\" instead.",
     .icon = "shield"},
    {.release = "0.6.2", .kind = Kind::kBetter, .issues = "302",
     .title = "No more Google new tab page",
     .text = "loafer://newtab, and new tabs that extensions open, are Loafer's "
             "empty tab, not Chromium's page with Google's logo.",
     .icon = "sparkles"},
    {.release = "0.6.2", .kind = Kind::kFixed, .issues = "300",
     .title = "Developer tools' panel list on a gradient space",
     .text = "On a space with a gradient, the list of panels now shows the "
             "gradient's colour where it opens, not one flat colour.",
     .icon = "sparkles"},
    {.release = "0.6.2", .kind = Kind::kFixed, .issues = "297",
     .title = "Prompts work with a video popped out",
     .text = "With a video popped out, permission prompts and the extension "
             "install dialog ignored every click. They work again; the window "
             "positions Chromium checked them against were made up on Wayland.",
     .icon = "shield"},
    {.release = "0.6.2", .kind = Kind::kBetter, .issues = "294",
     .title = "Crisper icons everywhere",
     .text = "The sidebar, Settings, site controls and history now share "
             "one clean set of line icons.",
     .icon = "sparkles"},
    {.release = "0.6.2", .kind = Kind::kBetter, .issues = "292, 295",
     .title = "Developer tools in your space's colours",
     .text = "Docked beside the page, the developer tools now sit in the "
             "window like the sidebar: cards in your space's colours, in dark "
             "mode on a dark space, and one button naming the open panel that "
             "lists the others. Device mode shows the page as a card of its "
             "own, with its sizes one click away.",
     .icon = "code"},
    {.release = "0.6.2", .kind = Kind::kFixed, .issues = "293",
     .title = "Settings' lists match your space",
     .text = "Dropdown lists in Settings, like an address's country, now open "
             "in your space's colours instead of a white list, and saved "
             "addresses no longer start with a stray comma.",
     .icon = "sparkles"},
    {.release = "0.6.2", .kind = Kind::kFixed, .issues = "277",
     .title = "Third-party cookies: the choice in Settings was reversed",
     .text = "\"Block third-party cookies\" in Settings only blocked them in "
             "private windows, and showed it the other way round. It's fixed: "
             "check your choice under Privacy > Cookies.",
     .icon = "shield"},
    {.release = "0.6.2", .kind = Kind::kBetter, .issues = "287",
     .title = "Security keys, in Settings",
     .text = "Set your security key's PIN, add fingerprints, see the sign-ins "
             "stored on it, or reset it, under Privacy.",
     .icon = "shield"},
    {.release = "0.6.2", .kind = Kind::kNew, .issues = "290",
     .title = "Permissions Loafer took back",
     .text = "Loafer takes permissions back from sites you haven't visited "
             "in a while. Now it tells you in the ⋯ menu, and Site settings "
             "lists them, to allow again if you still use the site.",
     .icon = "shield"},
    {.release = "0.6.2", .kind = Kind::kBetter, .issues = "286",
     .title = "Cards and IBANs, in Settings",
     .text = "Autofill now keeps payment methods too: add, edit or remove "
             "your cards and IBANs. Off until you switch it on.",
     .icon = "wallet"},
    {.release = "0.6.2", .kind = Kind::kBetter, .issues = "288",
     .title = "Keep running in the background",
     .text = "A new switch in Performance keeps Loafer running after the last "
             "window closes, for extensions that work in the background.",
     .icon = "zap"},
    {.release = "0.6.2", .kind = Kind::kBetter, .issues = "289",
     .title = "Your spelling words say why",
     .text = "Adding a word you already have, or one that's too long, now "
             "says so instead of doing nothing.",
     .icon = "sparkles"},
    {.release = "0.6.2", .kind = Kind::kBetter, .issues = "273",
     .title = "Pages to open at startup, in Settings",
     .text = "On startup can now open pages of your choice each time Loafer "
             "starts: add them, or use the ones open now.",
     .icon = "sparkles"},
    {.release = "0.6.2", .kind = Kind::kBetter, .issues = "273",
     .title = "Every way to Settings leads to Loafer's",
     .text = "Ctrl+Shift+Del, History's \"Clear browsing data\", a site's "
             "permission links and the other ways into settings now open "
             "Loafer's Settings window, right where you need it.",
     .icon = "sparkles"},
    {.release = "0.6.2", .kind = Kind::kNew, .issues = "283,312",
     .title = "Your history, one key away",
     .text = "Ctrl+H opens your history in the command bar, your latest pages "
             "first: type to search it, and Enter opens a page. All history, "
             "at the bottom, shows the whole page, by day or by site, to "
             "remove several pages or a whole site at once.",
     .icon = "calendar"},
    {.release = "0.6.2", .kind = Kind::kFixed, .issues = "284",
     .title = "No stray text selection in Settings",
     .text = "Dragging in the Settings window no longer selects its text, "
             "as in the sidebar.",
     .icon = "sparkles"},
    {.release = "0.6.2", .kind = Kind::kBetter, .issues = "272",
     .title = "Certificates and proxy, from Privacy",
     .text = "Privacy in Settings now leads to your certificates and to your "
             "desktop's proxy settings.",
     .icon = "shield"},
    {.release = "0.6.2", .kind = Kind::kBetter, .issues = "272",
     .title = "Import from another browser",
     .text = "Bring bookmarks, history and more from Firefox or another "
             "browser on this computer, or from a bookmarks file. In Settings, "
             "under Your data.",
     .icon = "sparkles"},
    {.release = "0.6.2", .kind = Kind::kBetter, .issues = "272",
     .title = "Addresses, in Settings",
     .text = "A new Autofill group: add, edit and remove the addresses Loafer "
             "fills into forms, and find your saved passwords.",
     .icon = "sparkles"},
    {.release = "0.6.2", .kind = Kind::kNew, .issues = "272",
     .title = "Site searches of your own",
     .text = "In Settings > Search, the search engines and the site searches "
             "are two lists now. Add your own site search with its letters: "
             "type them in the command bar, press Tab, and search that site.",
     .icon = "globe"},
    {.release = "0.6.2", .kind = Kind::kBetter, .issues = "272",
     .title = "Clear browsing data, in Settings",
     .text = "Pick a time range and what to clear, with how much of each "
             "there is, right in Loafer's Settings window.",
     .icon = "sparkles"},
    {.release = "0.5.0", .kind = Kind::kNew, .issues = "279",
     .title = "What's new, after each update",
     .text = "When Loafer updates, a card in the sidebar says so for a few "
             "minutes. Open it to see what changed, like this. ⋯ > Help > What's "
             "new shows it again.",
     .icon = "sparkles"},
    {.release = "0.5.0", .kind = Kind::kFixed, .issues = "280",
     .title = "No more \"Chrome was updated\"",
     .text = "Chromium's own pop-up after its updates is gone. What's new says "
             "it instead.",
     .icon = "shield"},
    {.release = "0.5.0", .kind = Kind::kNew, .issues = "278",
     .title = "A loading line",
     .text = "While a page loads, a small line glows in the space above it, "
             "even with the sidebar hidden.",
     .icon = "zap"},
    {.release = "0.5.0", .kind = Kind::kBetter, .issues = "271",
     .title = "From site controls to the site's settings",
     .text = "\"All permissions and site settings\" opens that site's own page "
             "in Loafer's Settings.",
     .icon = "globe"},
    {.release = "0.5.0", .kind = Kind::kNew, .issues = "271",
     .title = "Site settings, in Settings",
     .text = "Every permission in one place: what sites may use, the sites you "
             "allowed or blocked, and a page for each site with what it "
             "stores. Zoom per site, PDFs and email links too.",
     .icon = "globe"},
    {.release = "0.5.0", .kind = Kind::kBetter, .issues = "276",
     .title = "The colour of new windows",
     .text = "A tab dragged out of the sidebar opens in a colour you now pick "
             "with the same editor as your spaces, right in Settings.",
     .icon = "palette"},
    {.release = "0.5.0", .kind = Kind::kNew, .issues = "270",
     .title = "Languages, spell check and text size",
     .text = "Choose the languages sites see and spell check in each, with "
             "words of your own. Dictionaries come from your system. Look and "
             "feel adds text size, fonts and page zoom.",
     .icon = "book-open"},
    {.release = "0.5.0", .kind = Kind::kNew, .issues = "269",
     .title = "More settings, in Loafer's own window",
     .text = "Secure connections, Do Not Track, preloading pages, the graphics "
             "card, light or dark pages, accessibility, the default browser "
             "and resetting settings, without Chromium's pages.",
     .icon = "star"},
    {.release = "0.5.0", .kind = Kind::kFixed, .issues = "",
     .title = "Searching settings",
     .text = "Search no longer brings back rows a group had hidden.",
     .icon = "star"},
    {.release = "0.5.0", .kind = Kind::kNew, .issues = "268",
     .title = "Pop-up windows in Loafer's look",
     .text = "Windows a site opens take the colours of the space they came "
             "from, with rounded corners, a slim bar and a button to open them "
             "as a tab.",
     .icon = "sparkles"},
    {.release = "0.5.0", .kind = Kind::kBetter, .issues = "266",
     .title = "No Google links in autofill settings",
     .text = "The Google Wallet and Google Account links are gone from the "
             "autofill pages.",
     .icon = "shield"},
};

// "0.8.96" is {0, 8, 96}; a build after a Release, "1.0.1+47" (LOAF-418),
// {1, 0, 1, 47}: after 1.0.1 and before 1.0.2, as the vectors compare.
std::vector<int> Parse(const std::string& version) {
  std::vector<int> parts;
  for (const auto& piece : base::SplitStringPiece(
           version, ".+", base::TRIM_WHITESPACE, base::SPLIT_WANT_NONEMPTY)) {
    int n = 0;
    base::StringToInt(piece, &n);
    parts.push_back(n);
  }
  return parts;
}

std::string ChromiumVersion() {
  return std::string(version_info::GetVersionNumber());
}

int Major(const std::string& version) {
  const std::vector<int> parts = Parse(version);
  return parts.empty() ? 0 : parts[0];
}

std::string ChromiumLine(const std::string& last, const std::string& now) {
  if (last.empty() || last == now) {
    return std::string();
  }
  if (Major(last) != Major(now)) {
    return "Now on Chromium " + base::NumberToString(Major(now)) +
           ": the newest web features and security fixes.";
  }
  return "Chromium's latest security fixes (" + now + ").";
}

// When a note counts: its Release, or this build while it's unreleased.
std::vector<int> When(const Note& note, const std::vector<int>& now) {
  return *note.release ? Parse(note.release) : now;
}

Update& Taken() {
  static base::NoDestructor<Update> update;
  return *update;
}
bool g_taken = false;

}  // namespace

bool NamesSetting(const std::string& key) {
  for (const Note& note : kNotes) {
    if (*note.setting && key == note.setting) {
      return true;
    }
  }
  return false;
}

Update::Update() = default;
Update::Update(const Update&) = default;
Update& Update::operator=(const Update&) = default;
Update::~Update() = default;

bool Update::SpansReleases() const {
  for (const Note& note : notes) {
    if (ReleaseOf(note, version) != ReleaseOf(notes.front(), version)) {
      return true;
    }
  }
  return false;
}

std::string ReleaseOf(const Note& note, const std::string& version) {
  return *note.release ? std::string(note.release) : version;
}

void RegisterLocalStatePrefs(PrefRegistrySimple* registry) {
  registry->RegisterStringPref(kLastVersionPref, std::string());
  registry->RegisterStringPref(kLastChromiumPref, std::string());
  registry->RegisterStringPref(kFromVersionPref, std::string());
}

std::string ShortVersion() {
  const std::string full = base::UTF16ToUTF8(kLoaferVersion);
  return full.substr(0, full.find(' '));
}

const Update& TakeUpdate(bool new_profile) {
  Update& update = Taken();
  if (g_taken) {
    return update;
  }
  g_taken = true;
  update.version = ShortVersion();
  const base::CommandLine& cl = *base::CommandLine::ForCurrentProcess();
  if (cl.HasSwitch("remote-debugging-port") &&
      !cl.HasSwitch("loafer-whats-new")) {
    return update;
  }
  PrefService* local_state = g_browser_process->local_state();
  if (!local_state) {
    return update;
  }
  const std::string last = local_state->GetString(kLastVersionPref);
  const std::string last_chromium = local_state->GetString(kLastChromiumPref);
  const std::string chromium = ChromiumVersion();
  local_state->SetString(kLastVersionPref, update.version);
  local_state->SetString(kLastChromiumPref, chromium);
  if (last.empty() && new_profile) {
    local_state->ClearPref(kFromVersionPref);
    return update;  // a first run: the quick start is its welcome
  }
  // Where this update came from, kept until the next (LOAF-558): the menu's
  // What's new shows everything since, as the card's pages did.
  if (last != update.version) {
    local_state->SetString(kFromVersionPref, last);
    update.from = last;
  }
  // From before What's new kept a version (LOAF-279): this minor version's
  // notes, once -- its .0 included. "After 0.5.0" left out every note of the
  // 0.5.0 Release, the first launch of it showed no card (2026-10-16).
  const std::vector<int> now = Parse(update.version);
  std::vector<int> from = Parse(last);
  bool from_included = false;
  if (last.empty() && now.size() >= 2) {
    from = {now[0], now[1], 0};
    from_included = true;
  }
  for (const Note& note : kNotes) {
    const std::vector<int> v = When(note, now);
    if ((from_included ? v >= from : v > from) && v <= now) {
      update.notes.push_back(note);
    }
  }
  update.chromium_line = ChromiumLine(last_chromium, chromium);
  return update;
}

bool HasUpdate() {
  return g_taken && !Taken().empty();
}

bool HasSettings() {
  return HasUpdate() &&
         std::ranges::any_of(Taken().notes,
                             [](const Note& n) { return *n.setting != '\0'; });
}

Update CurrentNotes() {
  Update update;
  update.version = ShortVersion();
  const std::vector<int> now = Parse(update.version);
  // Since the version the last update came from (LOAF-558); nothing earlier
  // than the latest Release when there's none.
  PrefService* local_state = g_browser_process->local_state();
  update.from =
      local_state ? local_state->GetString(kFromVersionPref) : std::string();
  const std::vector<int> from = Parse(update.from);
  // The newest Release at or before this build -- so right after a version
  // bump the menu still has something to show -- and what's unreleased.
  std::vector<int> latest;
  for (const Note& note : kNotes) {
    const std::vector<int> v = Parse(note.release);
    if (*note.release && v <= now && v > latest) {
      latest = v;
    }
  }
  for (const Note& note : kNotes) {
    const std::vector<int> v = When(note, now);
    if (!*note.release || v == latest ||
        (!update.from.empty() && v > from && v <= now)) {
      update.notes.push_back(note);
    }
  }
  update.chromium_line = "Built on Chromium " + ChromiumVersion() + ".";
  return update;
}

std::vector<Note> AllNotes() {
  const std::vector<int> now = Parse(ShortVersion());
  std::vector<Note> notes;
  for (const Note& note : kNotes) {
    if (When(note, now) <= now) {
      notes.push_back(note);
    }
  }
  return notes;
}

}  // namespace loafer::whats_new
