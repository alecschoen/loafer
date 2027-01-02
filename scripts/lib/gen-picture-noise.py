#!/usr/bin/env python3
"""Harder to recognise (LOAF-629): what a page reads back of a picture it drew
is changed a little, by a number of its site's own. This wires it in.

  gen-picture-noise.py <chromium work tree>

Chromium has a place on every document and worker for the number
(CanvasNoiseToken), but in 159 nothing sets or reads it. The change itself is
Loafer's (loafer_picture_noise.h says why not Chromium's). Loafer's own files are
blink/common/loafer/picture_noise.*, core/canvas_interventions/
loafer_picture_noise.* and chrome/browser/ui/loafer/shell/recognise.* (its
sources join chrome/browser in gen-shell.py). This adds:

  - the browser telling each page's process, beside Chromium's own settings
    for it (renderer_configuration.mojom, RendererUpdater,
    ChromeRenderThreadObserver);
  - the number, as a document or a worker starts;
  - the four places a page reads a picture back: getImageData, toDataURL,
    toBlob and convertToBlob, and WebGL's readPixels -- of what WebGL shows
    only: a site counts with its own hidden buffers, and picks what is under
    the pointer from them, so those must stay exact.

Every edit is anchored; a missing anchor is an error, not a silent skip.
"""
import sys


