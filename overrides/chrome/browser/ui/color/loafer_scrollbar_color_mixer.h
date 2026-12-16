// Loafer: web pages' default scrollbar thumb in the window's space colour
// (LOAF-104). Pages that style their own scrollbar -- ::-webkit-scrollbar or
// scrollbar-color -- keep theirs: Blink only falls back to these colours.
#ifndef CHROME_BROWSER_UI_COLOR_LOAFER_SCROLLBAR_COLOR_MIXER_H_
#define CHROME_BROWSER_UI_COLOR_LOAFER_SCROLLBAR_COLOR_MIXER_H_

#include "ui/color/color_provider_key.h"

namespace ui {
class ColorProvider;
}

// Added last in AddChromeColorMixers, after the theme's own mixers, so it
// has the final say on the scrollbar thumb.
void AddLoaferScrollbarColorMixer(ui::ColorProvider* provider,
                                  const ui::ColorProviderKey& key);

#endif  // CHROME_BROWSER_UI_COLOR_LOAFER_SCROLLBAR_COLOR_MIXER_H_
