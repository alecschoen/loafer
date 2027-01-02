#!/usr/bin/env python3
"""Carry the translations of rebranded strings over to their new text (LOAF-6).

gen-identity.py replaces "Chromium" with the product name in the English of
the branded string files. A translation is found by a fingerprint of that
English text (grit's message id), so every rewritten message lost all of its
translations: a German Loafer said "About Loafer" in English. This finds, for
each message whose English changed by exactly that -- the word become the
product name -- its translation in every .xtb file of that string file, and
gives it the new id, with the word replaced there too.

  gen-translations.py [--word W] [--rewrite FILE...] --
                      <base dir> <work dir> <chromium src> <product> <grd>...

<base dir> holds the string files as they were before the rewrite, and the
.xtb files as they are; <work dir> the rewritten string files, and the .xtb
files to edit, at the same tree-relative paths. The fingerprints are grit's
own (tools/grit from <chromium src>), not a reimplementation. A string file
split into parts is parsed over a tree of links to <chromium src>, with the
files of <base dir> or <work dir> in place of theirs.

--word is what the product name replaces, "Chromium" by default ("Google
Chrome" for Chromium's general strings, gen-privacy.sh). --rewrite FILE also
does the English rewrite, in the messages of FILE in <work dir>, before
anything is compared.

Only a message whose English differs by exactly that replacement is carried:
one reworded for another reason (the privacy layer's "You and Google" ->
"You") keeps no translation of the old wording. A translation whose text
doesn't contain the word (a language that writes the name another way) still
gets the new id -- better than the English -- and is counted. Many languages
write an ending onto the name ("Chromiumin", "Chromium에서"): that is the
name too, and keeps its ending (LOAF-695).

Two messages can become the same one ("Chromium is trying to ..." and "Google
Chrome is trying to ..."): grit stops at an id translated twice, so the first
translation stays.
"""
import contextlib
import io
import os
import re
import shutil
import sys
import tempfile


def shadow(root, src):
    """A tree of links to <src>, with every file under <root> in place."""
    top = tempfile.mkdtemp(prefix="gen-translations.")
    real = {""}

    def materialize(rel):
        if rel in real:
            return
        parent = os.path.dirname(rel)
        materialize(parent)
        path = os.path.join(top, rel)
        if os.path.islink(path):
            os.unlink(path)
        os.makedirs(path, exist_ok=True)
        real.add(rel)
        srcdir = os.path.join(src, rel)
        for entry in os.listdir(srcdir):
            link = os.path.join(path, entry)
            if not os.path.lexists(link):
                os.symlink(os.path.join(srcdir, entry), link)

    for entry in os.listdir(src):
        os.symlink(os.path.join(src, entry), os.path.join(top, entry))
    for dirpath, _, files in os.walk(root):
        for name in files:
            rel = os.path.relpath(os.path.join(dirpath, name), root)
            materialize(os.path.dirname(rel))
            dst = os.path.join(top, rel)
            if os.path.lexists(dst):
                os.unlink(dst)
            shutil.copyfile(os.path.join(dirpath, name), dst)
    return top


def parse(src, path):
    sys.path.insert(0, src + "/tools/grit")
    from grit import grd_reader
    # Every message, whatever the build's conditions: the ones this build
    # leaves out must not keep a stale id either. Conditions grit can't
    # evaluate without the build's defines count as false.
    defines = {"_chromium": True, "_google_chrome": False}
    for _ in range(400):
        try:
            # grit says "parse exception" on each unknown variable; the loop
            # is how they're learned, so that's noise here.
            with contextlib.redirect_stdout(io.StringIO()):
                res = grd_reader.Parse(path, debug=False, defines=dict(defines),
                                       target_platform="linux")
            res.SetOutputLanguage("en")
            return res
        except AssertionError as e:
            m = re.search(r"undefined Grit variable found: (\w+)", str(e))
            if not m:
                raise
            defines[m.group(1)] = False
    sys.exit(f"error: {path}: too many undefined grit variables")


