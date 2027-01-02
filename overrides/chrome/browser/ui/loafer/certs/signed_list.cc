#include "chrome/browser/ui/loafer/certs/signed_list.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <map>
#include <string_view>
#include <utility>

#include "base/base64.h"
#include "base/base64url.h"
#include "base/containers/span.h"
#include "base/json/json_reader.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/stringprintf.h"
#include "base/strings/utf_string_conversions.h"
#include "base/values.h"
#include "crypto/hash.h"
#include "net/cert/asn1_util.h"
#include "net/cert/x509_certificate.h"
#include "third_party/boringssl/src/include/openssl/bytestring.h"
#include "third_party/boringssl/src/include/openssl/ec_key.h"
#include "third_party/boringssl/src/include/openssl/ecdsa.h"
#include "third_party/boringssl/src/include/openssl/evp.h"
#include "third_party/boringssl/src/include/openssl/pki/verify.h"
#include "third_party/boringssl/src/pki/pem.h"

namespace loafer::certs {

namespace {

// Whom Mozilla's signature for these lists is from. Its root also signs
// Firefox's add-ons, so the name is asked too.
constexpr char kSigner[] = "onecrl.content-signature.mozilla.org";
constexpr char kLabel[] = "Content-Signature:";
constexpr size_t kSignatureBytes = 96;  // P-384, r and s.

// Far above what the list has ever been (18.6 MB in 52 files, 2026-12), far
// below what would fill a disk.
constexpr int64_t kMaxFileBytes = int64_t{64} * 1024 * 1024;
constexpr int64_t kMaxTotalBytes = int64_t{160} * 1024 * 1024;
constexpr size_t kMaxFiles = 400;

// JSON the one way Mozilla signs it: keys sorted, no spaces, everything
// outside ASCII as \uXXXX. False for a number it can't write back exactly.
bool WriteString(std::string_view text, std::string* out) {
  std::u16string wide;
  if (!base::UTF8ToUTF16(text.data(), text.size(), &wide)) {
    return false;
  }
  out->push_back('"');
  for (char16_t c : wide) {
    switch (c) {
      case '"': out->append("\\\""); break;
      case '\\': out->append("\\\\"); break;
      case '\b': out->append("\\b"); break;
      case '\f': out->append("\\f"); break;
      case '\n': out->append("\\n"); break;
      case '\r': out->append("\\r"); break;
      case '\t': out->append("\\t"); break;
      default:
        if (c >= 0x20 && c < 0x7f) {
          out->push_back(static_cast<char>(c));
        } else {
          base::StringAppendF(out, "\\u%04x", static_cast<unsigned>(c));
        }
    }
  }
  out->push_back('"');
  return true;
}

bool WriteCanonical(const base::Value& value, std::string* out);

bool WriteCanonical(const base::DictValue& dict, std::string* out) {
  // A DictValue is kept in its keys' byte order, which is the order wanted.
  out->push_back('{');
  bool first = true;
  for (const auto [key, value] : dict) {
    if (!std::exchange(first, false)) {
      out->push_back(',');
    }
    if (!WriteString(key, out)) {
      return false;
    }
    out->push_back(':');
    if (!WriteCanonical(value, out)) {
      return false;
    }
  }
  out->push_back('}');
  return true;
}

bool WriteCanonical(const base::Value& value, std::string* out) {
  switch (value.type()) {
    case base::Value::Type::NONE:
      out->append("null");
      return true;
    case base::Value::Type::BOOLEAN:
      out->append(value.GetBool() ? "true" : "false");
      return true;
    case base::Value::Type::INTEGER:
      out->append(base::NumberToString(value.GetInt()));
      return true;
    case base::Value::Type::DOUBLE: {
      // Times in ms: whole numbers too large for an int.
      const double number = value.GetDouble();
      if (std::abs(number) > 9007199254740991.0 ||
          std::trunc(number) != number) {
        return false;
      }
      out->append(base::NumberToString(static_cast<int64_t>(number)));
      return true;
    }
    case base::Value::Type::STRING:
      return WriteString(value.GetString(), out);
    case base::Value::Type::DICT:
      return WriteCanonical(value.GetDict(), out);
    case base::Value::Type::LIST: {
      out->push_back('[');
      bool first = true;
      for (const base::Value& item : value.GetList()) {
        if (!std::exchange(first, false)) {
          out->push_back(',');
        }
        if (!WriteCanonical(item, out)) {
          return false;
        }
      }
      out->push_back(']');
      return true;
    }
    case base::Value::Type::BINARY:
      return false;
  }
  return false;
}

// The signer's public key, if `pem` leads from it to Mozilla's root now; for a
// list kept from before, without `now`, if it did when the list was signed:
// its own time, or the signer's first day when Mozilla signed the list again
// with a newer certificate.
bssl::UniquePtr<EVP_PKEY> SignerKey(const std::string& pem,
                                    const std::string& root_sha256,
                                    std::optional<base::Time> now,
                                    base::Time listed) {
  std::vector<std::string> certs;
  bssl::PEMTokenizer tokens(pem, std::vector<std::string>{"CERTIFICATE"});
  while (tokens.GetNext()) {
    certs.push_back(tokens.data());
  }
  if (certs.size() < 2 || certs.size() > 6 ||
      base::ToLowerASCII(base::HexEncode(crypto::hash::Sha256(
          base::as_byte_span(certs.back())))) != root_sha256) {
    return nullptr;
  }
  const scoped_refptr<net::X509Certificate> leaf =
      net::X509Certificate::CreateFromBytes(base::as_byte_span(certs.front()));
  if (!leaf) {
    return nullptr;
  }

  std::string why;
  const std::unique_ptr<bssl::VerifyTrustStore> trust =
      bssl::VerifyTrustStore::FromDER(
          std::vector<std::string_view>{certs.back()}, &why);
  if (!trust) {
    return nullptr;
  }
  bssl::CertificateVerifyOptions options;
  options.key_purpose = bssl::CertificateVerifyOptions::KeyPurpose::ANY_EKU;
  options.leaf_cert = certs.front();
  for (size_t i = 1; i + 1 < certs.size(); ++i) {
    options.intermediates.push_back(certs[i]);
  }
  options.trust_store = trust.get();
  options.min_rsa_modulus_length = 2048;
  options.time =
      now.value_or(std::max(listed, leaf->valid_start())).ToTimeT();
  if (!bssl::CertificateVerify(options)) {
    return nullptr;
  }

  std::vector<std::string> names;
  if (!leaf->GetSubjectAltName(&names, nullptr) ||
      !std::ranges::contains(names, kSigner)) {
    return nullptr;
  }
  std::string_view spki;
  if (!net::asn1::ExtractSPKIFromDERCert(certs.front(), &spki)) {
    return nullptr;
  }
  const base::span<const uint8_t> bytes = base::as_byte_span(spki);
  CBS cbs;
  CBS_init(&cbs, bytes.data(), bytes.size());
  return bssl::UniquePtr<EVP_PKEY>(EVP_parse_public_key(&cbs));
}

bool SignatureIsRight(const std::string& signature,
                      const std::string& pem,
                      base::span<const uint8_t> digest,
                      const std::string& root_sha256,
                      std::optional<base::Time> now,
                      base::Time listed) {
  std::string raw;
  if (!base::Base64UrlDecode(
          signature, base::Base64UrlDecodePolicy::IGNORE_PADDING, &raw) ||
      raw.size() != kSignatureBytes) {
    return false;
  }
  const bssl::UniquePtr<EVP_PKEY> key = SignerKey(pem, root_sha256, now, listed);
  const EC_KEY* ec = key ? EVP_PKEY_get0_EC_KEY(key.get()) : nullptr;
  const base::span<const uint8_t> sig = base::as_byte_span(raw);
  return ec && ECDSA_verify_p1363(digest.data(), digest.size(), sig.data(),
                                  sig.size(), ec) == 1;
}

// The files of Firefox's "default" list, the one for everybody.
bool ReadFiles(const base::ListValue& records,
               std::vector<ListFile>* files,
               std::string* error) {
  int64_t total = 0;
  bool full = false;
  for (const base::Value& value : records) {
    const base::DictValue* record = value.GetIfDict();
    const std::string* channel =
        record ? record->FindString("channel") : nullptr;
    if (!channel || *channel != "default") {
      continue;
    }
    const base::DictValue* attachment = record->FindDict("attachment");
    const std::string* hash =
        attachment ? attachment->FindString("hash") : nullptr;
    const double size =
        attachment ? attachment->FindDouble("size").value_or(0) : 0;
    const std::optional<bool> incremental = record->FindBool("incremental");
    // The hash is also the file's name here: hex digits and nothing else.
    if (!hash || hash->size() != 64 || !incremental || size <= 0 ||
        size > kMaxFileBytes ||
        !std::ranges::all_of(*hash, [](char c) {
          return base::IsAsciiDigit(c) || (c >= 'a' && c <= 'f');
        })) {
      *error = "a file of the list isn't described as expected";
      return false;
    }
    files->push_back({*hash, static_cast<int64_t>(size), !*incremental});
    total += files->back().size;
    full |= files->back().full;
  }
  if (!full || files->size() > kMaxFiles || total > kMaxTotalBytes) {
    *error = full ? "the list is far too large" : "there is no full list";
    return false;
  }
  return true;
}

// What a signature was found right for.
struct Signed {
  int64_t timestamp = 0;
  base::ListValue records;
};

std::optional<Signed> ReadSigned(const std::string& json,
                                 const std::string& root_sha256,
                                 std::optional<base::Time> now,
                                 std::string* error) {
  std::optional<base::DictValue> bundle =
      base::JSONReader::ReadDict(json, base::JSON_PARSE_RFC);
  base::DictValue* changeset = bundle ? bundle->FindDict("changeset") : nullptr;
  const base::ListValue* chains = bundle ? bundle->FindList("chains") : nullptr;
  base::ListValue* changes =
      changeset ? changeset->FindList("changes") : nullptr;
  const base::ListValue* signatures =
      changeset ? changeset->FindListByDottedPath("metadata.signatures")
                : nullptr;
  const double timestamp =
      changeset ? changeset->FindDouble("timestamp").value_or(0) : 0;
  if (!chains || !changes || !signatures || timestamp <= 0 ||
      timestamp > 9007199254740991.0) {
    *error = "not the index expected";
    return std::nullopt;
  }

  // What Mozilla signs: the records by id, and when they last changed.
  std::map<std::string, const base::Value*> by_id;
  for (const base::Value& record : *changes) {
    const std::string* id =
        record.is_dict() ? record.GetDict().FindString("id") : nullptr;
    if (!id || !by_id.emplace(*id, &record).second) {
      *error = "a record without an id of its own";
      return std::nullopt;
    }
  }
  Signed out;
  out.timestamp = static_cast<int64_t>(timestamp);
  std::string text(kLabel);
  text.push_back('\0');
  text.append("{\"data\":[");
  bool first = true;
  for (const auto& [id, record] : by_id) {
    if (!std::exchange(first, false)) {
      text.push_back(',');
    }
    if (!WriteCanonical(*record, &text)) {
      *error = "a record that can't be read back";
      return std::nullopt;
    }
  }
  text.append("],\"last_modified\":\"" + base::NumberToString(out.timestamp) +
              "\"}");
  std::array<uint8_t, crypto::hash::kSha384Size> digest;
  crypto::hash::Hasher hasher(crypto::hash::kSha384);
  hasher.Update(text);
  hasher.Finish(digest);

  const base::Time listed =
      base::Time::FromMillisecondsSinceUnixEpoch(out.timestamp);
  bool right = false;
  for (size_t i = 0; i < signatures->size() && i < chains->size() && !right;
       ++i) {
    const base::DictValue* entry = (*signatures)[i].GetIfDict();
    const std::string* signature =
        entry ? entry->FindString("signature") : nullptr;
    const std::string* chain = (*chains)[i].GetIfString();
    right = signature && chain &&
            SignatureIsRight(*signature, *chain, digest, root_sha256, now,
                             listed);
  }
  if (!right) {
    *error = "not signed by Mozilla";
    return std::nullopt;
  }
  out.records = std::move(*changes);
  return out;
}

// A record's `name` and `what`, decoded, into `entries`. False if it has them
// but they can't be.
bool ReadEntry(const base::DictValue& record,
               std::string_view name,
               std::string_view what,
               std::vector<crlite::OneCrl::Entry>* entries) {
  const std::string* name64 = record.FindString(name);
  const std::string* what64 = record.FindString(what);
  if (!name64 || !what64 || name64->empty() || what64->empty()) {
    return true;
  }
  crlite::OneCrl::Entry entry;
  if (!base::Base64Decode(*name64, &entry.first) ||
      !base::Base64Decode(*what64, &entry.second)) {
    return false;
  }
  entries->push_back(std::move(entry));
  return true;
}

}  // namespace

std::optional<SignedList> ReadSignedList(const std::string& json,
                                         const std::string& root_sha256,
                                         std::optional<base::Time> now,
                                         std::string* error) {
  const std::optional<Signed> read = ReadSigned(json, root_sha256, now, error);
  SignedList list;
  if (!read || !ReadFiles(read->records, &list.files, error)) {
    return std::nullopt;
  }
  list.timestamp = read->timestamp;
  return list;
}

std::optional<SignedOneCrl> ReadSignedOneCrl(const std::string& json,
                                             const std::string& root_sha256,
                                             std::optional<base::Time> now,
                                             std::string* error) {
  const std::optional<Signed> read = ReadSigned(json, root_sha256, now, error);
  if (!read) {
    return std::nullopt;
  }
  // As in Firefox, "enabled" isn't asked: most records say false, from when it
  // meant something else, and Firefox refuses those all the same. Nor does a
  // record of another kind, which Firefox passes over, spoil the rest.
  std::vector<crlite::OneCrl::Entry> serials, keys;
  for (const base::Value& record : read->records) {
    if (!ReadEntry(record.GetDict(), "issuerName", "serialNumber", &serials) ||
        !ReadEntry(record.GetDict(), "subject", "pubKeyHash", &keys)) {
      *error = "a record that can't be decoded";
      return std::nullopt;
    }
  }
  if (serials.empty() && keys.empty()) {
    *error = "there are no records";
    return std::nullopt;
  }
  return SignedOneCrl{read->timestamp,
                      base::MakeRefCounted<crlite::OneCrl>(std::move(serials),
                                                           std::move(keys))};
}

}  // namespace loafer::certs
