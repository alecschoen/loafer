// Loafer (LOAF-669): the Settings window's own border on Windows. Loafer
// draws all of that window, but its border is Windows', as the main window's
// is: Windows resizes it by its edges, from just outside them too, snaps it
// to the screen's sides, and gives it its corners and its shadow.
#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SETTINGS_HOST_WIN_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SETTINGS_HOST_WIN_H_

#include "ui/views/widget/widget.h"

// For |widget|, before its Init with |params|. The window has to be opaque:
// Chromium takes the border from every translucent one, and Windows neither
// snaps nor resizes a window without it.
void UseWindowsBorder(views::Widget* widget, views::Widget::InitParams* params);

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SETTINGS_HOST_WIN_H_
