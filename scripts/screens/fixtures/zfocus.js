/* Fixture group for npm run test:screens-ui: the focus indicator of the app's real controls, measured in the
 * rendered page by scripts/screens/focus-ring.js (rows FOC-<area> <palette>-<mode>). Layers core and palettes give
 * the six palette and mode blocks (Cue, Waveform and Afterhours, light and dark). Each state brings up one area:
 * Settings with the sync card and What is synced open (switches, fields, lists, the sidebar), the shortcut editor
 * (keys, the piano, the modifier chips), Track analysis on its cue tab (the list's filter, rows, pads), the
 * differences dialog (radios, summaries, Apply), a menu of a track row, a confirmation with a red button, and the
 * pages Missing, Downloads, Collection and Prepare as they open.
 * Every control the keyboard reaches there must show a focus indicator of 3:1 or more against what it touches;
 * `want` names controls that must be among the measured ones, so a state cannot pass by measuring nothing. */
"use strict";
const { measure } = require("../focus-ring");
const { settled } = require("../scenario-lib");
const syn = require("./syn/support");
const K = require("./key/lib");

const say = (text) => process.stdout.write("@@screens " + JSON.stringify({ type: "log", text }) + "\n");
const row = (id, ok, detail) => say(`ROW ${id} ${ok ? "ok" : "FAIL"} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
const RES = new WeakMap();   // per window: the last measure

/** a state of area `id`: `enter` brings it up, then every control is measured; o: { press, extra, want, min, routes } */
const area = (id, enter, o = {}) => ({
  id, kind: "page", profile: "typical", layers: ["core", "palettes"], covers: ["zf:" + id], ...(o.routes ? { routes: o.routes } : {}),
  async enter(win) { await enter(win); RES.set(win, await measure(win, o)); },
  async assert(win) {
    const r = RES.get(win), tag = `${id} ${win.palette}-${win.mode}`;
    if (!r) { row(tag, false, "not measured"); return "not measured"; }
    const low = r.kinds.slice().sort((a, b) => a.ratio - b.ratio)[0];
    const good = !r.fails.length && !r.missing.length && r.n >= (o.min || 3);
    row(tag, good, good ? `${r.n} controls, ${r.kinds.length} kinds, lowest ${low ? `${low.ratio}:1 (${low.kind}, ${low.how})` : "none"}`
      : { n: r.n, fails: r.fails.slice(0, 15), missing: r.missing, skipped: r.skipped.slice(0, 5) });
    return good || `focus indicators: ${r.fails.slice(0, 6).join("; ")}${r.missing.length ? "; not measured: " + r.missing.join(", ") : ""}`;
  },
});

module.exports = {
  contract: 1,
  group: { id: "zfocus", title: "Focus indicator fixtures" },
  prelude: "fixtures/key/prelude.js",   // nothing sounds on Track analysis (harmless elsewhere)
  setupDocument: settled,
  states: [
    area("FOC-settings", async (win) => {
      await syn.fixture(win, "synced", "settings");
      await win.js(`const d = document.querySelector('.sync-what'); if (!d) throw new Error('no What is synced'); d.open = true; SYNC.whatOpen = true; return true;`);
      await win.idle();
    }, { want: [".sync-what > summary", ".st-switch input", "#st-inbox", ".select-wrap select", ".st-toc button", ".lib-row select"], min: 20 }),
    area("FOC-shortcuts", async (win) => {
      await win.js(`openShortcuts(); return true;`);
      await win.waitFor(".dialog .kb-key");
      await win.idle();
    }, { want: [".kb-key", ".kb-pk.w", ".kb-pk.b", ".kb-mod"], min: 20 }),
    area("FOC-keys", async (win) => {
      await K.open(win, { tab: "cue", part: "cue", file: "same" });
      await K.freeze(win);
    }, { routes: K.routes(), extra: "#kp-list .kp-row", want: ["#ka-show", ".kp-row", ".kp-row.on", ".kc-pad"], min: 10 }),
    area("FOC-review", async (win) => {
      await syn.fixture(win, "conflicts", "settings");
      await win.js(`syncReview(); return true;`);
      await win.waitFor("!!(SYNC.rev && SYNC.rev.items)");
      await win.js(`syncRevPick(0, 'remote'); return true;`);
      await win.idle();
    }, { want: [".dialog input[type=radio]", ".dialog input[type=radio]:checked", ".dialog .sync-cf-bulk > summary", ".dialog .btn-primary", ".dialog [data-close]"], min: 8 }),
    area("FOC-menu", async (win) => {
      await win.js(`go('all'); return true;`);
      await win.idle();
      await win.click("#page-body .tr .more");
      await win.waitFor(".menu.show .menu-item");
      await win.idle();
    }, { press: "Down", extra: ".menu.show .menu-item", want: [".menu .menu-item", ".search input", ".nav-item"], min: 3 }),
    area("FOC-confirm", async (win) => {
      await win.js(`uiConfirm({ title: t('discover.signOut.title'), body: '<p>' + th('discover.signOut.body') + '</p>', ok: t('discover.signOut.ok'), danger: true }); return true;`);
      await win.waitFor(".dialog .btn-danger");
      await win.idle();
    }, { want: [".dialog .btn-danger", ".dialog [data-close]"], min: 2 }),
    // more pages as they open on the profile's data: their own controls (chips, row buttons, the folder tree)
    ...[["FOC-missing", "missing", ["#page-body .tr .more"]], ["FOC-inbox", "inbox", ["#page-body button"]], ["FOC-collection", "collection", ["#page-body button"]],
        ["FOC-prepare", "prepare", ["#page-body .btn"]]].map(([id, page, want]) => area(id, async (win) => {
      await win.js(`go(${JSON.stringify(page)}); return true;`);
      await win.idle();
    }, { want, min: 10 })),
  ],
  missing: [],
};
