# Cancelled certificates, for Loafer

A website's certificate proves it is the real one. When a certificate is
stolen or was issued wrongly, it gets cancelled. [Loafer](https://github.com/alecschoen/loafer)
doesn't open a site whose certificate was cancelled, and it knows which they
are from a list made by Mozilla, the one Firefox uses
([CRLite](https://github.com/mozilla/crlite)).

This repository copies that list here, unchanged, twice a day, so that Loafer
fetches it from GitHub and nowhere else. The files are in the release called
["The list"](../../releases/tag/list).

## What is checked before a list is published

- Mozilla signed it, and it is newer than the one here.
- Every file is exactly the one Mozilla signed, and Mozilla's own reader reads
  it.
- A site known to have a cancelled certificate is found cancelled, and none of
  two dozen well-known sites is.

If any of these fails, the list that is here stays. Loafer checks Mozilla's
signature and the files again itself, so nobody, this repository included, can
slip a site into the list.

## What is in here

- `update.py`: the copying and the checks, with how the files are laid out.
- `reader/`: a small program around Mozilla's reader,
  [clubcard-crlite](https://github.com/mozilla/clubcard-crlite).
- `test_update.py`: altered lists, and that each is refused.
- `.github/workflows/list.yml`: the schedule.

The list is Mozilla's. This repository isn't made or endorsed by Mozilla.
