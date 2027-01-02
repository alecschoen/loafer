// Mozilla's lists of cancelled certificates: CRLite (LOAF-614), asked for each
// site's certificate, and OneCRL (LOAF-676), nearly all authorities in between,
// asked for every certificate a site's leads through. On this computer. The
// browser process checks certificates and holds the lists;
// overrides/chrome/browser/ui/loafer/certs/ downloads them, checks them and
// hands them over here. With no list, nothing is ever cancelled and every call
// returns at once.

#ifndef NET_CERT_LOAFER_CRLITE_H_
#define NET_CERT_LOAFER_CRLITE_H_

#include <stddef.h>

#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/containers/flat_set.h"
#include "base/files/file_path.h"
#include "base/memory/ref_counted.h"
#include "net/base/net_export.h"
#include "net/cert/signed_certificate_timestamp_and_status.h"
#include "third_party/boringssl/src/pki/parsed_certificate.h"

namespace loafer::crlite {

// A whole list, the full file and its daily parts. Never changed once read,
// so any thread may ask it.
class NET_EXPORT List : public base::RefCountedThreadSafe<List> {
 public:
  // Reads every file with Mozilla's own reader; blocks. Null, with what was
  // wrong in `error`, unless all of them can be read: half a list would call
  // a cancelled certificate good.
  static scoped_refptr<List> Read(const std::vector<base::FilePath>& files,
                                  std::string* error);

  List(const List&) = delete;
  List& operator=(const List&) = delete;

  bool IsRevoked(const bssl::ParsedCertificate& cert,
                 const bssl::ParsedCertificate& issuer,
                 const net::SignedCertificateTimestampAndStatusList& scts) const;

 private:
  friend class base::RefCountedThreadSafe<List>;
  struct Reader;
  explicit List(std::unique_ptr<Reader> reader);
  ~List();

  const std::unique_ptr<const Reader> reader_;
};

// OneCRL: some thousand certificates, each named. Never changed either.
class NET_EXPORT OneCrl : public base::RefCountedThreadSafe<OneCrl> {
 public:
  // A name as it is in the certificate (DER), and what goes with it.
  using Entry = std::pair<std::string, std::string>;

  // `serials`: an issuer and the serial number it gave. `keys`: a subject and
  // the SHA-256 of its public key (SPKI).
  OneCrl(base::flat_set<Entry> serials, base::flat_set<Entry> keys);

  OneCrl(const OneCrl&) = delete;
  OneCrl& operator=(const OneCrl&) = delete;

  bool Has(const bssl::ParsedCertificate& cert) const;

 private:
  friend class base::RefCountedThreadSafe<OneCrl>;
  ~OneCrl();

  const base::flat_set<Entry> serials_;
  const base::flat_set<Entry> keys_;
};

// The list every check asks from now on; null for none. Answers already given
// are kept by the verifiers: CertVerifierServiceFactory::LoaferListChanged()
// makes them ask again.
NET_EXPORT void Use(scoped_refptr<const List> list);
NET_EXPORT void UseOneCrl(scoped_refptr<const OneCrl> list);
// Whether there is either of them.
NET_EXPORT bool HasList();

// Whether the list in use says `cert`, issued by `issuer`, was cancelled.
// `scts` are the certificate's timestamps: by them the list knows which
// certificates it covers.
bool IsRevoked(const bssl::ParsedCertificate& cert,
               const bssl::ParsedCertificate& issuer,
               const net::SignedCertificateTimestampAndStatusList& scts);

// Which certificate of `path`, a site's first and its trust anchor last, is on
// the OneCRL in use. The anchor isn't asked about: who is trusted is the root
// store's to say.
std::optional<size_t> FindOnOneCrl(const bssl::ParsedCertificateList& path);

}  // namespace loafer::crlite

#endif  // NET_CERT_LOAFER_CRLITE_H_
