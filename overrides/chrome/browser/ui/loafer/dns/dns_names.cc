#include "chrome/browser/ui/loafer/dns/dns_names.h"

#include <algorithm>

#include "base/memory/raw_ptr.h"
#include "base/strings/string_util.h"
#include "base/values.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_contents_user_data.h"
#include "net/base/ip_address.h"
#include "net/base/net_errors.h"
#include "third_party/blink/public/mojom/loader/resource_load_info.mojom.h"
#include "url/gurl.h"

namespace loafer::dns_names {

namespace {

constexpr size_t kMaxNames = 1000;
constexpr size_t kMaxFailures = 20;

bool IsLabelChar(char c) {
  return base::IsAsciiAlpha(c) || base::IsAsciiDigit(c) || c == '-' || c == '_';
}

bool IsName(std::string_view s) {
  if (s.empty() || s.size() > 253 || s.front() == '.' || s.back() == '.' ||
      s.find("..") != std::string_view::npos) {
    return false;
  }
  if (!std::all_of(s.begin(), s.end(),
                   [](char c) { return IsLabelChar(c) || c == '.'; })) {
    return false;
  }
  net::IPAddress ip;
  return !ip.AssignFromIPLiteral(s);
}

bool SecureOnly(PrefService* local) {
  return local && local->FindPreference("dns_over_https.mode") &&
         local->GetString("dns_over_https.mode") == "secure";
}

// The names the page on screen couldn't find, while secure DNS was "Always".
class Failures : public content::WebContentsObserver,
                 public content::WebContentsUserData<Failures> {
 public:
  ~Failures() override = default;

  const std::vector<std::string>& names() const { return names_; }

 private:
  friend class content::WebContentsUserData<Failures>;
  Failures(content::WebContents* contents, PrefService* local)
      : content::WebContentsObserver(contents),
        content::WebContentsUserData<Failures>(*contents),
        local_(local) {}

  void Note(const GURL& url, int net_error) {
    if (net_error != net::ERR_NAME_NOT_RESOLVED || !url.has_host() ||
        names_.size() >= kMaxFailures || !SecureOnly(local_)) {
      return;
    }
    const std::string host = Normalize(url.host());
    if (!host.empty() && std::ranges::find(names_, host) == names_.end()) {
      names_.push_back(host);
    }
  }

  // content::WebContentsObserver:
  void PrimaryPageChanged(content::Page&) override { names_.clear(); }
  void DidFinishNavigation(content::NavigationHandle* handle) override {
    Note(handle->GetURL(), handle->GetNetErrorCode());
  }
  void ResourceLoadComplete(
      content::RenderFrameHost*,
      const content::GlobalRequestID&,
      const GURL&,
      const blink::mojom::ResourceLoadInfo& info) override {
    Note(info.final_url, info.net_error);
  }

  // Local State, which outlives every tab.
  const raw_ptr<PrefService> local_;
  std::vector<std::string> names_;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(Failures);

}  // namespace

std::string Normalize(std::string_view typed) {
  std::string s =
      base::ToLowerASCII(base::TrimWhitespaceASCII(typed, base::TRIM_ALL));
  while (!s.empty() && s.back() == '.') {
    s.pop_back();
  }
  if (s.starts_with("*.")) {
    // Everything under a name: "*.lan" is, "*." isn't.
    return IsName(s.substr(2)) ? s : std::string();
  }
  return IsName(s) ? s : std::string();
}

std::vector<std::string> Names(PrefService* local) {
  std::vector<std::string> out;
  if (!local || !local->FindPreference(kInsecureNamesPref)) {
    return out;
  }
  for (const base::Value& v : local->GetList(kInsecureNamesPref)) {
    if (v.is_string()) {
      out.push_back(v.GetString());
    }
  }
  return out;
}

bool Add(PrefService* local, std::string_view typed) {
  const std::string name = Normalize(typed);
  if (name.empty() || !local || !local->FindPreference(kInsecureNamesPref)) {
    return false;
  }
  ScopedListPrefUpdate list(local, kInsecureNamesPref);
  for (const base::Value& v : *list) {
    if (v.is_string() && v.GetString() == name) {
      return true;
    }
  }
  if (list->size() >= kMaxNames) {
    return false;
  }
  list->Append(name);
  return true;
}

void Remove(PrefService* local, const std::string& name) {
  if (!local || !local->FindPreference(kInsecureNamesPref)) {
    return;
  }
  ScopedListPrefUpdate(local, kInsecureNamesPref)
      ->EraseIf([&](const base::Value& v) {
        return v.is_string() && v.GetString() == name;
      });
}

bool Covers(const std::vector<std::string>& names, std::string_view host) {
  const std::string h = base::ToLowerASCII(host);
  return std::any_of(names.begin(), names.end(), [&](const std::string& n) {
    return n.starts_with("*.") ? h.ends_with(n.substr(1)) : h == n;
  });
}

void WatchFailures(content::WebContents* contents, PrefService* local) {
  if (contents && local) {
    Failures::CreateForWebContents(contents, local);
  }
}

std::vector<std::string> FailedNames(content::WebContents* contents,
                                     PrefService* local) {
  std::vector<std::string> out;
  const Failures* failures =
      contents ? Failures::FromWebContents(contents) : nullptr;
  if (!failures) {
    return out;
  }
  const std::vector<std::string> listed = Names(local);
  for (const std::string& name : failures->names()) {
    if (!Covers(listed, name)) {
      out.push_back(name);
    }
  }
  return out;
}

}  // namespace loafer::dns_names
