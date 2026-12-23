// Runs inside the visited page. Lists every piece of text a visitor can really see, with its position.
// Text inside folded sections, clipped areas or under a pop-up is left out.
(() => {
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const sx = scrollX, sy = scrollY, out = [];
  const clipCache = new Map();
  // The part of the page an element's content may show in, after every clipping parent.
  const clip = (el) => {
    if (!el || el === document.documentElement || el === document.body) return [-1e6, -1e6, 1e6, 1e6];
    if (clipCache.has(el)) return clipCache.get(el);
    const s = getComputedStyle(el), up = s.position === 'fixed' ? [-1e6, -1e6, 1e6, 1e6] : clip(el.parentElement);
    let c = up;
    if (/hidden|clip|auto|scroll/.test(s.overflow + s.overflowX + s.overflowY)) {
      const r = el.getBoundingClientRect();
      c = [Math.max(up[0], r.left), Math.max(up[1], r.top), Math.min(up[2], r.right), Math.min(up[3], r.bottom)];
    }
    clipCache.set(el, c);
    return c;
  };
  const covered = (el, x, y) => {
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false; // cannot be checked off screen
    const top = document.elementFromPoint(x, y);
    return !!top && top !== el && !el.contains(top) && !top.contains(el);
  };
  const add = (el, text, r) => {
    const c = clip(el);
    const x1 = Math.max(r.left, c[0]), y1 = Math.max(r.top, c[1]), x2 = Math.min(r.right, c[2]), y2 = Math.min(r.bottom, c[3]);
    if (x2 - x1 < 2 || y2 - y1 < 3 || (y2 - y1) < r.height * 0.5) return;
    if (covered(el, (x1 + x2) / 2, (y1 + y2) / 2) && covered(el, x1 + 3, (y1 + y2) / 2)) return;
    out.push({ t: text.slice(0, 600), x: Math.round(x1 + sx), y: Math.round(y1 + sy), w: Math.round(x2 - x1), h: Math.round(y2 - y1) });
  };
  const range = document.createRange();
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n && out.length < 4000; n = walk.nextNode()) {
    const el = n.parentElement, text = clean(n.data);
    if (!text || !el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION)$/.test(el.tagName)) continue;
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    range.selectNodeContents(n);
    add(el, text, range.getBoundingClientRect());
  }
  for (const b of document.querySelectorAll('input[type=submit], input[type=button]')) if (b.value && b.checkVisibility()) add(b, clean(b.value), b.getBoundingClientRect());
  // Tick boxes carry no words, but a mark should include the tick beside its label.
  for (const c of document.querySelectorAll('input[type=checkbox], input[type=radio], [role=checkbox]')) if (c.checkVisibility({ opacityProperty: true, visibilityProperty: true })) add(c, '', c.getBoundingClientRect());
  return out;
})()
