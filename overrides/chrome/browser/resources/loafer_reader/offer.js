// Whether a page has an article for the reader view (LOAF-600): run in
// Loafer's isolated world once a page has loaded. True or false.
//
// Not Readability's own test, which asks only for a few long pieces of text:
// it says yes to a news site's front page and to search results, and no to an
// essay laid out in a table. What tells an article from a list of them is
// that its running text belongs together: most of it, links not counted, is
// in one place of the page, or follows on from a paragraph beside it.
(() => {
  if (!document.body) return false;
  // A site's front page isn't one.
  if (location.pathname.length <= 1 && !location.search) return false;
  const LONG = 80, ENOUGH = 1200, MOST = 0.6;
  // An article with a long talk under it: this much together, and this share.
  const PLENTY = 3000, SHARE = 0.3;
  const places = new Map(), beside = new Map();
  let all = 0;
  const seen = new Set();
  for (const p of document.querySelectorAll('p, pre, br')) {
    // Text broken up by <br> alone, as old pages have it: what holds it.
    const at = p.localName === 'br' ? p.parentElement : p;
    if (seen.has(at)) continue;
    seen.add(at);
    let n = at.textContent.trim().length;
    if (n < LONG || at.closest('nav, footer, aside, [role="navigation"], a') ||
        !at.checkVisibility()) {
      continue;
    }
    // A link's words count against it: a list of links has nothing else.
    for (const a of at.querySelectorAll('a')) n -= a.textContent.length;
    if (n < LONG / 2) continue;
    all += n;
    const [sum, count] = beside.get(at.parentElement) || [0, 0];
    beside.set(at.parentElement, [sum + n, count + 1]);
    // What holds it, and the two around that.
    let up = at.parentElement;
    for (let i = 0; i < 3 && up; i++) {
      places.set(up, (places.get(up) || 0) + n);
      up = up.parentElement;
    }
  }
  if (all < ENOUGH) return false;
  let run = 0;
  for (const [sum, count] of beside.values()) if (count > 1) run += sum;
  const together = Math.max(run, ...places.values());
  return together >= all * MOST ||
      (together >= PLENTY && together >= all * SHARE);
})()
