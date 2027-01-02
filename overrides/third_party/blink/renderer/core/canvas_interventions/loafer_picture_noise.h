// Harder to recognise (LOAF-629): what a page reads back of a picture it drew
// -- a canvas's pixels, its file, WebGL's -- with some dots a little
// different, by its site's own number (public/common/loafer/picture_noise.h).
// The change is by at most 3 of 255 per colour, a flat area kept flat, and the
// same picture read twice the same both times.
//
// Not Chromium's own NoisePixels, which changes a dot by what is around it: a
// paint site reads its drawing and puts it back at every step, and each time
// every dot moved again, by up to 57 of 255 after fifty of them. Here a site
// has a rule of its own for which colour becomes which near one, and one that
// has been changed stays as it is.
//
// What is on the screen is never changed, nor anything while a context has no
// number, which is always so with the setting off.
#ifndef THIRD_PARTY_BLINK_RENDERER_CORE_CANVAS_INTERVENTIONS_LOAFER_PICTURE_NOISE_H_
#define THIRD_PARTY_BLINK_RENDERER_CORE_CANVAS_INTERVENTIONS_LOAFER_PICTURE_NOISE_H_

#include <cstddef>
#include <cstdint>
#include <optional>

#include "base/memory/scoped_refptr.h"
#include "third_party/blink/public/common/fingerprinting_protection/noise_token.h"
#include "third_party/blink/renderer/core/core_export.h"

class SkPixmap;

namespace blink {

class ExecutionContext;
class LocalDOMWindow;
class SecurityOrigin;
class StaticBitmapImage;
class WebWorkerFetchContext;

// A document's number: by the site in the address bar, so a frame from
// elsewhere has another one on every site it is in. Web pages only: an
// extension's own page, or one of Loafer's, has none.
std::optional<NoiseToken> LoaferPictureNoiseForWindow(LocalDOMWindow& window);

// A worker's: its page's. A shared or a service worker isn't told the address
// bar's site; from the site itself it is that one, and from elsewhere it gets
// a number of its own.
std::optional<NoiseToken> LoaferPictureNoiseForWorker(
    const SecurityOrigin* own,
    const SecurityOrigin* top,
    WebWorkerFetchContext* fetch_context);

// In place, whatever the pixels' format.
CORE_EXPORT void LoaferNoisePicture(const ExecutionContext* context,
                                    const SkPixmap& pixels);

// The same for a picture about to be made into a file: |image| itself while
// there is nothing to change.
CORE_EXPORT scoped_refptr<StaticBitmapImage> LoaferNoisedPicture(
    const ExecutionContext* context,
    scoped_refptr<StaticBitmapImage> image);

// WebGL's: |data| as readPixels wrote it, RGBA with 8 bits each, its rows
// |stride| bytes apart.
CORE_EXPORT void LoaferNoiseRows(const ExecutionContext* context,
                                 uint8_t* data,
                                 int width,
                                 int height,
                                 size_t stride);

}  // namespace blink

#endif  // THIRD_PARTY_BLINK_RENDERER_CORE_CANVAS_INTERVENTIONS_LOAFER_PICTURE_NOISE_H_
