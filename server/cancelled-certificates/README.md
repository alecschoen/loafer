# Cancelled certificates, for Loafer

A website's certificate proves it is the real one. When a certificate is
stolen or was issued wrongly, it gets cancelled. [Loafer](https://github.com/alecschoen/loafer)
doesn't open a site whose certificate was cancelled, and it knows which they
are from two lists made by Mozilla, the ones Firefox uses:

- [CRLite](https://github.com/mozilla/crlite), of websites' own certificates;
- OneCRL, a small one, nearly all of authorities: a website's certificate is
  signed by an authority, whose own can be cancelled too.

This repository looks for new ones twice a day and copies them here, unchanged,
so that Loafer fetches them from GitHub and nowhere else. The files are in the
release called ["The list"](../../releases/tag/list); OneCRL is `onecrl.json`.

## What is checked before a list is published

- Mozilla signed it, and it isn't older than the one here.
- CRLite: every file is exactly the one Mozilla signed, and Mozilla's own reader
  reads it. A site known to have a cancelled certificate is found cancelled, and
  none of two dozen well-known sites is.
- OneCRL: every record can be read, and none of those well-known sites sends a
  certificate that is on it.

If any of these fails, the list that is here stays; the other one goes on.
Loafer checks Mozilla's signature and the files again itself, so nobody, this
repository included, can slip a site into a list.

## What is in here

- `update.py`: the copying and the checks, with how the files are laid out.
- `reader/`: a small program around Mozilla's reader,
  [clubcard-crlite](https://github.com/mozilla/clubcard-crlite).
- `test_update.py`: altered lists of both kinds, and that each is refused.
- `.github/workflows/list.yml`: the schedule.

The lists are Mozilla's. This repository isn't made or endorsed by Mozilla.
