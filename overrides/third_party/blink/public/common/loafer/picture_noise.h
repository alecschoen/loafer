// Harder to recognise (LOAF-629): the number each site's pictures are changed
// by, when a page reads one back.
//
// The browser makes a secret when Loafer starts, another for each profile and
// for each space with its own logins, and hands it to the page's process. The
// secret and the site in the address bar together make that site's number:
// the same for as long as Loafer runs, different on every other site, and
// different after a restart. Sites it is switched off for come as their
// numbers too, never by name, so a page's process can't read them as a list.
#ifndef THIRD_PARTY_BLINK_PUBLIC_COMMON_LOAFER_PICTURE_NOISE_H_
#define THIRD_PARTY_BLINK_PUBLIC_COMMON_LOAFER_PICTURE_NOISE_H_

#include <cstdint>
#include <optional>
#include <string_view>
#include <vector>

#include "third_party/blink/public/common/common_export.h"

namespace blink::loafer {

// |site| is a registrable domain, or the host when it has none.
BLINK_COMMON_EXPORT uint64_t PictureNoiseNumber(
    const std::vector<uint8_t>& secret,
    std::string_view site);

// For this whole process; an empty |secret| turns it off. Documents and
// workers take their number as they start, so a change is for the next ones.
BLINK_COMMON_EXPORT void SetPictureNoise(std::vector<uint8_t> secret,
                                         std::vector<uint64_t> sites_off);

// Nothing while it is off, or off for |site|. From any thread.
BLINK_COMMON_EXPORT std::optional<uint64_t> PictureNoiseFor(
    std::string_view site);

}  // namespace blink::loafer

#endif  // THIRD_PARTY_BLINK_PUBLIC_COMMON_LOAFER_PICTURE_NOISE_H_
