/* The focus indicator of real controls, measured in a rendered page (npm run test:screens-ui, the fixture group
 * fixtures/zfocus.js, in every palette and mode). Each control the keyboard reaches (the app's own tabStops(), plus
 * the elements a state names) takes the focus in turn as the keyboard gives it (a key is pressed first, so the
 * page is in keyboard mode and :focus-visible holds); then the computed style of the control and of the elements a
 * rule may draw its focus on (the next sibling, as `input:focus-visible + .st-track`, the parent and its parent, as
 * `:has(input:focus-visible)`) is read again:
 *  - an outline that draws (on the control itself, or newly on one of the others): its colour against what it
 *    touches: the background around the element (offset 2 px or more), the element's own fill (an inset outline),
 *    or the lower of both (an offset under 2 px);
 *  - a ring of box-shadow that the focus added (no blur, a spread of 1 px or more), a translucent one laid over
 *    the same backgrounds first;
 *  - a border colour the focus changed: against both.
 * An indicator counts only where it shows: three of its four sides inside every box that clips it (an ancestor
 * whose overflow is not visible, the window); the control takes the focus as Tab gives it, scrolled into view.
 * An element that does not show (opacity 0, 2 px or smaller) draws nothing that counts. WCAG 2 relative luminance;
 * a translucent background is laid over the one under it, down to the first opaque one. The best indicator of a
 * control must reach 3:1; a control with none, or that is not :focus-visible, fails too. The page is measured as
 * focused (a hidden window never is; measure() turns on the DevTools focus emulation meanwhile). */
"use strict";

