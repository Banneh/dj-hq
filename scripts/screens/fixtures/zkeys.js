/* Fixture group for npm run test:screens-ui: string coverage (rows K1 to K3), the clip finding, and the
 * proof that attribution marks change neither the text nor its placement (a bidi text and a clipped
 * label). The keys come from a served script (fixtures/zkeys/ui.js) loaded by the app's own host loader. */
"use strict";
const path = require("path");
const here = (f) => path.join(__dirname, "zkeys", f);
const body = (html) => `go('missing'); const b = document.getElementById('page-body'); b.innerHTML = ${html}; b.scrollTop = 0; return true;`;
const there = (sel) => async (win) => (await win.js(`return !!document.querySelector(${JSON.stringify(sel)})`)) || `${sel} is not there`;

module.exports = {
  contract: 1,
  group: { id: "zkeys", title: "String coverage fixtures" },
  boots: {
    default: {
      routes: {
        "GET /api/app": { transform: (_q, res) => ({ ...res, json: { ...(res.json || {}), addons: ["zkeys"] } }) },
        "GET /addons/zkeys/ui.css": () => ({ text: "/* none */", type: "text/css" }),
        "GET /addons/zkeys/ui.js": { file: here("ui.js"), type: "text/javascript; charset=utf-8" },
      },
    },
  },
  states: [
    { id: "K1", kind: "page", profile: "typical", layers: ["core", "min"], covers: ["zk:same"],
      async enter(win) {
        await win.js(body("'<h2 id=\"zk1\">' + t('zk.same1') + '</h2>'"));
        await win.js(`const gone = document.createElement('div'); gone.textContent = t('zk.same2'); document.body.appendChild(gone); gone.remove(); return true;`);
      },
      assert: there("#zk1") },
    { id: "K2", kind: "page", profile: "typical", layers: ["core"], covers: ["zk:hidden"],
      async enter(win) {
        await win.js(body(`'<div id="zk2"><p style="position:absolute;left:-5000px">' + t('zk.off') + '</p><p><span title="' + esc(t('zk.title')) + '">x</span></p><p id="zkr">' + t('zk.replaced') + '</p><p>' + t('zk.ok') + '</p></div>'`));
        await win.js(`document.getElementById('zkr').textContent = 'Other words'; return true;`);
      },
      assert: there("#zk2") },
    { id: "K-bidi", kind: "page", profile: "typical", layers: ["core"], covers: ["zk:bidi"],
      async enter(win) {
        await win.js(body(`'<div id="zkb"><p dir="auto" style="font-size:18px">' + t('zk.bidi') + '</p>'
          + '<div id="zkc" style="width:120px;white-space:nowrap;overflow:hidden;border:1px solid currentColor">' + t('zk.clip') + '</div></div>'`));
      },
      assert: there("#zkb") },
    // offscreen: a floating menu and a fixed button past the window's edge are findings; a menu drawn in
    // the page's flow (as a text sheet draws task panels) below the fold of a scrolling page is not, nor a
    // button parked outside the window, nor one that a box hiding its overflow cuts inside the window
    { id: "K-off", kind: "page", profile: "typical", layers: ["core"], covers: ["zk:off"],
      async enter(win) {
        await win.js(body(`'<div id="zko">' + Array.from({ length: 30 }, (_, i) => '<div class="menu zk-flow" style="position:static;opacity:1;transform:none;margin:8px 0">row ' + i + '</div>').join('')
          + '<div class="menu zk-float" style="position:fixed;left:' + (innerWidth - 60) + 'px;top:40px;width:200px;opacity:1;transform:none;display:block">' + t('zk.ok') + '</div>'
          + '<button class="btn zk-edge" style="position:fixed;left:' + (innerWidth - 40) + 'px;top:120px;width:160px">edge</button>'
          + '<button class="btn zk-parked" style="position:fixed;left:-5000px;top:120px;width:160px">parked</button>'
          + '<div style="position:fixed;left:' + (innerWidth - 300) + 'px;top:200px;width:200px;height:60px;overflow:hidden"><button class="btn zk-cut" style="width:600px">cut</button></div></div>'`));
      },
      assert: there("#zko") },
    { id: "K3-fail", kind: "page", profile: "typical", layers: ["core"], covers: ["zk:fail"],
      async enter(win) { await win.js(body("'<p>' + t('zk.ok') + '</p>'")); },
      assert: async () => "this state's assert fails on purpose (row K3)" },
  ],
  missing: [],
};
