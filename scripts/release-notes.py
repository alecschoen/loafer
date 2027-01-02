#!/usr/bin/env python3
"""What's new's notes, kept right per Release (LOAF-281).

The notes live in kNotes in whats_new.cc (LOAF-279), written unreleased
(.release = "") with the LOAF issues they cover. Issues that need no note --
work no one using Loafer sees -- are listed in no_note.txt beside it. The
Release chain uses this to know what a release contains and that every part
of it is told:

  release-notes.py last
      The last Release: "<version> <commit>". The newest release-* or v* tag, or,
      before the first one, the installed build's version file
      (out/<dir>/loafer_version.txt, the dir ~/.local/bin/loafer names).
  release-notes.py check [<base>]
      Every LOAF issue a commit since <base> (default: the last Release) is
      for -- the ones its subject line names; its body's mentions are only
      references -- is covered by a note or by no_note.txt, and no note's
      words carry an issue number or a file name. Prints the problems, one a
      line ("uncovered LOAF-271: <subject>", "wording: <title>: ..."), exit 1
      if any; and, not failing, the commits whose subject names no issue
      ("untracked: <subject>"), for a person or the drafting session to judge.
  release-notes.py issues [<base> [<head>]]
      The LOAF issue numbers the commits since <base> (up to <head>, default
      HEAD) are for, one a line.
  release-notes.py stamp <version> [<commit>]
      Stamp the unreleased notes as shipped in <version>: the ones unreleased
      at <commit> (default HEAD), so a note added after the build isn't
      stamped with a release it isn't in. Edits whats_new.cc; doesn't commit.
  release-notes.py drafted
      What the working copy adds to the last commit's notes and no_note.txt,
      in full, for the Release's question: "New: <title> -- <text>", "No note:
      LOAF-<n> ...".
  release-notes.py summary [<version>]
      The notes of <version> (default: the unreleased ones), plain text, one
      a line: "New: <title>", for the chain's messages.
  release-notes.py propose
      The next Release's version (LOAF-418), from the last one and the
      unreleased notes in the working copy: "<version> <why>". Any New note
      raises MINOR (1.0.1 -> 1.1.0), Better and Fixed alone PATCH (1.0.1 ->
      1.0.2); MAJOR only by hand. A VERSION still in the two-part form of
      before LOAF-418 gives the next MINOR (0.8 -> 0.9.0), and one a Release
      wrote but never tagged -- that Release stopped -- is proposed again.
  release-notes.py text <version> [<commit>] [--pending]
      The notes of <version> as read at <commit> (default HEAD), in full, by
      kind -- New, Better, Fixed -- each a "- <title>. <text>" wrapped at 72:
      the public repository's commit message for that Release (LOAF-520).
      --pending: the notes not stamped yet at <commit>, those a Release
      ships before its stamp, as its export reads them (LOAF-547).
  release-notes.py changelog [<version>]
      The notes of <version> (default: the unreleased ones) as CHANGELOG.md's
      section has them: a heading per kind, each note its title and its text.
"""
import os
import re
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NOTES = "overrides/chrome/browser/ui/loafer/whats_new/whats_new.cc"
NO_NOTE = "overrides/chrome/browser/ui/loafer/whats_new/no_note.txt"
CHROMIUM = os.environ.get("CHROMIUM_SRC", os.path.expanduser("~/src/chromium/src"))
LAUNCHER = os.path.expanduser("~/.local/bin/loafer")

STR = r'"((?:[^"\\]|\\.)*)"'
NOTE = re.compile(
    r'\{\.release = ' + STR + r', \.kind = Kind::k(\w+), \.issues = ' + STR + r',\s*'
    r'\.title = ' + STR + r',\s*\.text = ((?:' + STR + r'\s*)+),\s*\.icon = ' + STR +
    # What can be set, or a button to it (LOAF-670).
    r'(?:,\s*\.(?:setting|setting_text|button|route) = (?:' + STR + r'\s*)+)*\}')
ISSUE = re.compile(r'\bLOAF-(\d+)\b')
# The Release chain's own commits (lib-release.sh): bookkeeping, not changes.
CHAIN = re.compile(r"^(What's new: (the notes Release \S+ shipped|notes drafted for the Release)|Loafer \d+\.\d+\.\d+)$")
FILEISH = re.compile(r'\b[\w./-]+\.(?:cc|h|ts|mjs|py|sh|mojom|gn|json|md)\b')


class Fail(Exception):
    pass


def git(*args):
    return subprocess.run(["git", "-C", REPO, *args], check=True, capture_output=True,
                          text=True).stdout