def edit(path, old, new, what, count=1):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != count:
        sys.exit("error: anchor for %s found %d times in %s (want %d)"
                 % (what, src.count(old), path, count))
    open(path, "w", encoding="utf-8").write(src.replace(old, new))
    print("   %s: done" % what)


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-picture-noise.py <chromium_src_root>")
    root = sys.argv[1]
    blink = root + "/third_party/blink"
    core = blink + "/renderer/core"
    noise = ('#include "third_party/blink/renderer/core/canvas_interventions/'
             'loafer_picture_noise.h"\n')

    # 1. The files.
    edit(blink + "/public/common/BUILD.gn",
         '    "frame/delegated_capability_request_token.h",\n',
         '    "frame/delegated_capability_request_token.h",\n'
         '    "loafer/picture_noise.h",\n',
         "blink public common BUILD.gn: picture_noise.h")
    edit(blink + "/common/BUILD.gn",
         '    "fenced_frame/fenced_frame_utils.cc",\n',
         '    "fenced_frame/fenced_frame_utils.cc",\n'
         '    "loafer/picture_noise.cc",\n',
         "blink common BUILD.gn: picture_noise.cc")
    edit(blink + "/common/BUILD.gn",
         '    "//build:chromecast_buildflags",\n    "//media",\n',
         '    "//build:chromecast_buildflags",\n    "//crypto",\n'
         '    "//media",\n',
         "blink common BUILD.gn: crypto")
    edit(core + "/canvas_interventions/build.gni",
         'blink_core_sources_canvas_interventions = [\n',
         'blink_core_sources_canvas_interventions = [\n'
         '  "loafer_picture_noise.cc",\n'
         '  "loafer_picture_noise.h",\n',
         "canvas_interventions build.gni: loafer_picture_noise")

    # 2. The message, beside Chromium's own.
    mojom = root + "/chrome/common/renderer_configuration.mojom"
    edit(mojom,
         "// Event triggering release of blocked requests.\n",
         "// Loafer (LOAF-629): what a page reads back of a picture it drew is\n"
         "// changed by a number made of |secret| and its site. |sites_off|:\n"
         "// the numbers of the sites it is off for.\n"
         "struct PictureNoise {\n"
         "  array<uint8> secret;\n"
         "  array<uint64> sites_off;\n"
         "};\n\n"
         "// Event triggering release of blocked requests.\n",
         "renderer_configuration.mojom: PictureNoise")
    edit(mojom,
         "  SetConfigurationOnProcessLockUpdate(StaticParams params);\n",
         "  SetConfigurationOnProcessLockUpdate(StaticParams params);\n\n"
         "  // Loafer (LOAF-629): for the documents and workers started after\n"
         "  // it; null turns it off.\n"
         "  SetPictureNoise(PictureNoise? noise);\n",
         "renderer_configuration.mojom: SetPictureNoise")

    # 3. The browser's end: as a process starts, and as the setting changes.
    updater = root + "/chrome/browser/profiles/renderer_updater.cc"
    edit(updater,
         '#if BUILDFLAG(IS_CHROMEOS)\n'
         '#include "chrome/browser/ash/login/signin/'
         'merge_session_throttling_utils.h"\n',
         '#if !BUILDFLAG(IS_ANDROID)\n'
         '#include "chrome/browser/ui/loafer/shell/recognise.h"'
         '  // nogncheck\n'
         '#endif\n\n'
         '#if BUILDFLAG(IS_CHROMEOS)\n'
         '#include "chrome/browser/ash/login/signin/'
         'merge_session_throttling_utils.h"\n',
         "renderer_updater.cc: include")
    edit(updater,
         "  pref_change_registrar_.Init(pref_service);\n",
         "  pref_change_registrar_.Init(pref_service);\n"
         "#if !BUILDFLAG(IS_ANDROID)\n"
         "  // Loafer: harder to recognise (LOAF-629).\n"
         "  loafer::recognise::AddPrefs(\n"
         "      &pref_change_registrar_,\n"
         "      base::BindRepeating(&RendererUpdater::UpdateAllRenderers,\n"
         "                          base::Unretained(this)));\n"
         "#endif\n",
         "renderer_updater.cc: the prefs")
    edit(updater,
         "  renderer_configuration->SetConfiguration("
         "CreateRendererDynamicParams());\n",
         "  renderer_configuration->SetConfiguration("
         "CreateRendererDynamicParams());\n"
         "#if !BUILDFLAG(IS_ANDROID)\n"
         "  renderer_configuration->SetPictureNoise(\n"
         "      loafer::recognise::NoiseFor(profile_, render_process_host));\n"
         "#endif\n",
         "renderer_updater.cc: a new process")
    edit(updater,
         "    renderer_configuration.second->SetConfiguration("
         "dynamic_params.Clone());\n",
         "    renderer_configuration.second->SetConfiguration("
         "dynamic_params.Clone());\n"
         "#if !BUILDFLAG(IS_ANDROID)\n"
         "    renderer_configuration.second->SetPictureNoise(\n"
         "        loafer::recognise::NoiseFor(profile_, "
         "render_process_host));\n"
         "#endif\n",
         "renderer_updater.cc: every process")

    # 4. The page's end.
    observer = root + "/chrome/renderer/chrome_render_thread_observer"
    edit(observer + ".h",
         "  void SetConfiguration(chrome::mojom::DynamicParamsPtr params) "
         "override;\n",
         "  void SetConfiguration(chrome::mojom::DynamicParamsPtr params) "
         "override;\n"
         "  void SetPictureNoise(chrome::mojom::PictureNoisePtr noise) "
         "override;\n",
         "chrome_render_thread_observer.h")
    edit(observer + ".cc",
         '#include "third_party/blink/public/common/features.h"\n',
         '#include "third_party/blink/public/common/features.h"\n'
         '#include "third_party/blink/public/common/loafer/'
         'picture_noise.h"\n',
         "chrome_render_thread_observer.cc: include")
    edit(observer + ".cc",
         "void ChromeRenderThreadObserver::SetConfigurationOnProcessLockUpdate("
         "\n",
         "// Loafer: harder to recognise (LOAF-629).\n"
         "void ChromeRenderThreadObserver::SetPictureNoise(\n"
         "    chrome::mojom::PictureNoisePtr noise) {\n"
         "  if (noise) {\n"
         "    blink::loafer::SetPictureNoise(std::move(noise->secret),\n"
         "                                   std::move(noise->sites_off));\n"
         "  } else {\n"
         "    blink::loafer::SetPictureNoise({}, {});\n"
         "  }\n"
         "}\n\n"
         "void ChromeRenderThreadObserver::SetConfigurationOnProcessLockUpdate("
         "\n",
         "chrome_render_thread_observer.cc: SetPictureNoise")

    # 5. The number, as a document or a worker starts.
    loader = core + "/loader/document_loader.cc"
    edit(loader,
         '#include "third_party/blink/renderer/core/css/style_engine.h"\n',
         noise +
         '#include "third_party/blink/renderer/core/css/style_engine.h"\n',
         "document_loader.cc: include")
    edit(loader,
         "  frame_->DomWindow()->SetCanvasNoiseToken(std::nullopt);\n",
         "  // Loafer: harder to recognise (LOAF-629).\n"
         "  frame_->DomWindow()->SetCanvasNoiseToken(\n"
         "      LoaferPictureNoiseForWindow(*frame_->DomWindow()));\n",
         "document_loader.cc: a document's number")
    worker = core + "/workers/worker_global_scope.cc"
    edit(worker,
         '#include "third_party/blink/renderer/core/clipboard/'
         'system_clipboard.h"\n',
         noise +
         '#include "third_party/blink/renderer/core/clipboard/'
         'system_clipboard.h"\n',
         "worker_global_scope.cc: include")
    edit(worker,
         "  GetSecurityContext().SetPermissionsPolicy(\n"
         "      std::move(creation_params->worker_permissions_policy));\n",
         "  GetSecurityContext().SetPermissionsPolicy(\n"
         "      std::move(creation_params->worker_permissions_policy));\n\n"
         "  // Loafer: harder to recognise (LOAF-629).\n"
         "  SetCanvasNoiseToken(LoaferPictureNoiseForWorker(\n"
         "      GetSecurityOrigin(), top_level_frame_security_origin_.get(),\n"
         "      web_worker_fetch_context()));\n",
         "worker_global_scope.cc: a worker's number")

    # 6. Read back: a canvas's pixels...
    canvas2d = (blink +
                "/renderer/modules/canvas/canvas2d/base_rendering_context_2d.cc")
    edit(canvas2d,
         '#include "third_party/blink/renderer/core/html/canvas/'
         'canvas_font_cache.h"\n',
         noise +
         '#include "third_party/blink/renderer/core/html/canvas/'
         'canvas_font_cache.h"\n',
         "base_rendering_context_2d.cc: include")
    edit(canvas2d,
         "      DCHECK(!bounds.intersect(SkIRect::MakeXYWH(sx, sy, sw, sh)));\n"
         "    }\n",
         "      DCHECK(!bounds.intersect(SkIRect::MakeXYWH(sx, sy, sw, sh)));\n"
         "    }\n"
         "    if (read_pixels_successful) {\n"
         "      // Loafer: harder to recognise (LOAF-629).\n"
         "      LoaferNoisePicture(GetTopExecutionContext(), "
         "image_data_pixmap);\n"
         "    }\n",
         "base_rendering_context_2d.cc: getImageData")
    # ... its file, at once or later...
    element = core + "/html/canvas/html_canvas_element.cc"
    edit(element,
         '#include "third_party/blink/renderer/core/css/css_font_selector.h"\n',
         noise +
         '#include "third_party/blink/renderer/core/css/css_font_selector.h"\n',
         "html_canvas_element.cc: include")
    edit(element,
         "  scoped_refptr<StaticBitmapImage> image_bitmap = "
         "Snapshot(source_buffer);\n",
         "  // Loafer: harder to recognise (LOAF-629).\n"
         "  scoped_refptr<StaticBitmapImage> image_bitmap = "
         "LoaferNoisedPicture(\n"
         "      GetExecutionContext(), Snapshot(source_buffer));\n",
         "html_canvas_element.cc: toDataURL")
    blob = core + "/html/canvas/canvas_async_blob_creator.cc"
    edit(blob,
         '#include "third_party/blink/renderer/core/html/canvas/'
         'canvas_async_blob_creator.h"\n',
         '#include "third_party/blink/renderer/core/html/canvas/'
         'canvas_async_blob_creator.h"\n\n' + noise,
         "canvas_async_blob_creator.cc: include")
    edit(blob,
         "  image_ = image->MakeUnaccelerated();\n",
         "  // Loafer: harder to recognise (LOAF-629).\n"
         "  image_ = LoaferNoisedPicture(context, "
         "image->MakeUnaccelerated());\n",
         "canvas_async_blob_creator.cc: toBlob, convertToBlob")
    # ... and WebGL's.
    webgl = (blink +
             "/renderer/modules/webgl/webgl_rendering_context_base.cc")
    edit(webgl,
         '#include "third_party/blink/renderer/core/html/canvas/'
         'html_canvas_element.h"\n',
         noise +
         '#include "third_party/blink/renderer/core/html/canvas/'
         'html_canvas_element.h"\n',
         "webgl_rendering_context_base.cc: include")
    edit(webgl,
         "    ContextGL()->ReadPixels(x, y, width, height, format, type, "
         "data);\n"
         "  }\n",
         "    ContextGL()->ReadPixels(x, y, width, height, format, type, "
         "data);\n"
         "  }\n"
         "  // Loafer: harder to recognise (LOAF-629). What it shows only: a\n"
         "  // site's hidden buffers hold its own numbers, not a picture.\n"
         "  if (!framebuffer && !buffer && format == GL_RGBA &&\n"
         "      type == GL_UNSIGNED_BYTE &&\n"
         "      Host()->GetTopExecutionContext()->CanvasNoiseToken()) {\n"
         "    const WebGLImageConversion::PixelStoreParams pack =\n"
         "        GetPackPixelStoreParams();\n"
         "    const size_t alignment = pack.alignment;\n"
         "    const size_t stride =\n"
         "        (static_cast<size_t>(pack.row_length ? pack.row_length : "
         "width) * 4 +\n"
         "         alignment - 1) /\n"
         "        alignment * alignment;\n"
         "    LoaferNoiseRows(Host()->GetTopExecutionContext(),\n"
         "                    UNSAFE_TODO(data + pack.skip_rows * stride +\n"
         "                                pack.skip_pixels * 4u),\n"
         "                    width, height, stride);\n"
         "  }\n",
         "webgl_rendering_context_base.cc: readPixels")


if __name__ == "__main__":
    main()
