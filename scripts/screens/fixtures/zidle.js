/* Fixture group for npm run test:screens-ui: row R3, the idle boot. The default boot of every profile,
 * then the page clock moved through 20 minutes; the run's verdict must say `unexpected 0`, and on
 * typical the release fixture was served at least once. */
"use strict";
const ledger = require("../ledger");
const say = (text) => process.stdout.write("@@screens " + JSON.stringify({ type: "log", text }) + "\n");
const RELEASE = "routine GET https://api.github.com/repos/Banneh/dj-hq/releases/latest";

const idle = (profile) => ({ id: "R3-" + profile, kind: "page", profile, layers: ["core"],
  async enter(win) {
    for (let m = 0; m < 20; m++) await win.tick(60000);
    const v = ledger.verdict();
    const served = v.fixtureKeys[RELEASE] || 0;
    const booted = await win.js(`return typeof BOOT_ERR === 'undefined' || !BOOT_ERR`);
    say(`ROW R3-${profile} ${booted && v.unexpected === 0 && (profile !== "typical" || served >= 1) ? "ok" : "FAIL"} booted ${booted}, unexpected ${v.unexpected}, release fixture ${served}, fixtures ${JSON.stringify(v.fixtureKeys)}`);
  },
  assert: async (win) => (await win.js(`return !!document.body`)) || "no page" });

module.exports = {
  contract: 1,
  group: { id: "zidle", title: "Idle boot of every profile" },
  states: ["typical", "stress", "empty", "broken"].map(idle),
  missing: [],
};