def notes(text):
    out = []
    for m in NOTE.finditer(text):
        release, kind, issues, title, text_parts, icon = (m.group(1), m.group(2), m.group(3),
                                                          m.group(4), m.group(5), m.group(7))
        body = "".join(re.findall(STR, text_parts))
        out.append({"release": release, "kind": kind.lower(), "title": title, "text": body,
                    "icon": icon, "issues": {int(n) for n in re.findall(r'\d+', issues)},
                    "span": m.span(1)})
    return out


def read_notes(commit=None):
    if commit:
        try:
            return notes(git("show", "%s:%s" % (commit, NOTES)))
        except subprocess.CalledProcessError:
            return []  # a commit from before What's new
    return notes(open(os.path.join(REPO, NOTES)).read())


def no_note():
    covered = set()
    path = os.path.join(REPO, NO_NOTE)
    if os.path.exists(path):
        for line in open(path):
            m = re.match(r'\s*LOAF-(\d+)\b', line)
            if m:
                covered.add(int(m.group(1)))
    return covered


def release_tags():
    """Every Release's tag, newest first, as (version, tag): release-0.8.66
    from before LOAF-418, v1.0.1 after."""
    found = []
    for tag in git("tag", "--list", "release-*", "v*").split():
        m = re.fullmatch(r'(?:release-|v)(\d+(?:\.\d+)+)', tag)
        if m:
            found.append((m.group(1), tag))
    return sorted(found, key=lambda t: [int(x) for x in t[0].split('.')], reverse=True)


def last():
    tags = release_tags()
    if tags:
        version, tag = tags[0]
        return version, git("rev-list", "-n1", tag).strip()
    # Before the first tag: the build installed now.
    out_dir = None
    try:
        m = re.search(r'LOAFER_OUT="?(\w+)', open(LAUNCHER).read())
        out_dir = m and m.group(1)
    except OSError:
        pass
    if out_dir:
        try:
            line = open(os.path.join(CHROMIUM, "out", out_dir, "loafer_version.txt")).read()
            m = re.match(r'(\S+) \((\w+)\+?\)', line)
            if m:
                return m.group(1), git("rev-parse", m.group(2)).strip()
        except (OSError, subprocess.CalledProcessError):
            pass
    raise Fail("no release-* or v* tag, and no installed build's loafer_version.txt to start from")


def commits(base, head="HEAD"):
    """[(sha, subject, issues)] since |base|, up to |head|."""
    out = []
    log = git("log", "--format=%H%x1f%s%x1f%B%x1e", "%s..%s" % (base, head))
    for entry in log.split("\x1e"):
        parts = entry.strip("\n").split("\x1f")
        if len(parts) == 3:
            sha, subject, body = parts
            out.append((sha, subject, {int(n) for n in ISSUE.findall(subject)}))
    return out


def base_of(argv):
    return argv[0] if argv else last()[1]


def check(argv):
    base = base_of(argv)
    covered = no_note()
    current = read_notes()
    for n in current:
        covered |= n["issues"]
    problems = []
    untracked = []
    seen = set()
    for sha, subject, issues in commits(base):
        if not issues and not CHAIN.match(subject):
            untracked.append("untracked: %s (%s)" % (subject, sha[:7]))
        for i in sorted(issues - covered - seen):
            seen.add(i)
            problems.append("uncovered LOAF-%d: %s (%s)" % (i, subject, sha[:7]))
    # One not in the shape NOTE reads, without its icon say, would be left out
    # of the changelog and never be stamped.
    source = open(os.path.join(REPO, NOTES)).read()
    read = {n["span"][0] for n in current}
    for m in re.finditer(r'\{\.release = "', source):
        if m.end() not in read:
            title = re.compile(r'\.title = ' + STR).search(source, m.end())
            problems.append("unreadable: %s: not in the shape the others have" % (title.group(1) if title else "a note"))
    for n in current:
        words = n["title"] + " " + n["text"]
        if ISSUE.search(words):
            problems.append("wording: %s: names an issue" % n["title"])
        if FILEISH.search(words):
            problems.append("wording: %s: names a file (%s)" % (n["title"], FILEISH.search(words).group(0)))
    print("\n".join(problems + untracked))
    return 1 if problems else 0


def issues(argv):
    found = set()
    for _, _, i in commits(base_of(argv), argv[1] if len(argv) > 1 else "HEAD"):
        found |= i
    print("\n".join(str(i) for i in sorted(found)))
    return 0


def stamp(argv):
    version, commit = argv[0], (argv[1] if len(argv) > 1 else "HEAD")
    if not re.fullmatch(r'\d+\.\d+\.\d+', version):
        raise Fail("not a version: %r" % version)
    shipped = {n["title"] for n in read_notes(commit) if not n["release"]}
    path = os.path.join(REPO, NOTES)
    text = open(path).read()
    done = 0
    for n in reversed(notes(text)):  # from the end: spans stay valid
        if not n["release"] and n["title"] in shipped:
            a, b = n["span"]
            text = text[:a] + version + text[b:]
            done += 1
    open(path, "w").write(text)
    print(done)
    return 0