/** page code (body of an async function): measures and answers { n, kinds, fails, missing, skipped } */
const MEASURE = ({ extra = "", want = [] } = {}) => `
  const extra = ${JSON.stringify(extra)}, want = ${JSON.stringify(want)};
  const parse = s => { const m = /^rgba?\\(([^)]*)\\)$/.exec(String(s || '').trim()); if (!m) return null;
    const p = m[1].split(/[\\s,\\/]+/).filter(Boolean).map(parseFloat); return p.length >= 3 ? [p[0], p[1], p[2], p.length > 3 ? p[3] : 1] : null; };
  const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
  const lum = c => { const l = c.slice(0, 3).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  /** the colour an element's box shows: its background over its ancestors' ones, down to the first opaque one */
  const bgOf = el => { const layers = [];
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break; } }
    let col = [255, 255, 255, 1]; for (let i = layers.length - 1; i >= 0; i--) col = over(layers[i], col); return col; };
  const split = s => { const out = []; let depth = 0, cur = '';
    for (const ch of String(s)) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && !depth) { out.push(cur.trim()); cur = ''; } else cur += ch; }
    if (cur.trim()) out.push(cur.trim()); return out; };
  const shadows = s => !s || s === 'none' ? [] : split(s).map(p => { const cm = /rgba?\\([^)]*\\)/.exec(p);
    const n = p.replace(cm ? cm[0] : '', ' ').trim().split(/\\s+/).filter(x => /px$/.test(x)).map(parseFloat);
    return { color: cm ? cm[0] : '', inset: /\\binset\\b/.test(p), blur: n[2] || 0, spread: n[3] || 0 }; });
  const look = t => { const c = getComputedStyle(t);
    return { os: c.outlineStyle, ow: parseFloat(c.outlineWidth) || 0, oc: c.outlineColor, oo: parseFloat(c.outlineOffset) || 0, bs: c.boxShadow,
      bw: parseFloat(c.borderTopWidth) || 0, bst: c.borderTopStyle, bc: c.borderTopColor }; };
  /** how many sides of a band drawn around t (from \`off\` to \`off + w\` outside its border box; negative: inside) show
   *  in every box that clips t: half of a side's length or more */
  const sidesShown = (t, off, w) => {
    const r = t.getBoundingClientRect(), o = off + w;
    let l = 0, tp = 0, rt = innerWidth, bt = innerHeight;
    for (let a = t.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const cs = getComputedStyle(a); if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      const b = a.getBoundingClientRect(), x = b.left + a.clientLeft, y = b.top + a.clientTop;
      l = Math.max(l, x); tp = Math.max(tp, y); rt = Math.min(rt, x + a.clientWidth); bt = Math.min(bt, y + a.clientHeight);
    }
    const span = (a1, a2, b1, b2) => Math.min(a2, b2) - Math.max(a1, b1);
    const vert = (x1, x2) => span(x1, x2, l, rt) >= Math.min(1, w) && span(r.top - o, r.bottom + o, tp, bt) >= (r.height + 2 * o) / 2;
    const horz = (y1, y2) => span(y1, y2, tp, bt) >= Math.min(1, w) && span(r.left - o, r.right + o, l, rt) >= (r.width + 2 * o) / 2;
    return [vert(r.left - o, r.left - off), vert(r.right + off, r.right + o), horz(r.top - o, r.top - off), horz(r.bottom + off, r.bottom + o)].filter(Boolean).length;
  };
  const shows = t => (!t.checkVisibility || t.checkVisibility({ opacityProperty: true, visibilityProperty: true })) && (r => r.width > 2 && r.height > 2)(t.getBoundingClientRect());
  const desc = el => { let s = el.tagName.toLowerCase(); if (el.id) s += '#' + el.id; const cls = [...el.classList].slice(0, 3); if (cls.length) s += '.' + cls.join('.');
    if (el.tagName === 'INPUT') s += '[' + el.type + ']'; return s; };
  const kindOf = el => desc(el).replace(/#[\\w-]+/, '') + (el.checked ? ':checked' : '')
    + (el.closest('.menu') ? ' in a menu' : el.closest('.dialog') ? ' in a dialog' : el.closest('.sidebar') ? ' in the sidebar' : '');
  let els = typeof tabStops === 'function' ? tabStops() : [];
  if (extra) for (const e of document.querySelectorAll(extra)) if (!els.includes(e) && e.getClientRects().length) els.push(e);
  // the control that has the focus now goes last: its look without the focus is read while another one has it
  const now = document.activeElement; if (els.includes(now)) els = els.filter(e => e !== now).concat(now);
  const results = [], skipped = [];
  for (const el of els) {
    const targets = [el, el.nextElementSibling, el.parentElement, el.parentElement && el.parentElement.parentElement].filter(t => t && t.nodeType === 1);
    const before = targets.map(look);
    el.focus({ focusVisible: true });
    if (document.activeElement !== el) { skipped.push(desc(el)); continue; }
    const fv = el.matches(':focus-visible'), inds = [];
    targets.forEach((t, i) => {
      if (!shows(t)) return;
      const a = look(t), b = before[i], own = t === el, on = own ? 'itself' : desc(t);
      const outside = bgOf(t.parentElement || t), inner = bgOf(t);
      const vs = (colour, offset) => { const c = parse(colour); if (!c) return null;
        const against = offset >= 2 ? [outside] : offset < 0 ? [inner] : [outside, inner];
        return Math.min(...against.map(g => ratio(over(c, g), g))); };
      // an indicator drawn from off to off + w around t: its contrast, or 0 when clipped to fewer than three sides
      const add = (how, colour, offset, off, w) => { const r = vs(colour, offset); if (r == null) return;
        const n = sidesShown(t, off, w); inds.push(n >= 3 ? { how: how + ' on ' + on, ratio: r } : { how: how + ' on ' + on + ' clipped to ' + n + ' side(s)', ratio: 0 }); };
      if (a.os !== 'none' && a.os !== 'hidden' && a.ow >= 1 && (own || a.os !== b.os || a.oc !== b.oc || a.ow !== b.ow)) add('outline', a.oc, a.oo, a.oo, a.ow);
      if (a.bs !== b.bs) {
        const was = new Set(shadows(b.bs).map(s => JSON.stringify(s)));
        for (const s of shadows(a.bs)) if (!was.has(JSON.stringify(s)) && s.blur === 0 && s.spread >= 1)
          s.inset ? add('ring', s.color, -1, -s.spread, s.spread) : add('ring', s.color, 0, 0, s.spread);
      }
      if (a.bc !== b.bc && a.bw >= 1 && a.bst !== 'none' && a.bst !== 'hidden') add('border', a.bc, 0, -a.bw, a.bw);
    });
    const best = inds.sort((x, y) => y.ratio - x.ratio)[0] || null;
    results.push({ el: desc(el), kind: kindOf(el), fv, ratio: best ? best.ratio : 0, how: best ? best.how : 'nothing' });
  }
  const kinds = {};
  for (const r of results) if (!kinds[r.kind] || r.ratio < kinds[r.kind].ratio || !r.fv) kinds[r.kind] = r;
  const fails = results.filter(r => !r.fv || r.ratio < 3).map(r => r.el + ': ' + (!r.fv ? 'not :focus-visible' : r.how === 'nothing' ? 'no focus indicator' : r.how + ' ' + r.ratio.toFixed(2) + ':1'));
  const missing = want.filter(sel => !els.some(e => e.matches(sel)));
  return { n: results.length, kinds: Object.values(kinds).map(r => ({ kind: r.kind, ratio: Math.round(r.ratio * 100) / 100, how: r.how })), fails: [...new Set(fails)], missing, skipped };`;

/** measure with the page focused: a hidden window's page never is, and then neither :focus nor :focus-visible
 *  holds, so the DevTools protocol's focus emulation stands in for the window's focus while it measures. Then
 *  `o.press` (Tab by default) puts the page in keyboard mode; o: { press, extra, want } */
async function measure(win, o = {}) {
  const dbg = win.wc.debugger, mine = !dbg.isAttached();
  if (mine) dbg.attach("1.3");
  try {
    await dbg.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
    await win.press(o.press || "Tab");
    return await win.js(MEASURE(o));
  } finally {
    try { await dbg.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: false }); } catch { /* the page went */ }
    if (mine) try { dbg.detach(); } catch { /* detached already */ }
  }
}

module.exports = { measure, MEASURE };
