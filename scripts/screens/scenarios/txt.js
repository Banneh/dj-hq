/* Text sheets (group txt, layer sheets): texts that cannot be triggered one by one, each placed in a
 * real toast, a note and a task row, in both languages, at the narrowest layout. A sheet proves
 * wording, length and wrapping, not that a screen shows the text: its keys are counted apart from
 * frame coverage. Every cell carries the key it shows (data-sheet-key), so a sheet needs no text
 * matching. The keys: every in-scope err.* message; the shared doall.code.* keys, each rendered as
 * errText(e) and as errText(e, 'doall') (the way ppCueErr asks); the common.* texts the scan finds
 * in toasts of openers. */
"use strict";
const reach = require("../reach").classify();
const { scan } = require("../scan");
const { settled } = require("../scenario-lib");

const PER_SHEET = 12;
const errKeys = reach.inScope.filter((k) => k.startsWith("err."));
const shared = reach.shared;
const toastKeys = [...new Set(scan().openers.flatMap((o) => o.branches).filter((b) => b.sheet && b.key).map((b) => b.key))].sort();

/** [key, how] cells: how = err | shared | shared-doall | text */
const cells = [
  ...errKeys.map((k) => [k, "err"]),
  ...shared.flatMap((k) => [[k, "shared"], [k, "shared-doall"]]),
  ...toastKeys.map((k) => [k, "text"]),
];
const chunks = [];
for (let i = 0; i < cells.length; i += PER_SHEET) chunks.push(cells.slice(i, i + PER_SHEET));

/** page code: renders the cells into the page body */
const render = (list) => `
  go('missing');
  const vars = new Proxy({}, { get: (_, k) => typeof k !== 'string' ? undefined : k === 'n' ? 2 : /path|file|dir|from|backup|parent|child/.test(k) ? '~/Music/Trance/Nova Pulse - Daybreak.wav' : 'Example ' + k, has: () => true });
  const text = ([key, how]) => {
    const code = key.replace(/^(err|doall\\.code)\\./, '');
    if (how === 'err') return /^[a-z][a-z0-9_]*$/.test(code) ? errText({ code, vars }) : (typeof I18N.lookup(key) === 'object' ? tn(key, 2, vars) : t(key, vars));
    if (how === 'shared') return errText({ code, vars });
    if (how === 'shared-doall') return errText({ code, vars }, 'doall');
    return typeof I18N.lookup(key) === 'object' ? tn(key, 2, vars) : t(key, vars);
  };
  const cell = (c) => { const s = text(c);
    return '<div class="sheet-cell" data-sheet-key="' + c[0] + '" style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;align-items:start;padding:8px 0;border-bottom:1px solid var(--line, rgba(0,0,0,.1))">'
      + '<div style="grid-column:1/-1;font:11px ui-monospace,monospace;opacity:.6">' + esc(c[0]) + (c[1] === 'shared-doall' ? ' (doall)' : '') + '</div>'
      + '<div class="toast show err" style="position:static;transform:none;opacity:1;max-width:none;margin:0;pointer-events:none">' + icon('alert') + '<span>' + esc(s) + '</span></div>'
      + noteHtml(esc(s), '', 'amber')
      + '<div class="menu qpanel show" style="position:static;max-width:none;margin:0;pointer-events:none;opacity:1;transform:none">' + qRowHtml({ id: 1, label: t('app.queue.title'), status: 'failed', msg: s, started: Date.now(), done: 0, total: 0, items: [] }) + '</div>'
      + '</div>'; };
  document.getElementById('page-body').innerHTML = '<div class="sheet">' + ${JSON.stringify(list)}.map(cell).join('') + '</div>';
  document.getElementById('page-body').scrollTop = 0;
  return true;`;

module.exports = {
  contract: 1,
  group: { id: "txt", title: "Text sheets" },
  setupDocument: settled,
  states: chunks.map((list, i) => ({
    id: `TXT-${String(i + 1).padStart(2, "0")}`, kind: "page", profile: "typical", layers: ["sheets"], covers: [],
    async enter(win) { await win.js(render(list)); },
    assert: async (win) => {
      const n = await win.js(`return document.querySelectorAll('#page-body [data-sheet-key]').length`);
      return n === list.length || `${n} of ${list.length} cells drawn`;
    },
  })),
  missing: [],
  /** the keys the sheets show (the scan answers sheet-eligible toast branches with them) */
  sheetKeys: [...new Set(cells.map((c) => c[0]))],
};
