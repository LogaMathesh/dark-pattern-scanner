// Runs inside the visited page. Reads the DOM and returns plain data (see PageFacts).
// Only DOM change: data-dps marks, so the crawler can click what was measured.
(async () => {
  const PRICE = /(?:₹|\bRs\.?|\bINR)\s*([\d,]+(?:\.\d{1,2})?)/i;
  const PRICES = new RegExp(PRICE.source, 'gi');
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const num = (s) => Number(s.replace(/,/g, ''));
  const priceIn = (s) => { const m = PRICE.exec(s || ''); return m ? num(m[1]) : null; };
  let next = window.__dpsNext || 1;
  const ref = (el) => {
    if (!el.dataset.dps) el.dataset.dps = String(next++);
    window.__dpsNext = next;
    return el.dataset.dps;
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    return el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : true;
  };

  const rgba = (c) => {
    const m = /rgba?\(([^)]+)\)/.exec(c);
    if (!m) return null;
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return [p[0], p[1], p[2], p[3] ?? 1];
  };
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
  // null = cannot be measured (image behind the text, or an unusual colour format)
  const contrast = (el) => {
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.backgroundImage !== 'none') return null;
      const c = rgba(s.backgroundColor);
      if (!c) return null;
      if (c[3] > 0) layers.push(c);
      if (c[3] === 1) break;
    }
    let bg = [255, 255, 255, 1];
    for (const c of layers.reverse()) bg = over(c, bg);
    const fg = rgba(getComputedStyle(el).color);
    if (!fg) return null;
    const a = lum(over(fg, bg)), b = lum(bg);
    return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 10) / 10;
  };

  const nameOf = (el) => clean(el.innerText || el.value || el.getAttribute('aria-label') || el.title).slice(0, 160);
  const button = (el) => {
    const r = el.getBoundingClientRect();
    return {
      ref: ref(el), text: nameOf(el), tag: el.tagName.toLowerCase(), href: el.href || undefined,
      width: Math.round(r.width), height: Math.round(r.height),
      fontSize: parseFloat(getComputedStyle(el).fontSize), contrast: contrast(el),
    };
  };
  const CLICKABLE = 'button, a[href], [role="button"], input[type="submit"], input[type="button"]';
  const inputKind = (i) => clean([i.type, i.name, i.placeholder, i.getAttribute('aria-label'), i.autocomplete].filter(Boolean).join(' ')).toLowerCase().slice(0, 120);
  const inputsIn = (root) => [...root.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio])')].filter(visible).map(inputKind).slice(0, 30);

  const all = [...document.body.querySelectorAll('*')].slice(0, 15000);

  // ---- pop-ups: dialogs, or fixed layers covering a good part of the screen
  const area = innerWidth * innerHeight;
  const isPopup = (el) => {
    const s = getComputedStyle(el);
    const semantic = el.matches('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]');
    if (!semantic && s.position !== 'fixed') return false;
    if (!visible(el) || clean(el.innerText).length < 8) return false;
    const r = el.getBoundingClientRect();
    if (r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) return false;
    if (semantic) return true;
    const bannerAtBottom = r.bottom >= innerHeight - 40 && r.top > innerHeight * 0.4 && r.width > innerWidth * 0.25 && r.height > 50;
    return bannerAtBottom || (r.width * r.height > area * 0.08 && r.height > 120 && !el.matches('header, nav') && !el.querySelector('nav'));
  };
  const popupEls = all.filter(isPopup).filter((el, _, list) => !list.some((o) => o !== el && o.contains(el)));
  const CLOSE = /^(x|×|✕|✖|close|dismiss|skip|not now|later|maybe later|no,? thanks?|reject( all)?|decline( all)?|deny|only necessary|necessary only)$/i;
  const popups = popupEls.slice(0, 5).map((el) => {
    const btns = [...el.querySelectorAll(CLICKABLE)].filter(visible).slice(0, 20);
    const infos = btns.map(button);
    const text = clean(el.innerText).slice(0, 1500);
    // Prefer an outright "reject" to a plain close, so cookie prompts are always declined.
    const closer =
      infos.find((b) => /^(reject|decline|deny|only necessary|necessary only)/i.test(b.text)) ||
      infos.find((b) => CLOSE.test(b.text)) ||
      infos.find((b, i) => /close|dismiss/i.test(`${btns[i].getAttribute('aria-label') || ''} ${btns[i].className}`)) ||
      infos.find((b) => /^(no\b|i('ll| will| don'?t)|not )/i.test(b.text));
    return {
      ref: ref(el), text, buttons: infos, closeRef: closer && closer.ref, inputs: inputsIn(el),
      signature: text.toLowerCase().replace(/[\d\s]+/g, ' ').slice(0, 120),
    };
  });

  // ---- countdown timers: short clock-like text that really ticks down
  const CLOCK = /(?:(\d{1,2})\s*(?:d|days?)\W*)?(?:(\d{1,2})\s*(?:h|hrs?|hours?|:)\W*)?(\d{1,2})\s*(?:m|mins?|minutes?|:)\W*(\d{1,2})\s*(?:s|secs?|seconds?)?\b/i;
  const clock = (el) => {
    const t = clean(el.innerText);
    if (t.length > 70) return null;
    const m = CLOCK.exec(t);
    return m ? { text: t, seconds: (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + +m[3] * 60 + +m[4] } : null;
  };
  const maybe = all.filter((el) => el.childElementCount < 12 && /\d/.test(el.textContent) && el.textContent.length < 200 && visible(el) && clock(el));
  const clocks = maybe.filter((el) => !maybe.some((o) => o !== el && el.contains(o))).slice(0, 10).map((el) => ({ el, before: clock(el) }));
  if (clocks.length) await new Promise((r) => setTimeout(r, 2200));
  const timers = clocks.flatMap(({ el, before }) => {
    const now = el.isConnected && clock(el);
    if (!now || now.seconds >= before.seconds || before.seconds - now.seconds > 6) return [];
    return [{ text: now.text, seconds: now.seconds, label: clean((el.parentElement || el).innerText).replace(/\d+/g, '#').slice(0, 80) }];
  });

  // ---- money rows, e.g. "Platform fee ₹9"
  const ROW = /fee|charge|deliver|shipping|tax|gst|total|payable|subtotal|insur|warrant|protect|donat|charit|tip\b|member|subscri|gift|care|assur|support|contribut|pack|handling|convenience/i;
  const rowEls = all.filter((el) => {
    const t = el.textContent;
    return t.length < 260 && PRICE.test(t) && ROW.test(t) && visible(el) && (clean(el.innerText).match(PRICES) || []).length <= 2;
  });
  const amounts = rowEls.filter((el) => !rowEls.some((o) => o !== el && el.contains(o))).slice(0, 60).map((el) => {
    const t = clean(el.innerText);
    const found = [...t.matchAll(PRICES)];
    const last = found[found.length - 1];
    if (!last) return null;
    const btn = [...el.querySelectorAll(CLICKABLE)].map(nameOf);
    return {
      label: clean(t.replace(PRICES, ' ')).slice(0, 140), text: t.slice(0, 200), offersAdd: btn.some((b) => /^\+?\s*add\b/i.test(b)),
      amount: /\bfree\b/i.test(t.slice(last.index)) ? 0 : num(last[1]),
    };
  }).filter(Boolean);

  // ---- links, with the card around them (for listing prices)
  const struck = (el) => { for (let n = el, i = 0; n && i < 3; n = n.parentElement, i++) if (/line-through/.test(getComputedStyle(n).textDecorationLine) || /^(S|DEL|STRIKE)$/.test(n.tagName)) return true; return false; };
  const currentPrice = (root) => {
    let best = null;
    for (const el of [root, ...root.querySelectorAll('*')]) {
      const own = clean([...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join(' '));
      const t = PRICE.test(own) ? own : el.childElementCount && el.textContent.length < 24 ? clean(el.textContent) : '';
      const p = priceIn(t);
      if (p === null || struck(el) || !visible(el)) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (!best || size > best.size) best = { size, p };
    }
    return best && best.p;
  };
  const links = [...document.querySelectorAll('a[href]')].filter((a) => /^https?:/.test(a.href) && visible(a)).slice(0, 500).map((a) => {
    let card = a;
    for (let i = 0; i < 4 && card.parentElement && !PRICE.test(card.textContent); i++) card = card.parentElement;
    const ok = PRICE.test(card.textContent) && card.textContent.length < 600;
    return { ref: ref(a), href: a.href, text: nameOf(a), cardText: ok ? clean(card.innerText).slice(0, 300) : '', cardPrice: ok ? currentPrice(card) : null };
  });

  // ---- advertising
  const AD = /^(ad|ads|sponsored|promoted|advertisement|featured partner)$/i;
  const adLabels = all.filter((el) => !el.childElementCount && AD.test(clean(el.textContent)) && visible(el)).slice(0, 30)
    .map((el) => ({ text: clean(el.textContent), fontSize: parseFloat(getComputedStyle(el).fontSize), contrast: contrast(el) }));
  const adLinks = [...document.querySelectorAll('a[href]')]
    .filter((a) => /\/sspa\/|\/aclk\b|doubleclick\.net|adclick|googleadservices|[?&](ad_?id|utm_medium=sponsored|is_?sponsored)\b/i.test(a.href) && visible(a))
    .slice(0, 20).map((a) => {
      let box = a;
      for (let i = 0; i < 4 && box.parentElement && box.parentElement.textContent.length < 600; i++) box = box.parentElement;
      return { href: a.href.slice(0, 200), text: nameOf(a), labelled: /\b(ad|ads|sponsored|promoted|advertisement)\b/i.test(box.innerText) };
    });

  // ---- product
  let ld = null;
  const walk = (o) => {
    if (!o || typeof o !== 'object' || ld) return;
    if (Array.isArray(o)) return o.forEach(walk);
    if ([].concat(o['@type']).some((t) => /^Product(Group)?$/.test(t))) ld = o; else walk(o['@graph']);
  };
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) try { walk(JSON.parse(s.textContent)); } catch { /* invalid JSON-LD is common */ }
  // Some shops draw "Proceed to checkout" as a plain styled box or a link with no address. Only an exact checkout phrase counts.
  const boxes = [...document.querySelectorAll('div, span, p, a:not([href])')].filter((el) => !el.childElementCount && !el.closest(CLICKABLE)
    && /^\s*((proceed|continue|go) to (secure )?checkout|(secure )?checkout)\s*$/i.test(el.textContent) && visible(el));
  const buttons = [...[...document.querySelectorAll(CLICKABLE)].filter(visible).filter((b) => nameOf(b)).slice(0, 400), ...boxes].map(button);
  const h1 = [...document.querySelectorAll('h1')].find(visible);
  const main = (h1 && h1.closest('main, article, section')) || document.querySelector('main') || document.body;
  const offer = ld && [].concat(ld.offers || [])[0];
  const ldPrice = offer && Number(offer.price ?? offer.lowPrice);

  return {
    url: location.href, title: clean(document.title), text: document.body.innerText.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').slice(0, 60000), capturedAt: Date.now(),
    buttons, popups, timers, amounts, links, adLabels, adLinks, inputs: inputsIn(document),
    checkboxes: [...document.querySelectorAll('input[type=checkbox], [role=checkbox], input[type=radio]')].slice(0, 60).map((c) => {
      const own = (c.labels && c.labels[0]) || c.closest('label');
      const label = clean((own || c.parentElement || c).innerText || c.getAttribute('aria-label')).slice(0, 240);
      return { label, checked: c.checked === true || c.getAttribute('aria-checked') === 'true', required: !!c.required, ...(c.type === 'radio' ? { radio: true, group: c.name } : {}), shown: visible(own || c) };
    }).filter((c) => c.shown && c.label).map(({ shown, ...c }) => c),
    productTitle: clean((ld && typeof ld.name === 'string' && ld.name) || (h1 && h1.innerText)).slice(0, 200),
    price: currentPrice(main) ?? (ldPrice > 0 ? ldPrice : null),
    isProduct: !!ld || buttons.some((b) => /^(add to (cart|bag|basket|trolley)|buy now)$/i.test(b.text)),
  };
})()
