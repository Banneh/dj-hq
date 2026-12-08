/* The `win` object a scenario sees (S9 of the screens runbook): one hidden window with its own
 * session, its route filter and the page clock of its document.
 *
 *   js(code)          evaluates in the page: a string is the body of an async function (use `return`),
 *                     a function is called; returns a JSON value, texts without attribution marks;
 *                     sandbox paths in the code reach the page shown, shown paths in the result come
 *                     back real (S16)
 *   waitFor(x)        a selector, or an expression, until it holds (10 s)
 *   idle()            no navigation, no request in flight (held ones aside), fonts ready, no timer due,
 *                     the DOM unchanged across two animation frames; never moves the clock; 10 s
 *   tick(ms)          moves the page clock; the timers that fall due run in order; then idle()
 *   press(key)        a key as the keyboard sends it ("Escape", "Tab", "Shift+Tab", "Enter", "a"): key down,
 *                     the character it types (Enter's too, so a focused button acts on it), key up
 *   click(selector)   a click as the mouse makes it (detail 1, so no keyboard focus ring)
 *   reload()          a new document (the same boot and state routes)
 *   route(key, h)     a route until the state ends
 *   hold(key), held(key), requests()
 * Properties: lang, mode, palette, profile, window, titlebar, layer. */
"use strict";
const path = require("path");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** how long idle() waits for requests to the run's own server when nothing else is busy */
const REQUEST_PATIENCE = 60000;
const MARKS = /[⁡-⁤]/g;
function strip(v) {
  if (typeof v === "string") return v.replace(MARKS, "");
  if (Array.isArray(v)) return v.map(strip);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, strip(x)]));
  return v;
}

const KEYS = { Escape: "Escape", Esc: "Escape", Enter: "Enter", Return: "Enter", Tab: "Tab", Space: "Space", Up: "Up", Down: "Down", Left: "Left", Right: "Right",
  ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", Backspace: "Backspace", Delete: "Delete", Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown" };

class Win {
  constructor({ browserWindow, filter, index }) {
    this.bw = browserWindow;
    this.wc = browserWindow.webContents;
    this.filter = filter;
    this.index = index;
    this.lang = "en"; this.mode = "light"; this.palette = "cue"; this.profile = "typical"; this.window = "1440x900"; this.titlebar = "inset"; this.layer = "core";
    this._reload = null;   // set by the worker: opens the same document again
  }
  /** with shown paths (S16) the page holds a user's paths: the code goes to the page with every real
   *  sandbox path shown, and the result comes back with every shown path real, as the filter does */
  async js(code) {
    const P = this.filter && this.filter.ctx && this.filter.ctx.paths;
    let src = typeof code === "function" ? `(${code})()` : `(async () => { ${code} })()`;
    if (P) src = P.codeToShown(src);
    const v = strip(await this.wc.executeJavaScript(src, true));
    return P ? P.deepToReal(v).value : v;
  }
  /** raw evaluation, marks kept (the runner's own checks) */
  raw(expr) { return this.wc.executeJavaScript(expr, true); }
  async waitFor(x, ms = 10000) {
    const t0 = Date.now();
    const P = this.filter && this.filter.ctx && this.filter.ctx.paths;
    const probe = `(() => { const s = ${JSON.stringify(P ? P.toShown(String(x)) : String(x))}; let sel = true; try { document.querySelector(s); } catch { sel = false; }
      if (sel) return !!document.querySelector(s); try { return !!(0, eval)(s); } catch { return false; } })()`;
    for (;;) {
      if (await this.wc.executeJavaScript(probe, true)) return true;
      if (Date.now() - t0 > ms) throw new Error(`waitFor(${String(x).slice(0, 80)}) did not hold within ${ms} ms`);
      await sleep(40);
    }
  }
  /** `ms` for the page; work of the run's own server (requests in flight and nothing else busy) may take
   *  up to REQUEST_PATIENCE, as a slow runner's file scan does */
  async idle(ms = 10000) {
    const t0 = Date.now();
    let last = "";
    for (;;) {
      const ti = Date.now();
      const busy = [];
      const held = this.filter.heldCount();
      if (this.wc.isLoadingMainFrame() && held === 0) busy.push("navigation");
      if (this.filter.inflight > 0) busy.push(`${this.filter.inflight} request(s) in flight`);
      let p;
      try { p = await Promise.race([this.wc.executeJavaScript("window.__screens ? window.__screens.idleProbe() : null", true), sleep(3000).then(() => "timeout")]); }
      catch (e) { p = null; busy.push("page: " + e.message); }
      if (p === "timeout") busy.push("no animation frame");
      else if (!p) busy.push("page not instrumented yet");
      else {
        if (p.pending > held) busy.push(`${p.pending - held} page fetch(es)`);
        if (p.due) busy.push("a timer is due");
        if (!p.fonts) busy.push("fonts loading");
        if (p.domChanged) busy.push("the DOM changed");
      }
      if (!busy.length) return true;
      last = busy.join(", ");
      // what the waiting was for (ms per reason, counts left out), kept in the frame's entry
      if (this.waits) for (const b of busy) { const k = b.replace(/\d+ /g, ""); this.waits[k] = (this.waits[k] || 0) + Date.now() - ti + 10; }
      const server = busy.every((b) => /request\(s\) in flight|page fetch/.test(b));
      const limit = server ? Math.max(ms, REQUEST_PATIENCE) : ms;
      if (Date.now() - t0 > limit) throw new Error("idle: still busy after " + Math.round((Date.now() - t0) / 1000) + " s: " + last);
      await sleep(10);
    }
  }
  async tick(ms) {
    await this.wc.executeJavaScript(`window.__screens.tick(${Number(ms) || 0})`, true);
    return this.idle();
  }
  async press(combo) {
    const parts = String(combo).split("+");
    const key = parts.pop();
    const modifiers = parts.map((m) => ({ Shift: "shift", Ctrl: "control", Control: "control", Alt: "alt", Meta: "meta", Cmd: "meta", Mod: process.platform === "darwin" ? "meta" : "control" }[m] || m.toLowerCase()));
    const keyCode = KEYS[key] || key;
    this.wc.sendInputEvent({ type: "keyDown", keyCode, modifiers });
    // the character the key types; Enter's is a carriage return, which is what makes a focused button act on it
    const ch = keyCode === "Enter" ? "\r" : keyCode.length === 1 ? keyCode : "";
    if (ch) this.wc.sendInputEvent({ type: "char", keyCode: ch, modifiers });
    this.wc.sendInputEvent({ type: "keyUp", keyCode, modifiers });
    await sleep(0);
    return this.idle();
  }
  async click(selector) {
    const ok = await this.wc.executeJavaScript(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return false;
      e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, view: window })); return true; })()`, true);
    if (!ok) throw new Error(`click: no element matches ${selector}`);
    return this.idle();
  }
  async reload() { if (!this._reload) throw new Error("reload is not available here"); return this._reload(); }
  route(key, handler) { this.filter.addStateRoute(key, handler); }
  hold(key) { return this.filter.hold(key); }
  held(key) { return this.filter.held(key); }
  requests() { return this.filter.requests().map(({ method, path: p, cls }) => ({ method, path: p, class: cls })); }
}

module.exports = { Win, strip, sleep };
void path;
