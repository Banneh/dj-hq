/* Fixture group for npm run test:screens-ui, row ID2: two planned frames with one id (state ids that
 * differ only in letter case give the same file on a case-insensitive disk). */
"use strict";
const ok = async () => true;
module.exports = {
  contract: 1,
  group: { id: "zdup", title: "Identity clash" },
  states: [
    { id: "DUP-a", kind: "page", profile: "typical", layers: ["core"], assert: ok },
    { id: "DUP-A", kind: "page", profile: "typical", layers: ["core"], assert: ok },
  ],
  missing: [],
};
