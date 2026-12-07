/* XSAMPLE: a generic extra scenario file (contract 1), used by npm run test:screens-ui from a copy
 * outside the repo. It uses every part of the contract: the run, window and document hooks, a prelude,
 * a boot whose GET /api/app lists one id and serves its ui.css and ui.js, a group route, a transform, a
 * declared hold of the first GET /api/state, a win.hold with release, a win.reload(), a part crop, and
 * two keys added by its script. Every text in it carries the marker XSAMPLE. */
"use strict";
const path = require("path");
const say = (text) => process.stdout.write("@@screens " + JSON.stringify({ type: "log", text }) + "\n");
const hook = (name) => say("XHOOK " + name);
const input = (f) => path.join(__dirname, "extra-sample", f);

const card = `go('missing'); const b = document.getElementById('page-body');
  b.innerHTML = '<div id="xsample-card"><h3>' + t('xsample.title') + '</h3><p>' + t('xsample.note') + '</p><p id="xsample-data"></p></div>';
  return true;`;
const hasCard = async (win) => (await win.js(`const c = document.getElementById('xsample-card'); return !!c && c.textContent.includes('XSAMPLE')`)) || "the XSAMPLE card is not shown";

module.exports = {
  contract: 1,
  group: { id: "xsample", title: "XSAMPLE generic extra group", out: "xsample", inputs: ["extra-sample/ui.js", "extra-sample/ui.css"],
           provenance: { sample: "XSAMPLE", build: 1 } },
  prelude: "extra-sample/ui.js",
  boots: {
    xs: {
      routes: {
        "GET /api/app": { transform: (_q, res) => ({ ...res, json: { ...(res.json || {}), addons: ["xsample"] } }) },
        "GET /addons/xsample/ui.css": { file: input("ui.css"), type: "text/css; charset=utf-8" },
        "GET /addons/xsample/ui.js": { file: input("ui.js"), type: "text/javascript; charset=utf-8" },
      },
    },
  },
  routes: {
    "GET /api/xsample/data": () => ({ json: { label: "XSAMPLE data from the group route" } }),
    "GET /api/prefs": { transform: (_q, res) => ({ ...res, json: { ...(res.json || {}), xsampleSeen: true } }) },
  },
  async setupRun(run) { hook("setupRun"); run.log("XSAMPLE setupRun on profile " + run.profile); },
  async setupWindow() { hook("setupWindow"); },
  async setupDocument(win) { hook("setupDocument"); await win.tick(1000); },
  async teardownWindow() { hook("teardownWindow"); },
  async teardownRun() { hook("teardownRun"); },
  states: [
    { id: "XSAMPLE-LOADING", kind: "page", profile: "typical", layers: ["core"], fresh: true, hold: ["GET /api/state"], covers: ["xsample:loading"],
      async enter(win) { hook("enter XSAMPLE-LOADING"); await win.held("GET /api/state").waitFor(1); },
      assert: async (win) => (await win.js(`return typeof DATA === 'undefined' || DATA === null || DATA === undefined`)) || "the XSAMPLE data arrived" },
    { id: "XSAMPLE-CARD", kind: "page", profile: "typical", layers: ["core"], boot: "xs", covers: ["xsample:card"],
      async enter(win) {
        hook("enter XSAMPLE-CARD");
        await win.js(card);
        const h = win.hold("GET /api/xsample/data");
        await win.js(`fetch('/api/xsample/data').then(r => r.json()).then(j => { document.getElementById('xsample-data').textContent = j.label; }); return true;`);
        await h.waitFor(1);
        h.release();
      },
      assert: async (win) => (await hasCard(win)) === true && (await win.js(`return document.getElementById('xsample-data').textContent.includes('XSAMPLE')`)) || "the XSAMPLE data is not shown" },
    { id: "XSAMPLE-RELOAD", kind: "page", profile: "typical", layers: ["core"], boot: "xs", covers: ["xsample:reload"],
      async enter(win) {
        hook("enter XSAMPLE-RELOAD");
        await win.reload();
        const r = await win.js(`return { prelude: window.__xsamplePrelude, loaded: !!window.__xsampleLoaded, seen: PREFS.xsampleSeen }`);
        say(`XROW reload ${r.prelude === 1 && r.loaded && r.seen ? "ok" : "FAIL"} ${JSON.stringify(r)}`);
        await win.js(card);
      },
      assert: hasCard },
    { id: "XSAMPLE-PART", kind: "part", profile: "typical", layers: ["core"], boot: "xs", crop: "#xsample-card", covers: ["xsample:part"],
      async enter(win) { hook("enter XSAMPLE-PART"); await win.js(card); },
      assert: hasCard },
  ],
  missing: [],
};
