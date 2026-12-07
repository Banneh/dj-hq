/* Downloads (group inb). */
"use strict";
const { closeAll, onPage, both, until, settled } = require("../scenario-lib");

module.exports = {
  contract: 1,
  group: { id: "inb", title: "Downloads" },
  setupDocument: settled,
  states: [
    { id: "INB-03a", kind: "page", profile: "typical", layers: ["core", "min"], covers: ["page:inbox", "ibRow"],
      async enter(win) {
        await win.js(`go('inbox'); return true;`);
        await until(win, "INBOX && !INBOX.error && document.querySelectorAll('#page-body .tr').length > 0");
      },
      assert: both(onPage("inbox"), async (win) => (await win.js(`return document.querySelectorAll('#page-body .tr').length > 0`)) || "no downloads listed"),
      leave: closeAll },
  ],
  missing: [],
};
