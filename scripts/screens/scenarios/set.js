/* Settings (group set). */
"use strict";
const { settled, page } = require("../scenario-lib");

module.exports = {
  contract: 1,
  group: { id: "set", title: "Settings" },
  setupDocument: settled,
  states: [
    page("SET-01a", "settings"),
  ],
  missing: [],
};
