#include "net/cert/loafer_crlite.h"

#include <array>
#include <optional>
#include <utility>

#include "base/containers/extend.h"
#include "base/containers/span.h"
#include "base/files/file_util.h"
#include "base/no_destructor.h"
#include "base/strings/string_view_util.h"
#include "base/synchronization/lock.h"
#include "base/thread_annotations.h"
#include "crypto/hash.h"
#include "net/cert/loafer_crlite.rs.h"
#include "net/cert/signed_certificate_timestamp.h"
#include "third_party/rust/cxx/v1/cxx.h"

namespace loafer::crlite {

namespace {

// The lists in use. Swapped on the UI thread, read on the verifiers' own.
struct InUse {
  base::Lock lock;
  scoped_refptr<const List> list GUARDED_BY(lock);
  scoped_refptr<const OneCrl> one_crl GUARDED_BY(lock);
};

InUse& GetInUse() {
  static base::NoDestructor<InUse> in_use;
  return *in_use;
}

}  // namespace

struct List::Reader {
  rust::Box<Filters> filters = new_filters();
};

List::List(std::unique_ptr<Reader> reader) : reader_(std::move(reader)) {}
List::~List() = default;

// static
scoped_refptr<List> List::Read(const std::vector<base::FilePath>& files,
                               std::string* error) {
  auto reader = std::make_unique<Reader>();
  for (const base::FilePath& path : files) {
    std::optional<std::vector<uint8_t>> data = base::ReadFileToBytes(path);
    if (!data) {
      *error = "can't read " + path.BaseName().AsUTF8Unsafe();
      return nullptr;
    }
    const rust::String wrong = reader->filters->add(
        rust::Slice<const uint8_t>(data->data(), data->size()));
    if (!wrong.empty()) {
      *error = path.BaseName().AsUTF8Unsafe() + ": " + std::string(wrong);
      return nullptr;
    }
  }
  if (files.empty()) {
    *error = "no files";
    return nullptr;
  }
  return base::WrapRefCounted(new List(std::move(reader)));
}

bool List::IsRevoked(
    const bssl::ParsedCertificate& cert,
    const bssl::ParsedCertificate& issuer,
    const net::SignedCertificateTimestampAndStatusList& scts) const {
  std::vector<uint8_t> log_ids;
  std::vector<uint64_t> timestamps;
  for (const auto& [sct, status] : scts) {
    // Only those inside the certificate, which its issuer signed: one sent
    // beside it could be anything the server likes. Whether the log's own
    // signature checks out isn't asked: Loafer may not know the log.
    if (sct->origin !=
            net::ct::SignedCertificateTimestamp::SCT_EMBEDDED ||
        sct->log_id.size() != crypto::hash::kSha256Size) {
      continue;
    }
    base::Extend(log_ids, base::as_byte_span(sct->log_id));
    timestamps.push_back(
        static_cast<uint64_t>(sct->timestamp.InMillisecondsSinceUnixEpoch()));
  }

  const std::array<uint8_t, 32> issuer_hash =
      crypto::hash::Sha256(issuer.tbs().spki_tlv);
  const base::span<const uint8_t> serial = cert.tbs().serial_number;
  crypto::hash::Hasher hasher(crypto::hash::kSha256);
  hasher.Update(issuer_hash);
  hasher.Update(serial);
  std::array<uint8_t, 32> key_hash;
  hasher.Finish(key_hash);

  return reader_->filters->check(
             issuer_hash,
             rust::Slice<const uint8_t>(serial.data(), serial.size()), key_hash,
             rust::Slice<const uint8_t>(log_ids.data(), log_ids.size()),
             rust::Slice<const uint64_t>(timestamps.data(),
                                         timestamps.size())) ==
         Answer::Revoked;
}

OneCrl::OneCrl(base::flat_set<Entry> serials, base::flat_set<Entry> keys)
    : serials_(std::move(serials)), keys_(std::move(keys)) {}
OneCrl::~OneCrl() = default;

bool OneCrl::Has(const bssl::ParsedCertificate& cert) const {
  const bssl::ParsedTbsCertificate& tbs = cert.tbs();
  const std::array<uint8_t, 32> key = crypto::hash::Sha256(tbs.spki_tlv);
  return serials_.contains(Entry(base::as_string_view(tbs.issuer_tlv),
                                 base::as_string_view(tbs.serial_number))) ||
         keys_.contains(Entry(base::as_string_view(tbs.subject_tlv),
                              base::as_string_view(key)));
}

void Use(scoped_refptr<const List> list) {
  InUse& in_use = GetInUse();
  {
    base::AutoLock lock(in_use.lock);
    in_use.list.swap(list);
  }
  // The old one, some 25 MB, goes here, outside the lock.
}

void UseOneCrl(scoped_refptr<const OneCrl> list) {
  InUse& in_use = GetInUse();
  base::AutoLock lock(in_use.lock);
  in_use.one_crl.swap(list);
}

bool HasList() {
  InUse& in_use = GetInUse();
  base::AutoLock lock(in_use.lock);
  return in_use.list || in_use.one_crl;
}

bool IsRevoked(const bssl::ParsedCertificate& cert,
               const bssl::ParsedCertificate& issuer,
               const net::SignedCertificateTimestampAndStatusList& scts) {
  InUse& in_use = GetInUse();
  scoped_refptr<const List> list;
  {
    base::AutoLock lock(in_use.lock);
    list = in_use.list;
  }
  return list && list->IsRevoked(cert, issuer, scts);
}

std::optional<size_t> FindOnOneCrl(const bssl::ParsedCertificateList& path) {
  InUse& in_use = GetInUse();
  scoped_refptr<const OneCrl> list;
  {
    base::AutoLock lock(in_use.lock);
    list = in_use.one_crl;
  }
  if (list) {
    for (size_t i = 0; i + 1 < path.size(); ++i) {
      if (list->Has(*path[i])) {
        return i;
      }
    }
  }
  return std::nullopt;
}

}  // namespace loafer::crlite
