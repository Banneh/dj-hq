/* Playlist pages and their dialogs (group pls): New, Missing, Have, All, and the dialogs they open. */
"use strict";
const { closeAll, clickJs, onPage, shows, both, settled, page } = require("../scenario-lib");

module.exports = {
  contract: 1,
  group: { id: "pls", title: "Playlist pages" },
  setupDocument: settled,
  states: [
    page("NEW-01a", "new"),
    page("MIS-01a", "missing"),
    { id: "MIS-03a", kind: "part", profile: "typical", layers: ["core"], covers: ["page:missing#na"], crop: "#page-body",
      async enter(win) { await win.js(`go('missing'); const b = document.getElementById('page-body'); b.scrollTop = b.scrollHeight; return true;`); },
      assert: both(onPage("missing"), async (win) => (await win.js(`return DATA.tracks.some(x => x.na)`)) || "no track is not available"),
      leave: closeAll },
    { id: "MIS-04a", kind: "menu", profile: "typical", layers: ["core", "min"], covers: ["statusMenu"],
      async enter(win) { await win.js(`go('missing'); ${clickJs("#page-body .tr .pill")} return true;`); },
      assert: shows(".menu"), leave: closeAll },
    { id: "MIS-05a", kind: "menu", profile: "typical", layers: ["core", "min"], covers: ["rowMenu"],
      async enter(win) { await win.js(`go('missing'); ${clickJs("#page-body .tr .more")} return true;`); },
      assert: shows(".menu"), leave: closeAll },
    page("HAV-01a", "have"),
    page("ALL-01a", "all"),
    { id: "DLG-01a", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["openAssign"],
      async enter(win) { await win.js(`go('have'); openAssign(DATA.tracks.find(x => x.file).id); return true;`); },
      assert: shows(".dialog"), leave: closeAll },
    { id: "DLG-02a", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["openWorkThrough"],
      async enter(win) { await win.js(`go('missing'); openWorkThrough(); return true;`); await win.tick(1000); },
      assert: shows(".dialog"), leave: closeAll },
  ],
  missing: [],
};
