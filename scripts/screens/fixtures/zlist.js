/* Fixture group for the shared list parts (web/listkit.js), looked at by eye: a sample page with 60 made-up rows
 * (fixtures/zlist/ui.js, loaded by the app's own host loader) and one state per part. Z1 the Show menu with two
 * filters on, Z2 picked rows (one hidden) with the selection bar over the player bar, Z3 the compact button with
 * a long name in a 280 px panel, Z4 a scrolled list with its header at the top and a sorted column, Z5 the focused
 * row after ↓ and a render.
 *
 *   npm run screens:ux -- --fixture zlist --layer core,min,focus --out <folder> */
"use strict";
const path = require("path");
const here = (f) => path.join(__dirname, "zlist", f);

/** each assert: true, or what is wrong */
const holds = (code) => async (win) => { const r = await win.js(code); return r === true || String(r); };
/** a hidden window's page never has the focus, so :focus and :focus-visible hold nowhere: stand in for it while
 *  a state shows where the keyboard is */
const focused = async (win, on) => {
  const dbg = win.wc.debugger;
  if (!dbg.isAttached()) { if (!on) return; dbg.attach("1.3"); }
  await dbg.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: on });
  if (!on) dbg.detach();
};
const open = async (win, o = "{}") => { await win.js(`zlOpen(${o}); return true;`); await win.idle(); };
/** nothing of the state stays for the next one: the player bar goes, the list is as new */
const leave = async (win) => {
  await focused(win, false);
  await win.js(`closeMenu(); stopPlayer(); ZL_PICK.clear(); ZL_SHOW.set([]); delete PREFS['sort.zlist']; document.getElementById('page-body').scrollTop = 0; return true;`);
  await win.idle();
};

const state = (id, o) => ({ id, kind: "page", profile: "typical", layers: ["core", "min"], covers: ["zl:" + id], leave, ...o });

