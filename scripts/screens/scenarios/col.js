/* Collection (group col). */
"use strict";
const { closeAll, onPage, shows, both, until, settled } = require("../scenario-lib");

/** prepared SoundCloud results for the Find dialog, instead of a live search */
const CANDIDATES = [
  { id: 900201, url: "https://soundcloud.com/unknown/live-jam-03", title: "Live Jam 03 (Studio Session)", user: "Unknown Artist", dur: 492, score: 0.91, name: 0.76, dur_diff: 0, in_playlist: null },
  { id: 900202, url: "https://soundcloud.com/live-jams/jam-3", title: "Jam 3", user: "Live Jams", dur: 455, score: 0.62, name: 0.55, dur_diff: -37, in_playlist: null },
  { id: 900203, url: "https://soundcloud.com/radio-u/live-jam", title: "Live Jam (Radio Mix)", user: "Radio U", dur: 221, score: 0.51, name: 0.51, dur_diff: -271, in_playlist: null },
];
const collection = async (win) => {
  await win.js(`go('collection'); return true;`);
  await until(win, "COLL && COLL.files && document.querySelectorAll('#page-body .tr').length > 0");
};

module.exports = {
  contract: 1,
  group: { id: "col", title: "Collection" },
  setupDocument: settled,
  states: [
    { id: "COL-02a", kind: "page", profile: "typical", layers: ["core", "min"], covers: ["page:collection"],
      enter: collection, assert: both(onPage("collection"), shows("#page-body .tr")), leave: closeAll },
    { id: "COL-08a", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["openFind"],
      routes: { "POST /api/find": (req) => ({ json: { q: req.body && req.body.q, candidates: CANDIDATES } }) },
      async enter(win) {
        await collection(win);
        await win.js(`openFind(COLL.files.findIndex(f => f.unmatched && !f.found)); return true;`);
      },
      assert: shows(".dialog", "Live Jam 03"), leave: closeAll },
  ],
  missing: [],
};
