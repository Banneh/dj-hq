/* Frame checks computed in the window before the capture (S5 of the screens runbook), and the text of
 * a render (S10). `PAGE` is a function source evaluated in the page; it returns
 *
 *   findings  clip, ellipsis-no-title, offscreen, dialog-overflow, hscroll, overlap, small-target,
 *             contrast, raw-key, en-fallback (never fatal; each a short list of where)
 *   metrics   track rows visible, primary buttons, the page head's share of the window, the primary
 *             button's place in a dialog
 *   text      the visible text nodes inside the rectangle, in document order, without marks
 *   layout    each visible text node's box, rounded, with its text (proves marks moved nothing)
 *   proven    in an attribution render: the keys whose marked text is drawn inside the rectangle
 *   picked    the keys looked up since `from`, with what each produced
 * A check that cannot be computed reliably says so (`uncomputed`), it is not guessed. */
"use strict";

const PAGE = String.raw`(opts) => {
  const S = window.__screens;
  const MARK = /[⁡-⁤]/g;
  const strip = (s) => String(s).replace(MARK, '');
  const rect = opts.rect || { x: 0, y: 0, width: innerWidth, height: innerHeight };
  const R = { l: rect.x, t: rect.y, r: rect.x + rect.width, b: rect.y + rect.height };
  const inR = (b) => b.width > 0 && b.height > 0 && b.right > R.l && b.left < R.r && b.bottom > R.t && b.top < R.b;
  const seen = (el) => el && el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) : !!(el && el.getClientRects().length);
  const desc = (el) => { if (!el || !el.tagName) return '?'; let s = el.tagName.toLowerCase(); if (el.id) s += '#' + el.id; else if (el.classList.length) s += '.' + [...el.classList].slice(0, 2).join('.'); const tx = strip(el.textContent || '').trim().slice(0, 40); return tx ? s + ' "' + tx + '"' : s; };
  const F = { clip: [], 'ellipsis-no-title': [], offscreen: [], 'dialog-overflow': [], hscroll: [], overlap: [], 'small-target': [], contrast: [], 'raw-key': [], 'en-fallback': [] };
  const uncomputed = [];
  const boxes = {};
  /** a finding; with its element, its box (relative to the rectangle) is kept to be drawn on the image */
  const push = (k, v, el) => {
    if (F[k].length >= 40) return;
    F[k].push(v);
    if (el && el.getBoundingClientRect) { const b = el.getBoundingClientRect(); (boxes[k] = boxes[k] || []).push([Math.round(b.left - R.l), Math.round(b.top - R.t), Math.round(b.width), Math.round(b.height)]); }
  };
  const bgCache = new Map();

  // ---- text: visible text nodes inside the rectangle, and the marks (attribution) ----
  const keyList = S.keyList();
  const SEP = '⁣';
  const text = [], layout = [], proven = new Set();
  const stack = [];
  const range = document.createRange();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const s = n.nodeValue;
    if (!s) continue;
    const el = n.parentElement;
    const tag = el && el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEMPLATE') continue;
    const visible = seen(el);
    // split into marks and real text; real text is attributed to every key still open
    let i = 0, buf = '', start = 0;
    const flush = (end) => {
      if (!buf.trim()) { buf = ''; return; }
      if (visible) {
        range.setStart(n, start); range.setEnd(n, end);
        const boxes = [...range.getClientRects()].filter(inR);
        if (boxes.length) {
          for (const k of stack) proven.add(k);
          const b = range.getBoundingClientRect();
          text.push(buf.replace(/\s+/g, ' ').trim());
          layout.push([Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height), buf.replace(/\s+/g, ' ').trim()]);
        }
      }
      buf = '';
    };
    while (i < s.length) {
      if (s[i] === SEP) {
        flush(i);
        if (s[i + 1] === SEP) { stack.pop(); i += 2; start = i; continue; }
        let j = i + 1, num = 0, digits = 0;
        while (j < s.length && '⁡⁢⁤'.includes(s[j])) { num = num * 3 + '⁡⁢⁤'.indexOf(s[j]); j++; digits++; }
        if (s[j] === SEP && digits) { stack.push(keyList[num]); i = j + 1; start = i; continue; }
        i++; start = i; continue;
      }
      if (MARK.test(s[i])) { MARK.lastIndex = 0; flush(i); i++; start = i; continue; }
      MARK.lastIndex = 0;
      buf += s[i]; i++;
    }
    flush(s.length);
  }
  if (opts.textOnly) return { text, layout, proven: [...proven].sort() };

  // ---- findings ----
  const all = [...document.querySelectorAll('body *')].filter((e) => e.getClientRects().length);
  for (const el of all) {
    const cs = getComputedStyle(el);
    const ownText = [...el.childNodes].some((c) => c.nodeType === 3 && strip(c.nodeValue).trim());
    if (!ownText) continue;
    const r = el.getBoundingClientRect();
    if (!inR(r)) continue;
    const clips = /hidden|clip/.test(cs.overflowX) || /hidden|clip/.test(cs.overflowY);
    const over = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
    if (clips && over) {
      if (cs.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1) {
        let t = el, has = false;
        for (let k = 0; t && k < 4; k++, t = t.parentElement) if (t.getAttribute && (t.getAttribute('title') || t.getAttribute('aria-label'))) has = true;
        if (!has) push('ellipsis-no-title', desc(el), el);
      } else push('clip', desc(el), el);
    }
    // contrast of the element's own text against the first opaque background up the tree
    const fg = parse(cs.color);
    const back = (t) => {
      if (!t) return { bg: parse(getComputedStyle(document.documentElement).backgroundColor) || [255, 255, 255, 1], img: false };
      if (bgCache.has(t)) return bgCache.get(t);
      const c = getComputedStyle(t);
      let r;
      if (c.backgroundImage && c.backgroundImage !== 'none') r = { bg: null, img: true };
      else { const p = parse(c.backgroundColor); r = p && p[3] > 0.95 ? { bg: p, img: false } : back(t.parentElement); }
      bgCache.set(t, r);
      return r;
    };
    const { bg, img } = back(el);
    if (img || !fg) { if (uncomputed.length < 5) uncomputed.push('contrast over an image: ' + desc(el)); continue; }
    const ratio = contrast(fg, bg);
    const size = parseFloat(cs.fontSize), bold = Number(cs.fontWeight) >= 700;
    const large = size >= 24 || (bold && size >= 18.66);
    if (fg[3] > 0.1 && ratio < (large ? 3 : 4.5)) push('contrast', desc(el) + ' ' + ratio.toFixed(2), el);
  }
  function parse(c) { const m = /rgba?\(([^)]+)\)/.exec(c || ''); if (!m) return null; const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; }
  function lum(c) { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); }
  function contrast(a, b) { const fa = a[3] < 1 ? [a[0] * a[3] + b[0] * (1 - a[3]), a[1] * a[3] + b[1] * (1 - a[3]), a[2] * a[3] + b[2] * (1 - a[3])] : a; const x = lum(fa), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }

  // offscreen: what a user cannot fully see or reach because it leaves the window. Not a hit: what lies
  // in a scrolling container's flow, or in a page that scrolls (reached by scrolling; a menu drawn in
  // the flow, as a text sheet's task panels, too); what an ancestor that hides its overflow cuts to a box
  // inside the window (the clip check's business), or cuts away entirely; what is parked outside the
  // window as a whole (a hidden panel), unless it is a menu, popover or dialog that is not hidden from
  // assistive technology. A floating menu, popover or dialog (fixed or absolute) past the edge stays a hit.
  const doc = document.scrollingElement;
  const pageScrolls = !!doc && (doc.scrollHeight > innerHeight + 1 || doc.scrollWidth > innerWidth + 1);
  for (const el of document.querySelectorAll('.menu, .popover, .dialog, .overlay .card, button, .btn')) {
    if (!seen(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const pos = getComputedStyle(el).position;
    const floats = el.matches('.dialog') || (el.matches('.menu, .popover') && /^(fixed|absolute)$/.test(pos));
    let scrolled = false, fixed = pos === 'fixed';
    const v = { l: r.left, t: r.top, r: r.right, b: r.bottom };
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const c = getComputedStyle(p);
      if (!fixed && /auto|scroll/.test(c.overflowY + c.overflowX) && p.scrollHeight > p.clientHeight) scrolled = true;   // a fixed box does not scroll with it
      if (!fixed && (/hidden|clip/.test(c.overflowX) || /hidden|clip/.test(c.overflowY))) {
        const q = p.getBoundingClientRect();
        if (/hidden|clip/.test(c.overflowX)) { v.l = Math.max(v.l, q.left); v.r = Math.min(v.r, q.right); }
        if (/hidden|clip/.test(c.overflowY)) { v.t = Math.max(v.t, q.top); v.b = Math.min(v.b, q.bottom); }
      }
      if (c.position === 'fixed') fixed = true;   // what lies above a fixed box does not cut it
    }
    if (pageScrolls && !fixed) scrolled = true;
    if (scrolled && !floats) continue;
    if (v.r - v.l <= 0 || v.b - v.t <= 0) continue;   // cut away entirely by an ancestor
    const outside = v.r <= 0 || v.b <= 0 || v.l >= innerWidth || v.t >= innerHeight;
    if (outside && !(el.matches('.menu, .popover, .dialog') && !el.closest('[aria-hidden="true"], [inert]'))) continue;   // parked
    if (v.l < -1 || v.t < -1 || v.r > innerWidth + 1 || v.b > innerHeight + 1) push('offscreen', desc(el), el);
  }
  for (const d of document.querySelectorAll('.dialog')) {
    if (!seen(d)) continue;
    const r = d.getBoundingClientRect();
    const scrolls = [d, ...d.querySelectorAll('*')].some((e) => { const c = getComputedStyle(e); return /auto|scroll/.test(c.overflowY) && e.scrollHeight > e.clientHeight; });
    const btns = [...d.querySelectorAll('button')].filter(seen);
    const hidden = btns.filter((b) => b.getBoundingClientRect().bottom > innerHeight + 1);
    if ((r.height > innerHeight && !scrolls) || hidden.length) push('dialog-overflow', desc(d) + (hidden.length ? ' buttons below the window: ' + hidden.length : ''), d);
  }
  const se = document.scrollingElement;
  if (se && se.scrollWidth > innerWidth + 1) push('hscroll', 'the window scrolls sideways by ' + (se.scrollWidth - innerWidth) + ' px');
  const pb = document.getElementById('page-body');
  if (pb && pb.scrollWidth > pb.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(pb).overflowX)) push('hscroll', '#page-body scrolls sideways by ' + (pb.scrollWidth - pb.clientWidth) + ' px');
  // clickable: overlap and small targets
  const clickable = [...document.querySelectorAll('button, a[href], input, select, textarea, [onclick], [role=button]')].filter((e) => seen(e) && inR(e.getBoundingClientRect()));
  const cboxes = clickable.map((e) => [e, e.getBoundingClientRect()]);
  for (const [e, r] of cboxes) {
    if (r.width < 24 && r.height < 24 && e.type !== 'checkbox' && e.type !== 'radio') push('small-target', desc(e) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height), e);
  }
  for (let a = 0; a < cboxes.length; a++) for (let b = a + 1; b < cboxes.length; b++) {
    const [e1, r1] = cboxes[a], [e2, r2] = cboxes[b];
    if (e1.contains(e2) || e2.contains(e1)) continue;
    const w = Math.min(r1.right, r2.right) - Math.max(r1.left, r2.left), h = Math.min(r1.bottom, r2.bottom) - Math.max(r1.top, r2.top);
    if (w > 2 && h > 2) push('overlap', desc(e1) + ' / ' + desc(e2), e1);
  }
  // raw keys and English in a Polish frame: the dictionary's own report of a missing text
  for (const m of S.i18nMissing ? S.i18nMissing() : []) {
    if (m.lang === 'en') push('raw-key', m.key);
    else if (opts.lang === 'pl' && m.lang === 'pl') push('en-fallback', m.key);
  }
  // ---- metrics ----
  const rows = [...document.querySelectorAll('#page-body .tr')].filter((e) => { const r = e.getBoundingClientRect(); return seen(e) && r.bottom > 0 && r.top < innerHeight; }).length;
  const primary = [...document.querySelectorAll('.btn-primary')].filter(seen).length;
  const head = document.querySelector('.page-head, .ph, header.head') || (document.getElementById('ph-title') && document.getElementById('ph-title').closest('header, .head, div'));
  const headShare = head ? Math.round(100 * head.getBoundingClientRect().height / innerHeight) : null;
  let primaryPlace = null;
  const dlg = [...document.querySelectorAll('.dialog')].filter(seen).pop();
  if (dlg) { const p = [...dlg.querySelectorAll('.btn-primary')].filter(seen).pop(); if (p) { const d = dlg.getBoundingClientRect(), r = p.getBoundingClientRect(); primaryPlace = (r.left + r.width / 2 > d.left + d.width / 2 ? 'right' : 'left') + (r.top > d.top + d.height / 2 ? ' bottom' : ' top'); } }
  const findings = Object.fromEntries(Object.entries(F).filter(([, v]) => v.length));
  return { findings, boxes, uncomputed, metrics: { rows, primary, headShare, primaryPlace }, text, layout, proven: [...proven].sort() };
}`;

