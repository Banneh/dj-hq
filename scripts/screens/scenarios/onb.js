/* Start and first run (group onb): the welcome screen, "Before we start", the tour. */
"use strict";
const { closeAll, shows, settled } = require("../scenario-lib");

module.exports = {
  contract: 1,
  group: { id: "onb", title: "Start and first run" },
  setupDocument: settled,
  states: [
    { id: "ONB-02a", kind: "page", profile: "typical", layers: ["core", "min"], covers: ["page:welcome"],
      async enter(win) {
        await win.js(`window.__data = DATA; DATA = { ...DATA, libraries: [], active: null, ready: false };
          WL_DRAFT = { dir: '~/Music/Trance', url: 'https://soundcloud.com/you/sets/trance-selection' }; render(); return true;`);
      },
      assert: shows("#welcome"),
      async leave(win) { await win.js(`DATA = window.__data; WL_DRAFT = null; render(); return true;`); } },
    { id: "ONB-07a", kind: "page", profile: "typical", layers: ["core", "min"], covers: ["page:setup"],
      async enter(win) { await win.js(`SETUP = true; render(); return true;`); },
      assert: async (win) => (await win.js(`return SETUP === true && document.querySelector('#page-body').textContent.trim().length > 0`)) || "the setup screen is not shown",
      async leave(win) { await win.js(`SETUP = false; render(); return true;`); } },
    { id: "ONB-09a", kind: "popover", profile: "typical", layers: ["core", "min"], covers: ["startTour", "tourNext"],
      async enter(win) { await win.js(`go('missing'); startTour(); tourNext(); return true;`); await win.tick(600); },
      assert: shows(".tour-card"),
      async leave(win) { await win.js(`if (typeof endTour === 'function') endTour(); return true;`); await closeAll(win); } },
  ],
  missing: [],
};