module.exports = {
  contract: 1,
  group: { id: "zlist", title: "Shared list parts" },
  boots: {
    default: {
      routes: {
        "GET /api/app": { transform: (_q, res) => ({ ...res, json: { ...(res.json || {}), addons: ["zlist"] } }) },
        "GET /addons/zlist/ui.css": () => ({ text: ".thead.zl-tr, .tr.zl-tr { grid-template-columns: 16px minmax(0, 1fr) minmax(0, 1fr) 56px 30px; } .tr.zl-tr { min-height: 48px; }", type: "text/css" }),
        "GET /addons/zlist/ui.js": { file: here("ui.js"), type: "text/javascript; charset=utf-8" },
      },
    },
  },
  states: [
    state("Z1", {
      kind: "menu",
      async enter(win) {
        await focused(win, true);
        await open(win);
        await win.js(`ZL_SHOW.set(['missing']); render(); document.getElementById('show-zlist').click(); return true;`);
        await win.idle();
        await win.js(`MENU.querySelector('[data-show="fresh"]').click(); return true;`);   // chosen in the open menu: it stays
        await win.idle();
      },
      assert: holds(`const m = document.querySelector('.menu.show-pop');
        if (!m || m.getAttribute('role') !== 'menu') return 'the menu is gone after a choice';
        if (m.querySelectorAll('.show-it.checked').length !== 2) return 'two filters are not checked';
        if (document.activeElement.dataset.show !== 'fresh') return 'the focus is not on the chosen item';
        return document.getElementById('show-zlist').getAttribute('aria-expanded') === 'true' || 'the button does not say it is open';`),
    }),
    state("Z2", {
      async enter(win) {
        await open(win);
        await win.js(`PLAYER.path = '/sample/Night Drive.wav'; PLAYER.label = 'Night Drive'; PLAYER.sub = 'Mara Vale'; plEnsure(); plSync();
          ZL_PICK.set(['z1', 'z2', 'z3', 'z4']); ZL_SHOW.set(['have']); render(); return true;`);
        await win.idle();
      },
      assert: holds(`const bar = document.querySelector('.sel-bar'), player = document.getElementById('player'), body = document.getElementById('page-body');
        if (!bar) return 'no selection bar';
        if (ZL_PICK.size !== 3 || ZL_PICK.hidden !== 1) return 'picked ' + ZL_PICK.size + ', hidden ' + ZL_PICK.hidden;
        const b = bar.getBoundingClientRect(), p = player.getBoundingClientRect();
        if (b.bottom > p.top + 0.5) return 'the bar reaches under the player: ' + b.bottom + ' > ' + p.top;
        if (body.getBoundingClientRect().bottom > b.top + 0.5) return 'the list reaches under the bar';
        body.scrollTop = body.scrollHeight;
        const last = [...document.querySelectorAll('.zl-tr[data-key]')].pop().getBoundingClientRect();
        if (last.bottom > b.top + 0.5) return 'the last row stays under the bar';
        body.scrollTop = 0;
        return document.querySelectorAll('.tr.picked[aria-selected="true"]').length === 3 || 'the picked rows are not marked';`),
    }),
    state("Z3", {
      async enter(win) { await open(win, "{ pane: true }"); },
      assert: holds(`const c = document.querySelector('.show-c'), b = c.querySelector('.show-btn'), card = c.parentElement;
        if (b.getBoundingClientRect().right > card.getBoundingClientRect().right + 0.5) return 'the button leaves its panel';
        const tx = b.querySelector('.show-tx');
        return (tx.scrollWidth > tx.clientWidth && b.title.length > tx.clientWidth / 10) || 'the long name is not cut with its whole text in the tooltip';`),
    }),
    state("Z4", {
      async enter(win) {
        await open(win);
        await win.js(`document.getElementById('sort-zlist-bpm').click(); return true;`);
        await win.idle();
        await win.js(`document.getElementById('page-body').scrollTop = 500; return true;`);
        await win.idle();
      },
      assert: holds(`const head = document.querySelector('#zl-list .thead').getBoundingClientRect(), body = document.getElementById('page-body').getBoundingClientRect();
        if (Math.abs(head.top - body.top) > 1) return 'the header is not at the top of the page body: ' + head.top + ' / ' + body.top;
        return document.querySelector('[aria-sort="ascending"] #sort-zlist-bpm') !== null || 'the sorted column does not say so';`),
    }),
    state("Z5", {
      layers: ["core", "min", "focus"],
      async enter(win) {
        await focused(win, true);
        await open(win);
        await win.js(`ZL_NAV.focus('z2'); return true;`);
        await win.press("ArrowDown");
        await win.js(`render(); return true;`);
        await win.idle();
      },
      assert: holds(`const a = document.activeElement;
        if (a.dataset.key !== 'z3') return 'the focus is not on the same row after render: ' + (a.dataset.key || a.tagName);
        if (document.querySelectorAll('.zl-tr[tabindex="0"]').length !== 1) return 'not exactly one row in the Tab order';
        return getComputedStyle(a).outlineStyle === 'solid' || 'no focus ring';`),
    }),
    // Tab from a row: its first control, then what follows the list (nothing after it here: the page's end)
    state("Z6", {
      layers: ["core"],
      async enter(win) {
        await open(win, "{ pane: true }");
        await win.js(`ZL_NAV.focus('z0'); return true;`);
      },
      async assert(win) {
        const at = () => win.js(`const a = document.activeElement, row = a.closest('.zl-tr'); return row ? row.dataset.key + ':' + a.tagName : 'out:' + a.tagName;`);
        const seen = [await at()];
        for (let i = 0; i < 3; i++) { await win.press("Tab"); seen.push(await at()); }
        return (seen[0] === "z0:DIV" && seen[1] === "z0:INPUT" && seen[2] === "z0:BUTTON" && seen[3].startsWith("out:")) || "Tab went " + seen.join(", ");
      },
    }),
  ],
  missing: [],
};
