#!/usr/bin/env python3
"""uBlock Origin's resources for the ad blocker (LOAF-384), as one file
adblock-rust's use_resources reads: the scriptlets (gen-ubo-scriptlets.mjs's
output) and uBO's plain files from src/web_accessible_resources -- the stand-in
scripts some +js rules name (noeval, nofab, popads), and the empty images,
media and scripts $redirect rules swap in.

  gen-ubo-resources.py <uBlock source dir> <scriptlets.json> <out.json>

The plain files are read as data: their list, src/js/redirect-resources.js,
is a Map literal of names, aliases and data types, parsed here as text, so
nothing of uBO's runs. Output is GPLv3, as uBO is (third_party/ublock/).
"""
import base64
import json
import os
import re
import sys

# adblock-rust's MimeType names, by extension (MimeType::from_extension).
MIME = {
    "gif": "image/gif", "png": "image/png", "html": "text/html",
    "js": "application/javascript", "json": "application/json",
    "mp3": "audio/mp3", "mp4": "video/mp4", "css": "text/css",
    "txt": "text/plain", "xml": "text/xml",
}
TEXT = {"text/html", "application/javascript", "text/plain", "text/css",
        "application/json", "text/xml"}


def entries(index):
    """(name, aliases) for each `[ 'name', { alias: ..., data: ... } ]`."""
    for m in re.finditer(r"\[\s*'([^']+)'\s*,\s*\{(.*?)\}\s*\]", index, re.S):
        name, body = m.group(1), m.group(2)
        aliases = []
        a = re.search(r"alias\s*:\s*(\[[^\]]*\]|'[^']*')", body, re.S)
        if a:
            aliases = re.findall(r"'([^']+)'", a.group(1))
        yield name, aliases


def main():
    if len(sys.argv) != 4:
        sys.exit("usage: gen-ubo-resources.py <uBlock dir> <scriptlets.json> <out.json>")
    src, scriptlets_path, out = sys.argv[1:]
    resources = json.load(open(scriptlets_path, encoding="utf-8"))
    taken = {r["name"] for r in resources} | {a for r in resources for a in r.get("aliases", [])}
    index = open(os.path.join(src, "src", "js", "redirect-resources.js"), encoding="utf-8").read()
    files = 0
    for name, aliases in entries(index):
        if name in taken:
            continue
        path = os.path.join(src, "src", "web_accessible_resources", name)
        if not os.path.isfile(path):
            sys.exit("gen-ubo-resources: %s is listed but not there" % name)
        ext = name.rsplit(".", 1)[-1] if "." in name else ""
        mime = MIME.get(ext, "application/octet-stream")
        data = open(path, "rb").read()
        if mime in TEXT:
            data = data.replace(b"\r", b"")
        resources.append({
            "name": name,
            "aliases": aliases,
            "kind": {"mime": mime},
            "content": base64.b64encode(data).decode("ascii"),
        })
        files += 1
    if files < 30:
        sys.exit("gen-ubo-resources: only %d files from redirect-resources.js" % files)
    json.dump(resources, open(out, "w", encoding="utf-8"), separators=(",", ":"))
    print("gen-ubo-resources: %d resources (%d plain files) -> %s" % (len(resources), files, out))


if __name__ == "__main__":
    main()