def messages(res):
    """message name -> [(grit id, English text)], over every part."""
    out = {}
    for node in res.Preorder():
        if node.name == "message":
            m = node.GetCliques()[0].GetMessage()
            out.setdefault(node.attrs["name"], []).append(
                (m.GetId(), m.GetPresentableContent()))
    return out


def rewrite(path, word, product):
    """The word -> the product, in the text of every <message> in |path|."""
    text = open(path, encoding="utf-8").read()
    n = 0

    def body(m):
        nonlocal n
        inner, k = word.subn(product, m.group(2))
        n += k
        return m.group(1) + inner + m.group(3)

    text = re.sub(r"(<message\b[^>]*>)(.*?)(</message>)", body, text, flags=re.S)
    open(path, "w", encoding="utf-8").write(text)
    return n


def main():
    args = sys.argv[1:]
    plain = "Chromium"
    rewrites = []
    while args and args[0] != "--":
        if args[0] == "--word":
            plain = args[1]
            args = args[2:]
        elif args[0] == "--rewrite":
            args = args[1:]
            while args and not args[0].startswith("--"):
                rewrites.append(args.pop(0))
        else:
            break
    if args and args[0] == "--":
        args = args[1:]
    base, work, src, product = args[:4]
    grds = args[4:]
    word = re.compile(r"\b" + re.escape(plain) + r"\b")
    # In a translation: with an ending too, but not ChromiumOS or Chromebook.
    named = re.compile(re.escape(plain) + r"(?!OS|book)")

    for rel in rewrites:
        n = rewrite(f"{work}/{rel}", word, product)
        print(f"   {rel}: \"{plain}\" -> {product} in {n} place(s)")

    base_tree, work_tree = shadow(base, src), shadow(work, src)
    try:
        for grd in grds:
            old_res = parse(src, f"{base_tree}/{grd}")
            new_res = parse(src, f"{work_tree}/{grd}")
            old_msgs, new_msgs = messages(old_res), messages(new_res)
            rename = {}
            for name, olds in old_msgs.items():
                for (old_id, old_text), (new_id, new_text) in zip(
                        olds, new_msgs.get(name, [])):
                    # Also as plain text: grit glues a placeholder's name to
                    # the words around it ("BEGIN_LINKGoogle Chrome help"),
                    # where the word has no boundary.
                    if old_id != new_id and new_text in (
                            word.sub(product, old_text),
                            old_text.replace(plain, product)):
                        rename[old_id] = new_id
            grd_dir = grd.rsplit("/", 1)[0]
            xtbs = [f"{grd_dir}/{n.attrs['path']}" for n in old_res.Preorder()
                    if n.name == "file" and n.parent.name == "translations"]
            moved = kept_name = twice = files = 0
            for xtb in xtbs:
                try:
                    text = open(f"{work}/{xtb}", encoding="utf-8").read()
                except FileNotFoundError:
                    continue  # not a target here

                there = set(re.findall(r'<translation id="(\d+)">', text))

                def carry(m):
                    nonlocal moved, kept_name, twice
                    new = rename.get(m.group(1))
                    if not new:
                        return m.group(0)
                    if new in there:
                        twice += 1
                        return ""
                    there.add(new)
                    moved += 1
                    body, n = named.subn(product, m.group(2))
                    if not n:
                        kept_name += 1
                    return f'<translation id="{new}">{body}</translation>\n'

                edited = re.sub(r'<translation id="(\d+)">(.*?)</translation>\n',
                                carry, text, flags=re.S)
                if edited != text:
                    open(f"{work}/{xtb}", "w", encoding="utf-8").write(edited)
                    files += 1
            print(f"   {grd}: {len(rename)} rewritten messages; {moved} "
                  f"translations carried over in {files} file(s)"
                  + (f", {kept_name} without \"{plain}\" in them" if kept_name else "")
                  + (f", {twice} there already" if twice else ""))
            if rename and not moved:
                sys.exit(f"error: {grd}: no translation matched a rewritten message")
    finally:
        shutil.rmtree(base_tree, ignore_errors=True)
        shutil.rmtree(work_tree, ignore_errors=True)


if __name__ == "__main__":
    main()
