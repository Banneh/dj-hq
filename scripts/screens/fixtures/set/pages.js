/* Settings as a page: its six sections (SET-01), the section index (SET-02), the collection card
 * (SET-03). SET-02b is the page opened from another one, with the button back. The ported SET-01a is the page from the top; the other sections are `part` states over the
 * page body, scrolled by this file (the page's own jump scrolls smoothly, in real time). */
"use strict";
const { page, onPage } = require("../../scenario-lib");
const L = require("./lib");

const SECTIONS = ["collection", "playlist", "files", "analysis", "integrations", "app"];

/** page code: jump to section `k` as the index does (marks it and takes the lock), then put its box at the top at once */
const toSection = (k) => `go('settings'); stJump(${JSON.stringify(k)});
  const b = document.getElementById('page-body'), box = document.getElementById('st-sec-${k}').closest('.st-box');
  b.scrollTo({ top: b.scrollTop + box.getBoundingClientRect().top - b.getBoundingClientRect().top - 8, behavior: 'instant' });
  return true;`;
const sectionLit = (k) => async (win) => (await win.js(`const h = document.getElementById('st-sec-${k}'); if (!h) return 'no section ${k}';
  const r = h.getBoundingClientRect(), b = document.getElementById('page-body').getBoundingClientRect();
  return ST_SEC === '${k}' && r.top - b.top < 120 && !!document.querySelector('.st-toc button[data-sec="${k}"].on') || 'section ${k} is not the one at the top (' + ST_SEC + ')';`));
// the scroll event of the jump arrives with the next frame, while the index lock holds (idle waits for two frames)
const sectionEnter = (k) => async (win) => { await win.js(toSection(k)); await win.idle(); await win.tick(1300); };

/** the collection card with `roots` (page code that sets DATA.collection.roots), in its own state */
const collection = (id, prep, extra = {}) => ({
  id, kind: "part", profile: "typical", layers: ["core", "min", "stress", "stress-min"], covers: [], crop: "[data-shot]",
  enter: L.cardEnter({ has: "#st-root" }, { prep }),
  assert: L.cardIs("#st-root"), leave: L.cardEnd, ...extra,
});

const states = [
  page("SET-01a", "settings", { layers: ["core", "min", "large", "focus", "plain-titlebar", "palettes", "stress", "stress-min"],
    // the side index (from 1100 px) names every card in full, Sync between computers with its heading's words
    assert: async (win) => (await onPage("settings")(win)) !== true ? "not on Settings" : win.js(`const nav = document.querySelector('.st-layout > .st-toc');
      if (!nav || !nav.getClientRects().length) return true;
      const cut = [...nav.querySelectorAll('.st-sub button span')].find(s => s.scrollWidth > s.clientWidth + 1);
      if (cut) return 'the index cuts ' + cut.textContent;
      const sc = document.querySelector('.st-list .sync-card');
      const e = sc && nav.querySelector('[data-card="' + sc.id + '"] span');
      return !sc || (e && e.textContent === t('sync.card.title')) || 'the index does not name the sync card as its heading does';`) }),
  ...SECTIONS.slice(1).map((k, i) => ({
    id: "SET-01" + "bcdef"[i], kind: "part", profile: "typical", covers: [], crop: "#page-body",
    layers: k === "playlist" ? ["core", "min", "stress", "stress-min"] : ["core", "min"],
    enter: sectionEnter(k), assert: sectionLit(k), leave: async (win) => L.finish(win),
  })),
  // the index at the side (core: from 1100 px) and as a row of segments under the title (min); the page sits at "Files"
  { id: "SET-02a", kind: "page", profile: "typical", layers: ["core", "min", "large", "plain-titlebar"], covers: [],
    async enter(win) { await win.js(toSection("files")); await win.idle(); await win.tick(1300); },
    assert: sectionLit("files"), leave: async (win) => L.finish(win) },
  // one folder; several folders, one with its subfolders (in the stress profile also a Windows drive and a network path, typed into the view)
  collection("SET-03a", `DATA.collection.roots = DATA.collection.roots.slice(0, 1); render(); return true;`),
  collection("SET-03b", String.raw`const r = DATA.collection.roots; if (r.length < 2) throw new Error('the profile has one folder');
    r[0].subfolders = true;
    if (r.length > 3) r.push({ id: 'w1', path: 'C:\\Users\\you\\Music\\DJ Sets', subfolders: true }, { id: 'w2', path: '\\\\nas\\music\\dj\\sets', subfolders: false });
    render(); return true;`),
  // opened from Prepare (its "rekordbox settings"): the button back names that page and returns to it
  { id: "SET-02b", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
    async enter(win) {
      await win.js(`go('prepare'); ppRbSettings(); return true;`);
      await win.tick(1300);
      await win.idle();
      await sectionEnter("integrations")(win);
    },
    async assert(win) {
      // press it, see Prepare, then open Settings from Prepare again for the picture
      const r = await win.js(`const b = document.getElementById('ph-back'); if (!b) return 'no button back';
        if (!b.textContent.includes(t('prepare.title'))) return 'the button does not name Prepare: ' + b.textContent;
        b.click();
        return PAGE === 'prepare' || 'the button went to ' + PAGE;`);
      await sectionEnter("integrations")(win);
      return r;
    },
    // the other states of the group open Settings from the first page
    async leave(win) { await L.finish(win); await win.js(`go('missing'); return true;`); await win.idle(); } },
];

module.exports = { states, onPage };
