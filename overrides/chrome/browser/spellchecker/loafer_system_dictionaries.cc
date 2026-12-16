// Loafer (LOAF-270): spell-check dictionaries from the system. See the header.
#include "chrome/browser/spellchecker/loafer_system_dictionaries.h"

#include <optional>
#include <string>
#include <vector>

#include "base/base_paths.h"
#include "base/environment.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/logging.h"
#include "base/path_service.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "chrome/tools/convert_dict/aff_reader.h"
#include "chrome/tools/convert_dict/dic_reader.h"
#include "third_party/hunspell/google/bdict.h"
#include "third_party/hunspell/google/bdict_writer.h"

namespace loafer {

namespace {

// Where distributions put Hunspell dictionaries. LOAFER_HUNSPELL_DIR, if
// set, is looked at instead (the checks use it).
std::vector<base::FilePath> SystemDictionaryDirs() {
  std::unique_ptr<base::Environment> env = base::Environment::Create();
  if (std::optional<std::string> dir = env->GetVar("LOAFER_HUNSPELL_DIR")) {
    return {base::FilePath::FromUTF8Unsafe(*dir)};
  }
  return {base::FilePath(FILE_PATH_LITERAL("/usr/share/hunspell")),
          base::FilePath(FILE_PATH_LITERAL("/usr/share/myspell/dicts")),
          base::FilePath(FILE_PATH_LITERAL("/usr/share/myspell"))};
}

// "nl-NL-3-0.bdic" -> "nl_NL"; "en-GB-oxendict-10-2.bdic" ->
// "en_GB-oxendict": the language tag before the two version numbers, its
// first hyphen an underscore, as Hunspell files are named.
std::string HunspellName(const base::FilePath& bdic_path) {
  std::vector<std::string> parts =
      base::SplitString(bdic_path.BaseName().RemoveExtension().MaybeAsASCII(),
                        "-", base::KEEP_WHITESPACE, base::SPLIT_WANT_ALL);
  int major = 0, minor = 0;
  if (parts.size() < 3 || !base::StringToInt(parts[parts.size() - 1], &minor) ||
      !base::StringToInt(parts[parts.size() - 2], &major)) {
    return std::string();
  }
  parts.resize(parts.size() - 2);
  std::string name = parts[0];
  for (size_t i = 1; i < parts.size(); ++i) {
    name += (i == 1 ? "_" : "-") + parts[i];
  }
  return name;
}

base::Time ModifiedTime(const base::FilePath& path) {
  base::File::Info info;
  return base::GetFileInfo(path, &info) ? info.last_modified : base::Time();
}

// The system's .dic for |name|, with its .aff beside it.
std::optional<base::FilePath> FindSystemDic(const std::string& name) {
  for (const base::FilePath& dir : SystemDictionaryDirs()) {
    base::FilePath dic = dir.AppendASCII(name + ".dic");
    if (base::PathExists(dic) &&
        base::PathExists(dic.ReplaceExtension(FILE_PATH_LITERAL(".aff")))) {
      return dic;
    }
  }
  return std::nullopt;
}

// As Chromium's own convert_dict does it (chrome/tools/convert_dict), into
// a temporary file renamed over |out| once it checks out.
bool Convert(const base::FilePath& dic, const base::FilePath& out) {
  convert_dict::AffReader aff_reader(
      dic.ReplaceExtension(FILE_PATH_LITERAL(".aff")));
  if (!aff_reader.Read()) {
    LOG(WARNING) << "Loafer: can't read "
                 << dic.ReplaceExtension(FILE_PATH_LITERAL(".aff"));
    return false;
  }
  convert_dict::DicReader dic_reader(dic);
  if (!dic_reader.Read(&aff_reader)) {
    LOG(WARNING) << "Loafer: can't read " << dic;
    return false;
  }
  hunspell::BDictWriter writer;
  writer.SetComment(aff_reader.comments());
  writer.SetAffixRules(aff_reader.affix_rules());
  writer.SetAffixGroups(aff_reader.GetAffixGroups());
  writer.SetReplacements(aff_reader.replacements());
  writer.SetOtherCommands(aff_reader.other_commands());
  writer.SetWords(dic_reader.words());
  const std::string bdict = writer.GetBDict();
  if (!hunspell::BDict::Verify(base::as_byte_span(bdict))) {
    LOG(WARNING) << "Loafer: " << dic << " didn't convert";
    return false;
  }
  base::CreateDirectory(out.DirName());
  const base::FilePath tmp = out.AddExtension(FILE_PATH_LITERAL(".tmp"));
  if (!base::WriteFile(tmp, bdict) || !base::Move(tmp, out)) {
    base::DeleteFile(tmp);
    return false;
  }
  return true;
}

}  // namespace

void EnsureSpellcheckDictionary(const base::FilePath& bdic_path) {
  const std::string name = HunspellName(bdic_path);
  if (name.empty()) {
    return;
  }
  // The system's, converted, whenever it's newer than what's there: a
  // pacman update brings a new one in at the next start.
  if (std::optional<base::FilePath> dic = FindSystemDic(name)) {
    const base::Time source =
        std::max(ModifiedTime(*dic),
                 ModifiedTime(dic->ReplaceExtension(FILE_PATH_LITERAL(".aff"))));
    if (!base::PathExists(bdic_path) || ModifiedTime(bdic_path) < source) {
      if (Convert(*dic, bdic_path)) {
        return;
      }
    } else {
      return;
    }
  }
  if (base::PathExists(bdic_path)) {
    return;
  }
  // Else the one shipped beside the browser (American English).
  base::FilePath module_dir;
  if (base::PathService::Get(base::DIR_MODULE, &module_dir)) {
    const base::FilePath shipped =
        module_dir.AppendASCII("dictionaries").Append(bdic_path.BaseName());
    if (base::PathExists(shipped)) {
      base::CreateDirectory(bdic_path.DirName());
      base::CopyFile(shipped, bdic_path);
    }
  }
}

}  // namespace loafer
