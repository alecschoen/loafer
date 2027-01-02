#include "third_party/blink/renderer/core/canvas_interventions/loafer_picture_noise.h"

#include <algorithm>
#include <array>
#include <string>
#include <utility>

#include "base/compiler_specific.h"
#include "base/containers/span.h"
#include "base/numerics/checked_math.h"
#include "base/unguessable_token.h"
#include "third_party/blink/public/common/loafer/picture_noise.h"
#include "third_party/blink/public/platform/web_worker_fetch_context.h"
#include "third_party/blink/renderer/core/execution_context/execution_context.h"
#include "third_party/blink/renderer/core/frame/local_dom_window.h"
#include "third_party/blink/renderer/core/frame/local_frame.h"
#include "third_party/blink/renderer/core/page/frame_tree.h"
#include "third_party/blink/renderer/platform/graphics/unaccelerated_static_bitmap_image.h"
#include "third_party/blink/renderer/platform/weborigin/security_origin.h"
#include "third_party/blink/renderer/platform/wtf/vector.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "third_party/skia/include/core/SkImage.h"
#include "third_party/skia/include/core/SkPixmap.h"

namespace blink {

namespace {

constexpr size_t kChannels = 4;

// A sandboxed frame's origin says nothing; the one it was made from does.
const SecurityOrigin* Real(const SecurityOrigin* origin) {
  return origin ? origin->GetOriginOrPrecursorOriginIfOpaque() : nullptr;
}

bool IsWeb(const SecurityOrigin* origin) {
  return origin &&
         (origin->Protocol() == "https" || origin->Protocol() == "http");
}

// As the browser names it (loafer/shell/recognise.cc).
std::string SiteOf(const SecurityOrigin& origin) {
  const String domain = origin.RegistrableDomain();
  return (domain.empty() ? String(origin.Host()) : domain).Utf8();
}

std::optional<NoiseToken> TokenFor(const std::string& site) {
  const std::optional<uint64_t> number = loafer::PictureNoiseFor(site);
  return number ? std::optional<NoiseToken>(NoiseToken(*number))
                : std::nullopt;
}

// Which value becomes which, by the site's number: 1 to 254 in runs of two to
// four, their lengths random, each run becoming one value of its own. So it
// is never off by more than 3, what is changed already is kept, and what told
// two values in a run apart is gone. None and all stay exact: a solid dot
// stays solid, an empty one empty, and white white.
class Rule {
 public:
  explicit Rule(NoiseToken token) : number_(token.Value()) {}

  // Green's goes by what red became, and blue's by both: as those don't change
  // a second time, neither does the choice.
  void Change(base::span<uint8_t, kChannels> dot) {
    dot[0] = Table(0)[dot[0]];
    dot[1] = Table(1 + dot[0] % kEach)[dot[1]];
    dot[2] = Table(1 + kEach + (dot[0] * 5 + dot[1]) % kEach)[dot[2]];
    dot[3] = Table(1 + 2 * kEach)[dot[3]];
  }

 private:
  static constexpr size_t kEach = 16;
  using Values = std::array<uint8_t, 256>;

  // Made when first asked for: a page may read a single dot at a time.
  const Values& Table(size_t which) {
    Values& values = tables_[which];
    if (values[255] == 255) {
      return values;
    }
    // splitmix64.
    uint64_t state = number_ + (which + 1) * 0xd1342543de82ef95u;
    auto below = [&state](int n) {
      uint64_t z = (state += 0x9e3779b97f4a7c15u);
      z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9u;
      z = (z ^ (z >> 27)) * 0x94d049bb133111ebu;
      return static_cast<int>((z ^ (z >> 31)) % n);
    };
    for (int from = 1; from < 255;) {
      const int length = std::min(2 + below(3), 255 - from);
      const uint8_t becomes = static_cast<uint8_t>(from + below(length));
      for (int i = 0; i < length; ++i) {
        values[from++] = becomes;
      }
    }
    values[255] = 255;
    return values;
  }

