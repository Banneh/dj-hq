/* The pre-navigation hook of the screens runner: a preload that runs in the page's main world
 * (contextIsolation off for capture windows only) before the first script of every document. It
 * installs, in this order: the page clock; console and error capture; the text instrumentation
 * (wrapping t, th, tn, tnh and I18N.add of web/i18n.js as soon as that script has run, before the
 * dictionaries and web/app.js); the rules that switch off animations, transitions and the caret; the
 * group's prelude. Its settings for this document come from the runner over a synchronous message.
 * Everything it exposes lives on window.__screens (not enumerable). */
"use strict";
const { ipcRenderer } = require("electron");
const CFG = ipcRenderer.sendSync("screens:config") || {};

(function () {
  const W = window;
  const S = {};
  Object.defineProperty(W, "__screens", { value: S, enumerable: false });
  S.cfg = CFG;

  // the capture window is hidden, the user's window is not: the page sees a visible document
  // (refreshPlaylist and other start-up work skip a hidden one)
  try {
    Object.defineProperty(Document.prototype, "hidden", { get: () => false, configurable: true });
    Object.defineProperty(Document.prototype, "visibilityState", { get: () => "visible", configurable: true });
    Document.prototype.hasFocus = function () { return true; };
  } catch { /* left as it is */ }

  // ---------------- 1. the page clock ----------------
  const RealDate = W.Date;
  const realSetTimeout = W.setTimeout.bind(W), realClearTimeout = W.clearTimeout.bind(W);
  const origin = Number(CFG.instant) || RealDate.now();
  let now = origin, seq = 0, flushQueued = false;
  const timers = new Map();   // id → { at, fn, args, every, seq, delay }
  const ran = [];             // { delay, at } of every timer that ran (the boot's long ones are checked)
  function FakeDate(...a) {
    if (!new.target) return new RealDate(now).toString();
    return a.length ? new RealDate(...a) : new RealDate(now);
  }
  FakeDate.now = () => now;
  FakeDate.parse = RealDate.parse;
  FakeDate.UTC = RealDate.UTC;
  FakeDate.prototype = RealDate.prototype;
  Object.defineProperty(FakeDate.prototype, "constructor", { value: FakeDate, configurable: true, writable: true });
  W.Date = FakeDate;
  try { Object.defineProperty(W.performance, "now", { value: () => now - origin, configurable: true }); } catch { /* left real */ }
  const due = () => { for (const t of timers.values()) if (t.at <= now) return true; return false; };
  function queueFlush() {
    if (flushQueued || !due()) return;
    flushQueued = true;
    realSetTimeout(() => { flushQueued = false; runDue(now); }, 0);
  }
  function nextDue(limit) {
    let best = null;
    for (const [id, t] of timers) if (t.at <= limit && (!best || t.at < best[1].at || (t.at === best[1].at && t.seq < best[1].seq))) best = [id, t];
    return best;
  }
  function runOne(id, t) {
    if (t.every != null) { t.at = Math.max(t.at + Math.max(1, t.every), now); t.seq = ++seq; }
    else timers.delete(id);
    ran.push({ delay: t.delay, at: now - origin });
    try { typeof t.fn === "function" ? t.fn(...t.args) : (0, eval)(String(t.fn)); }
    catch (e) { capture("exception", e && e.stack || String(e)); }
  }
  /** run what is due at the current time (one round; an interval due again now waits for the next) */
  function runDue(limit) {
    const round = [...timers].filter(([, t]) => t.at <= limit).sort((a, b) => a[1].at - b[1].at || a[1].seq - b[1].seq);
    for (const [id, t] of round) if (timers.get(id) === t && t.at <= limit) runOne(id, t);
    queueFlush();
  }
  const add = (fn, ms, args, every) => { const id = ++seq; const d = Math.max(0, Number(ms) || 0); timers.set(id, { at: now + d, fn, args, every: every ? d : null, seq: id, delay: d }); queueFlush(); return id; };
  W.setTimeout = (fn, ms, ...args) => add(fn, ms, args, false);
  W.setInterval = (fn, ms, ...args) => add(fn, ms, args, true);
  W.clearTimeout = W.clearInterval = (id) => { timers.delete(id); };

  // in-flight fetch and XHR of the page (the runner also counts on its side)
  let pending = 0;
  const realFetch = W.fetch.bind(W);
  W.fetch = function (...a) { pending++; return realFetch(...a).finally(() => { pending--; }); };
  const XO = W.XMLHttpRequest.prototype.open, XS = W.XMLHttpRequest.prototype.send;
  W.XMLHttpRequest.prototype.send = function (...a) { pending++; this.addEventListener("loadend", () => { pending--; }, { once: true }); return XS.apply(this, a); };
  void XO;
  const settleLite = async () => { for (let i = 0; i < 400 && pending > 0; i++) await new Promise((r) => realSetTimeout(r, 5)); await new Promise((r) => realSetTimeout(r, 0)); };

  /** move the clock by ms: the timers that fall due run in order, each after the page settled */
  S.tick = async (ms) => {
    const target = now + Math.max(0, Number(ms) || 0);
    for (let guard = 0; guard < 100000; guard++) {
      const n = nextDue(target);
      if (!n) break;
      if (n[1].at > now) now = n[1].at;
      runOne(n[0], n[1]);
      await settleLite();
    }
    now = target;
    return now - origin;
  };
  S.clock = () => ({ now, origin, due: due(), timers: timers.size, ran: ran.slice() });

  // ---------------- 2. console and error capture ----------------
  const errors = [];
  function capture(kind, text) { errors.push({ kind, text: String(text).slice(0, 2000), at: now - origin }); }
  const ce = W.console.error.bind(W.console);
  W.console.error = (...a) => { capture("console.error", a.map((x) => (x && x.stack) || (typeof x === "object" ? safeJson(x) : String(x))).join(" ")); ce(...a); };
  W.addEventListener("error", (e) => {
    // a resource that failed to load is not a script error (it reaches here only in the capture phase)
    if (e && e.error === undefined && e.target && e.target !== W) return;
    capture("exception", (e.error && e.error.stack) || e.message);
  });
  W.addEventListener("unhandledrejection", (e) => capture("rejection", (e.reason && e.reason.stack) || String(e.reason)));
  // the dictionary's own report of a missing text ("i18n: missing pl app.x"): raw keys, English in Polish
  const missing = [];
  const cw = W.console.warn.bind(W.console);
  W.console.warn = (...a) => {
    const m = /^i18n: missing (en|pl) (\S+)/.exec(String(a[0]));
    if (m) missing.push({ lang: m[1], key: m[2] });
    cw(...a);
  };
  S.i18nMissing = () => missing.slice();
  function safeJson(x) { try { return JSON.stringify(x); } catch { return String(x); } }
  S.errors = (from = 0) => errors.slice(from);
  S.errorCount = () => errors.length;

  // ---------------- 3. text instrumentation ----------------
  /* Each produced text in an attribution render is wrapped in marks of no width: U+2063, the key's
     number in base 3 (U+2061, U+2062, U+2064), U+2063 … the text … U+2063 U+2063. */
  const ATTR = !!CFG.attribution;
  const DIG = ["⁡", "⁢", "⁤"], SEP = "⁣";
  const keyIds = new Map(), keyList = [];
  const idOf = (k) => { if (!keyIds.has(k)) { keyIds.set(k, keyList.length); keyList.push(k); } return keyIds.get(k); };
  const enc = (n) => { let s = ""; do { s = DIG[n % 3] + s; n = Math.floor(n / 3); } while (n > 0); return s; };
  const mark = (k, text) => SEP + enc(idOf(k)) + SEP + text + SEP + SEP;
  const picked = [];   // { key, text, fn } in order
  const adds = [];     // { script, lang, area, keys }
  S.marks = { SEP, DIG };
  S.keyList = () => keyList.slice();
  S.picked = (from = 0) => picked.slice(from);
  S.pickedCount = () => picked.length;
  S.adds = () => adds.slice();
  /** the text without marks */
  S.strip = (s) => String(s).replace(/[⁡-⁤]/g, "");
  function flat(prefix, obj, out) {
    for (const [k, v] of Object.entries(obj || {})) {
      const key = prefix + "." + k;
      if (typeof v === "string" || (v && typeof v === "object" && Object.keys(v).length && Object.keys(v).every((f) => ["one", "few", "many", "other"].includes(f)))) out.push(key);
      else if (v && typeof v === "object" && !Array.isArray(v)) flat(key, v, out);
    }
    return out;
  }
  let wrapped = false;
  function tryWrap() {
    if (wrapped) return true;
    let i18n;
    try { i18n = I18N; } catch { return false; }   // eslint-disable-line no-undef
    if (!i18n || typeof W.t !== "function" || typeof W.th !== "function" || typeof W.tn !== "function" || typeof W.tnh !== "function") return false;
    wrapped = true;
    for (const fn of ["t", "th", "tn", "tnh"]) {
      const orig = W[fn];
      W[fn] = function (key, ...rest) {
        const out = orig.call(this, key, ...rest);
        picked.push({ key: String(key), text: String(out), fn });
        return ATTR && typeof out === "string" && out !== "" ? mark(String(key), out) : out;
      };
    }
    const origAdd = i18n.add;
    i18n.add = function (lang, area, obj) {
      const sc = document.currentScript;
      adds.push({ script: sc && sc.src ? new URL(sc.src, location.href).pathname : "(inline)", lang, area, keys: flat(String(area), obj, []) });
      return origAdd.call(this, lang, area, obj);
    };
    S.wrappedAt = document.scripts.length;
    return true;
  }
  S.instrumented = () => wrapped;
  // the parser runs a microtask checkpoint before each script: the observer sees web/i18n.js done
  // before the next script (the first dictionary) runs
  const mo = new MutationObserver(() => { if (tryWrap()) mo.disconnect(); });
  mo.observe(document, { childList: true, subtree: true });
  document.addEventListener("DOMContentLoaded", tryWrap);

  // DOM changes, for idle (two animation frames without one)
  let domVersion = 0;
  new MutationObserver(() => { domVersion++; }).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });

  /** what idle waits for, across two animation frames */
  S.idleProbe = () => new Promise((resolve) => {
    const before = domVersion;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const fonts = !document.fonts || document.fonts.status === "loaded";
      resolve({ pending, due: due(), fonts, domChanged: domVersion !== before, ready: document.readyState });
    }));
  });

  // ---------------- 4. no animations, transitions or caret ----------------
  const css = "*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;animation-iteration-count:1!important;" +
    "transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}";
  const style = document.createElement("style");
  style.setAttribute("data-screens", "");
  style.textContent = css;
  const put = () => { (document.head || document.documentElement).appendChild(style); };
  if (document.documentElement) put(); else document.addEventListener("readystatechange", put, { once: true });

  // ---------------- 5. the group's prelude ----------------
  if (CFG.prelude) {
    try { (0, eval)(CFG.prelude + "\n//# sourceURL=screens-prelude.js"); }
    catch (e) { capture("exception", "prelude: " + ((e && e.stack) || e)); }
  }
})();