/** findings, metrics and the visible text of the window's current render */
async function collect(win, { rect, lang, textOnly } = {}) {
  return win.raw(`(${PAGE})(${JSON.stringify({ rect, lang, textOnly })})`);
}

/** keys looked up since `from`, and which of them produced a text seen in `text` */
async function strings(win, from, text) {
  const picked = await win.raw(`window.__screens.picked(${from}).map(p => [p.key, window.__screens.strip(p.text)])`);
  const visible = text.join("\n");
  const keys = new Map();
  for (const [k, t] of picked) if (!keys.has(k) || t) keys.set(k, t);
  const matched = [], weak = [];
  for (const [k, t] of keys) {
    const plain = String(t).replace(/<[^>]+>/g, "").trim();
    if (plain && visible.includes(plain)) (plain.length < 4 ? weak : matched).push(k);
  }
  return { picked: [...keys.keys()].sort(), matched: matched.sort(), weak: weak.sort() };
}

/** the focus layer: the Tab order from the top, whether a dialog keeps the focus, whether the ring shows */
async function focus(win) {
  const order = [];
  for (let i = 0; i < 12; i++) {
    await win.press("Tab");
    order.push(await win.raw(`(() => { const e = document.activeElement; if (!e || e === document.body) return 'body';
      let s = e.tagName.toLowerCase(); if (e.id) s += '#' + e.id; const tx = (e.textContent || e.getAttribute('aria-label') || '').replace(/[\\u2061-\\u2064]/g, '').trim().slice(0, 30);
      return s + (tx ? ' "' + tx + '"' : '') + (e.closest('.dialog') ? ' (dialog)' : ''); })()`));
  }
  const ring = await win.raw(`(() => { const e = document.activeElement; if (!e || e === document.body) return null; const c = getComputedStyle(e);
    return (c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) > 0) || (c.boxShadow && c.boxShadow !== 'none'); })()`);
  const inDialog = order.filter((o) => o.endsWith("(dialog)")).length;
  return { tabOrder: order, ringVisible: ring, dialogKeepsFocus: inDialog ? inDialog === order.length : null,
    uncomputed: ["Escape closes, Enter triggers the primary button: not computed (pressing them would change the state before its frame)"] };
}

module.exports = { PAGE, collect, strings, focus };
