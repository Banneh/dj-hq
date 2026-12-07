/* Prepare (group pre). */
"use strict";
const { closeAll, shows, settled, page } = require("../scenario-lib");

module.exports = {
  contract: 1,
  group: { id: "pre", title: "Prepare" },
  setupDocument: settled,
  states: [
    page("PRE-01a", "prepare"),
    { id: "PRE-05a", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["exportXml#dialog"],
      async enter(win) { await win.js(`go('prepare'); exportXml(); return true;`); await win.tick(500); },
      assert: shows(".dialog"), leave: closeAll },
  ],
  missing: [],
};
