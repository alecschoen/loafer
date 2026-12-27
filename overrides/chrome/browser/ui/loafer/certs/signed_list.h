// Mozilla's signed index of its list of cancelled certificates (LOAF-614):
// which files make up the list, each with its size and SHA-256. Mozilla signs
// it; whoever passes it on, GitHub or anyone, can't change a letter of it.

#ifndef CHROME_BROWSER_UI_LOAFER_CERTS_SIGNED_LIST_H_
#define CHROME_BROWSER_UI_LOAFER_CERTS_SIGNED_LIST_H_

#include <stdint.h>

#include <optional>
#include <string>
#include <vector>

#include "base/time/time.h"

namespace loafer::certs {

// One file of the list. Kept and fetched under its hash.
struct ListFile {
  std::string sha256;  // 64 lower-case hex digits, nothing else.
  int64_t size = 0;
  bool full = false;  // The whole list; the others are what came after it.
};

struct SignedList {
  // When Mozilla last changed the index, in ms since the epoch: newer is
  // larger.
  int64_t timestamp = 0;
  std::vector<ListFile> files;
};

// Reads `json`, {"changeset": <Mozilla's, as served>, "chains": [<PEM>, ...]},
// one chain for each of the changeset's signatures in their order. Null, with
// what was wrong in `error`, unless one of the signatures is right: by
// Mozilla's signer for this list, under its root (`root_sha256`, hex), the
// chain valid at `now`. Without `now`, at the index's own time: for one
// already checked and kept, whose signer may since have expired.
std::optional<SignedList> ReadSignedList(const std::string& json,
                                         const std::string& root_sha256,
                                         std::optional<base::Time> now,
                                         std::string* error);

}  // namespace loafer::certs

#endif  // CHROME_BROWSER_UI_LOAFER_CERTS_SIGNED_LIST_H_
