#include "third_party/blink/public/common/loafer/picture_noise.h"

#include <algorithm>
#include <array>
#include <utility>

#include "base/containers/span.h"
#include "base/no_destructor.h"
#include "base/numerics/byte_conversions.h"
#include "base/synchronization/lock.h"
#include "base/thread_annotations.h"
#include "crypto/hash.h"

namespace blink::loafer {

namespace {

struct State {
  base::Lock lock;
  std::vector<uint8_t> secret GUARDED_BY(lock);
  std::vector<uint64_t> sites_off GUARDED_BY(lock);
};

State& GetState() {
  static base::NoDestructor<State> state;
  return *state;
}

}  // namespace

uint64_t PictureNoiseNumber(const std::vector<uint8_t>& secret,
                            std::string_view site) {
  std::vector<uint8_t> input = secret;
  input.insert(input.end(), site.begin(), site.end());
  const std::array<uint8_t, crypto::hash::kSha256Size> hash =
      crypto::hash::Sha256(input);
  return base::U64FromLittleEndian(base::span(hash).first<8u>());
}

void SetPictureNoise(std::vector<uint8_t> secret,
                     std::vector<uint64_t> sites_off) {
  State& state = GetState();
  base::AutoLock lock(state.lock);
  state.secret = std::move(secret);
  state.sites_off = std::move(sites_off);
}

std::optional<uint64_t> PictureNoiseFor(std::string_view site) {
  State& state = GetState();
  base::AutoLock lock(state.lock);
  if (state.secret.empty()) {
    return std::nullopt;
  }
  const uint64_t number = PictureNoiseNumber(state.secret, site);
  if (std::ranges::find(state.sites_off, number) != state.sites_off.end()) {
    return std::nullopt;
  }
  return number;
}

}  // namespace blink::loafer
