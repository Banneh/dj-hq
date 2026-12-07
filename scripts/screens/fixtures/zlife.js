/* Fixture group for npm run test:screens-ui: the document lifecycle (rows LC1 to LC6) and frame
 * identity (row ID1). Each state reports its row as a log line "ROW <id> ok|FAIL <detail>"; its
 * assert holds whenever the page is there, so a failing row never hides behind a missing frame. */
"use strict";
const path = require("path");
const say = (text) => process.stdout.write("@@screens " + JSON.stringify({ type: "log", text }) + "\n");
const row = (id, ok, detail) => say(`ROW ${id} ${ok ? "ok" : "FAIL"} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const here = (f) => path.join(__dirname, "zlife", f);
const pageThere = async (win) => (await win.js(`return !!document.body`)) || "no page";
const apiLog = (win) => win.requests().filter((r) => r.path.startsWith("/api/") || r.path.startsWith("/addons/")).map((r) => `${r.method} ${r.path}`);

/** what each new document must show (row LC3) */
async function docChecks(win, mark) {
  const r = await win.js(`const c = window.__screens.clock();
    return { origin: c.origin, picked: window.__screens.pickedCount(), firstKey: (window.__screens.picked()[0] || {}).key || null,
      capture: !/native code/.test(String(console.error)) && typeof window.__screens.errorCount === 'function',
      mark: APP && APP.xmark, prelude: window.__preludeRuns };`);
  const CLOCK = require("../profiles").CLOCK.typical;
  const ok = r.origin === CLOCK && r.picked > 0 && r.capture && r.mark === mark && r.prelude === 1;
  return { ok, r };
}

module.exports = {
  contract: 1,
  group: { id: "zlife", title: "Lifecycle fixtures" },
  prelude: "fixtures/zlife/prelude.js",
  boots: {
    default: { routes: { "GET /api/app": { transform: (_q, res) => ({ ...res, json: { ...(res.json || {}), xmark: "default" } }) } } },
    other: { routes: { "GET /api/app": { transform: (_q, res) => ({ ...res, json: { ...(res.json || {}), xmark: "other" } }) } } },
    addon: {
      routes: {
        "GET /api/app": { transform: (_q, res) => ({ ...res, json: { ...(res.json || {}), addons: ["xtest"] } }) },
        "GET /addons/xtest/ui.css": { file: here("ui.css"), type: "text/css; charset=utf-8" },
        "GET /addons/xtest/ui.js": { file: here("ui.js"), type: "text/javascript; charset=utf-8" },
      },
    },
    lc6: { routes: { "GET /lang/en/common.js": { transform: (_q, res) => ({ ...res, text: "window.__lc6 = t('app.nav.missing');\n" + res.text }) } } },
  },
  async setupDocument(win) {
    await win.js(`window.__lc6timer = window.__screens.clock().ran.some(r => r.delay === 12000); return true;`);
  },
  states: [
    { id: "LC-1", kind: "page", profile: "typical", layers: ["core"], fresh: true, hold: ["GET /api/state"],
      async enter(win) {
        const h = win.held("GET /api/state");
        await h.waitFor(1);
        await win.idle();
        const api = apiLog(win);
        row("LC1", JSON.stringify(api) === JSON.stringify(["GET /api/prefs", "GET /api/app", "GET /api/state"]) && h.count() === 1, api);
      },
      assert: async (win) => (await win.js(`return typeof DATA === 'undefined' || DATA === null || DATA === undefined`)) || "the data arrived" },
    { id: "LC-2", kind: "page", profile: "typical", layers: ["core"], boot: "addon",
      async enter(win) {
        const api = apiLog(win);
        const i = (p) => api.indexOf(p);
        const runs = await win.js(`return window.__xtestRuns || 0`);
        const ok = i("GET /api/app") >= 0 && i("GET /api/app") < i("GET /addons/xtest/ui.css") && i("GET /addons/xtest/ui.css") < i("GET /addons/xtest/ui.js") &&
          i("GET /addons/xtest/ui.js") < i("GET /api/state") && runs === 1;
        row("LC2", ok, { order: api.slice(0, 6), runs });
      },
      assert: pageThere },
    { id: "LC-3a", kind: "page", profile: "typical", layers: ["core"],
      async enter(win) {
        await win.reload();
        const a = await docChecks(win, "default");
        row("LC3-reload", a.ok, a.r);
      },
      assert: pageThere },
    { id: "LC-3b", kind: "page", profile: "typical", layers: ["core"], boot: "other",
      async enter(win) { const a = await docChecks(win, "other"); row("LC3-boot", a.ok, a.r); },
      assert: pageThere },
    { id: "LC-4a", kind: "page", profile: "typical", layers: ["core"],
      async enter(win) {
        const h = win.hold("GET /api/lc4-held");
        await win.js(`window.__lc4 = 1; fetch('/api/lc4-held').then(r => r.text()); return true;`);
        await h.waitFor(1);
      },
      assert: pageThere },
    { id: "LC-4b", kind: "page", profile: "typical", layers: ["core"],
      async enter(win) { const v = await win.js(`return window.__lc4 === undefined`); row("LC4", v, v ? "the next state's document is new" : "the document was kept"); },
      assert: pageThere },
    { id: "LC-5", kind: "page", profile: "typical", layers: ["core"],
      routes: { "GET /api/lc5-slow": async () => { await sleep(1500); return { json: { slow: 1 } }; } },
      async enter(win) {
        const h = win.hold("GET /api/lc5-held");
        await win.js(`fetch('/api/lc5-held').catch(() => {}); fetch('/api/lc5-slow').then(r => r.json()).then(j => { window.__slow = j; }); return true;`);
        await h.waitFor(1);
        const t0 = Date.now();
        await win.idle();
        const dt = Date.now() - t0;
        const slow = await win.js(`return !!window.__slow`);
        row("LC5", dt >= 1200 && slow && h.count() === 1, { waited: dt, slowAnswered: slow, held: h.count() });
      },
      assert: pageThere },
    { id: "LC-6", kind: "page", profile: "typical", layers: ["core"], boot: "lc6",
      async enter(win) {
        const r = await win.js(`return { first: (window.__screens.picked()[0] || {}).key, timer: window.__lc6timer, value: window.__lc6 }`);
        row("LC6", r.first === "app.nav.missing" && r.timer === true, r);
      },
      assert: pageThere },
    { id: "LC-ID1", kind: "page", profile: "typical", layers: ["core", "focus"], covers: ["zlife:item"],
      async enter(win) { await win.js(`go('missing'); return true;`); },
      assert: pageThere },
  ],
  missing: [],
};
