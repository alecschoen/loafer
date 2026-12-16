// Loafer (LOAF-270): spell-check dictionaries the way Arch's Firefox gets
// them -- American English shipped with the browser, every other language
// from the system's Hunspell dictionaries (pacman's hunspell-* packages,
// /usr/share/hunspell). Chromium downloads its .bdic files from Google's
// servers; ungoogled blocks that download, so without this spell check had
// no dictionary at all.
#ifndef CHROME_BROWSER_SPELLCHECKER_LOAFER_SYSTEM_DICTIONARIES_H_
#define CHROME_BROWSER_SPELLCHECKER_LOAFER_SYSTEM_DICTIONARIES_H_

namespace base {
class FilePath;
}

namespace loafer {

// Puts |bdic_path| -- the file Chromium is about to open, as
// spellcheck::GetVersionedFileName names it, e.g. nl-NL-3-0.bdic -- in
// place first: converted from the system's .dic and .aff for that language
// when they exist and are newer than it, else copied from the dictionaries
// shipped beside the browser if it isn't there. Blocking; on the
// spellchecker's own sequence. Leaves things as they are when neither has
// it, and Chromium then has no dictionary for that language, as before.
void EnsureSpellcheckDictionary(const base::FilePath& bdic_path);

}  // namespace loafer

#endif  // CHROME_BROWSER_SPELLCHECKER_LOAFER_SYSTEM_DICTIONARIES_H_