def drafted(argv):
    label = {"new": "New", "better": "Better", "fixed": "Fixed"}
    before = {(n["title"], n["text"]) for n in read_notes("HEAD")}
    out = ["%s: %s -- %s" % (label.get(n["kind"], n["kind"]), n["title"].replace('\\"', '"'),
                             n["text"].replace('\\"', '"'))
           for n in read_notes() if (n["title"], n["text"]) not in before]
    try:
        old = set(git("show", "HEAD:" + NO_NOTE).splitlines())
    except subprocess.CalledProcessError:
        old = set()
    path = os.path.join(REPO, NO_NOTE)
    if os.path.exists(path):
        out += ["No note: " + l.strip() for l in open(path) if l.startswith("LOAF-") and l.rstrip("\n") not in old]
    print("\n".join(out))
    return 0


def summary(argv):
    version = argv[0] if argv else ""
    label = {"new": "New", "better": "Better", "fixed": "Fixed"}
    lines = ["%s: %s" % (label.get(n["kind"], n["kind"]), n["title"].replace('\\"', '"'))
             for n in read_notes() if n["release"] == version]
    print("\n".join(lines))
    return 0


def propose(argv):
    vfile = open(os.path.join(REPO, "VERSION")).read().strip()
    tagged = {v for v, _ in release_tags()}
    m = re.fullmatch(r'(\d+)\.(\d+)', vfile)
    if m:
        print("%s.%d.0 the first Release with LOAF-418's versions, a MINOR after %s"
              % (m.group(1), int(m.group(2)) + 1, vfile))
        return 0
    if not re.fullmatch(r'\d+\.\d+\.\d+', vfile):
        raise Fail("VERSION isn't MAJOR.MINOR.PATCH: %r" % vfile)
    if vfile not in tagged:
        print("%s written by a Release that never finished" % vfile)
        return 0
    major, minor, patch = (int(x) for x in vfile.split("."))
    kinds = [n["kind"] for n in read_notes() if not n["release"]]
    new = kinds.count("new")
    if new:
        print("%d.%d.0 %d New note%s, a MINOR" % (major, minor + 1, new, "" if new == 1 else "s"))
    else:
        print("%d.%d.%d %s, a PATCH" % (major, minor, patch + 1,
              "only Better and Fixed notes" if kinds else "no notes but Chromium's line"))
    return 0


def text(argv):
    # --pending: the notes not stamped yet at <commit>, the ones a Release
    # about to be built ships (LOAF-547: its export comes before the stamp).
    pending = "--pending" in argv
    argv = [a for a in argv if a != "--pending"]
    if not argv:
        raise Fail("text needs a version")
    version, commit = argv[0], (argv[1] if len(argv) > 1 else "HEAD")
    want = "" if pending else version
    import textwrap
    out = []
    for kind, label in (("new", "New"), ("better", "Better"), ("fixed", "Fixed")):
        items = [n for n in read_notes(commit) if n["release"] == want and n["kind"] == kind]
        if not items:
            continue
        out += ["", label]
        for n in items:
            title = n["title"].replace('\\"', '"')
            body = n["text"].replace('\\"', '"')
            out.append(textwrap.fill("%s%s %s" % (title, "" if title.endswith((".", "?", "!")) else ".", body),
                                     width=72, initial_indent="- ", subsequent_indent="  "))
    print("\n".join(out[1:]))
    return 0


def changelog(argv):
    import textwrap
    want = argv[0] if argv else ""
    out = []
    for kind, label in (("new", "New"), ("better", "Better"), ("fixed", "Fixed")):
        items = [n for n in read_notes() if n["release"] == want and n["kind"] == kind]
        if items:
            out += ["", "### " + label, ""]
        for n in items:
            title = n["title"].replace('\\"', '"')
            out.append(textwrap.fill("**%s%s** %s" % (title, "" if title.endswith((".", "?", "!")) else ".",
                                                      n["text"].replace('\\"', '"')),
                                     width=78, initial_indent="- ", subsequent_indent="  ",
                                     break_long_words=False, break_on_hyphens=False))
    print("\n".join(out[1:]))
    return 0


def main(argv):
    cmds = {"check": check, "issues": issues, "stamp": stamp, "summary": summary,
            "drafted": drafted, "text": text, "propose": propose, "changelog": changelog}
    if argv and argv[0] == "last":
        print("%s %s" % last())
        return 0
    if not argv or argv[0] not in cmds:
        print(__doc__, file=sys.stderr)
        return 2
    return cmds[argv[0]](argv[1:])


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except (Fail, subprocess.CalledProcessError) as e:
        print("error: %s" % e, file=sys.stderr)
        sys.exit(2)