  const uint64_t number_;
  std::array<Values, 2 + 2 * kEach> tables_{};
};

// |pixels| RGBA, 8 bits, not premultiplied, rows without gaps.
void Noise(NoiseToken token, base::span<uint8_t> pixels) {
  Rule rule(token);
  while (!pixels.empty()) {
    rule.Change(pixels.take_first<kChannels>());
  }
}

// Whether its size can be counted.
bool Fits(int width, int height) {
  int bytes;
  return width > 0 && height > 0 &&
         base::CheckMul(width, height, static_cast<int>(kChannels))
             .AssignIfValid(&bytes);
}

void NoisePixmap(NoiseToken token, const SkPixmap& pixels) {
  const int width = pixels.width();
  const int height = pixels.height();
  if (!Fits(width, height)) {
    return;
  }
  const SkImageInfo eight =
      SkImageInfo::Make(width, height, kRGBA_8888_SkColorType,
                        kUnpremul_SkAlphaType, pixels.refColorSpace());
  Vector<uint8_t> before(
      static_cast<wtf_size_t>(eight.computeMinByteSize()));
  if (!pixels.readPixels(
          SkPixmap(eight, before.data(), eight.minRowBytes()))) {
    return;
  }
  Vector<uint8_t> after = before;
  Noise(token, base::span(after));
  if (pixels.colorType() == kRGBA_8888_SkColorType &&
      pixels.alphaType() != kPremul_SkAlphaType) {
    SkPixmap(eight.makeAlphaType(pixels.alphaType()), after.data(),
             eight.minRowBytes())
        .readPixels(pixels);
    return;
  }
  // More than 8 bits a colour, or premultiplied: only the difference is
  // added, so the picture keeps the rest of what it had.
  const SkImageInfo exact = eight.makeColorType(kRGBA_F32_SkColorType);
  Vector<float> values(before.size());
  const SkPixmap exact_pixels(exact, values.data(), exact.minRowBytes());
  if (!pixels.readPixels(exact_pixels)) {
    return;
  }
  for (wtf_size_t i = 0; i < values.size(); ++i) {
    values[i] += (static_cast<float>(after[i]) - before[i]) / 255.0f;
  }
  exact_pixels.readPixels(pixels);
}

}  // namespace

std::optional<NoiseToken> LoaferPictureNoiseForWindow(LocalDOMWindow& window) {
  LocalFrame* frame = window.GetFrame();
  if (!frame || !IsWeb(Real(window.GetSecurityOrigin()))) {
    return std::nullopt;
  }
  const SecurityOrigin* top =
      Real(frame->Tree().Top().GetSecurityContext()->GetSecurityOrigin());
  if (!IsWeb(top)) {
    return std::nullopt;
  }
  return TokenFor(SiteOf(*top));
}

std::optional<NoiseToken> LoaferPictureNoiseForWorker(
    const SecurityOrigin* own,
    const SecurityOrigin* top,
    WebWorkerFetchContext* fetch_context) {
  own = Real(own);
  if (!IsWeb(own)) {
    return std::nullopt;
  }
  if (top) {
    top = Real(top);
    return IsWeb(top) ? TokenFor(SiteOf(*top)) : std::nullopt;
  }
  if (fetch_context && !fetch_context->SiteForCookies().IsNull()) {
    return TokenFor(SiteOf(*own));
  }
  return TokenFor(base::UnguessableToken::Create().ToString());
}

void LoaferNoisePicture(const ExecutionContext* context,
                        const SkPixmap& pixels) {
  if (context && context->CanvasNoiseToken()) {
    NoisePixmap(*context->CanvasNoiseToken(), pixels);
  }
}

scoped_refptr<StaticBitmapImage> LoaferNoisedPicture(
    const ExecutionContext* context,
    scoped_refptr<StaticBitmapImage> image) {
  if (!image || !context || !context->CanvasNoiseToken()) {
    return image;
  }
  scoped_refptr<StaticBitmapImage> plain = image->MakeUnaccelerated();
  sk_sp<SkImage> from =
      plain ? plain->PaintImageForCurrentFrame().GetSwSkImage() : nullptr;
  // Nothing is handed out rather than the picture as it was.
  if (!from) {
    return nullptr;
  }
  // Not premultiplied, as getImageData reads it: the same picture is then
  // changed the same way, read as pixels or as a file.
  SkImageInfo info = from->imageInfo();
  if (info.alphaType() == kPremul_SkAlphaType) {
    info = info.makeAlphaType(kUnpremul_SkAlphaType);
  }
  if (info.bytesPerPixel() <= 4) {
    info = info.makeColorType(kRGBA_8888_SkColorType);
  }
  SkBitmap bitmap;
  if (!bitmap.tryAllocPixels(info) ||
      !from->readPixels(bitmap.pixmap(), 0, 0)) {
    return nullptr;
  }
  NoisePixmap(*context->CanvasNoiseToken(), bitmap.pixmap());
  bitmap.setImmutable();
  return UnacceleratedStaticBitmapImage::Create(
      bitmap.asImage(), plain->Orientation(), plain->GetHdrMetadata());
}

void LoaferNoiseRows(const ExecutionContext* context,
                     uint8_t* data,
                     int width,
                     int height,
                     size_t stride) {
  if (!context || !context->CanvasNoiseToken() || !data ||
      !Fits(width, height)) {
    return;
  }
  const size_t row = static_cast<size_t>(width) * kChannels;
  Vector<uint8_t> tight(static_cast<wtf_size_t>(row * height));
  // The rows lie within what readPixels just wrote.
  for (int y = 0; y < height; ++y) {
    base::span(tight).subspan(y * row, row).copy_from(
        UNSAFE_TODO(base::span(data + y * stride, row)));
  }
  Noise(*context->CanvasNoiseToken(), base::span(tight));
  for (int y = 0; y < height; ++y) {
    UNSAFE_TODO(base::span(data + y * stride, row))
        .copy_from(base::span(tight).subspan(y * row, row));
  }
}

}  // namespace blink
