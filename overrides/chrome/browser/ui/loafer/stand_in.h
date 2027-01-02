// The testing switches that name an address to fetch from
// (--loafer-update-url, --loafer-certs-url, --loafer-adblock-lists-url), and
// the keys that go with them, take one of this computer's own addresses and no
// other: http or https on 127.0.0.0/8, [::1] or localhost. In every build, so
// a check sees what a Release does. Any other is as if the switch wasn't there.
#ifndef CHROME_BROWSER_UI_LOAFER_STAND_IN_H_
#define CHROME_BROWSER_UI_LOAFER_STAND_IN_H_

#include <string>

namespace network {
class SimpleURLLoader;
}

namespace loafer {

// The address the switch |name| gives, ending in a slash; empty when it's not
// given or not this computer's.
std::string StandInAddress(const char* name);

// Whether |loader|'s answer may be used: with |name|'s address in use, only
// one that came from this computer, whatever it was redirected or mapped to.
bool MayUseAnswer(const char* name, const network::SimpleURLLoader* loader);

}  // namespace loafer

#endif  // CHROME_BROWSER_UI_LOAFER_STAND_IN_H_
