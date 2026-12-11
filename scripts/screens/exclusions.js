/* Deliberate exclusions of the screens tool (S2 of the screens runbook), each with the owner's
 * decision. Nothing else may be added without the owner. They are listed apart in coverage.json and
 * are never counted as covered.
 *
 *   D7  native elements a hidden window cannot capture; the owner makes those pictures by hand on the
 *       app `npm run screens:ux -- --app` starts on a sandbox */
"use strict";

const LIST = [
  { id: "native-menu", decision: "D7", what: "the app menu", match: () => false },
  { id: "native-dialogs", decision: "D7", what: "file and folder dialogs, save dialogs", match: () => false },
  { id: "native-signin", decision: "D7", what: "the SoundCloud sign-in window and the soundcloud.com view", match: () => false },
  { id: "native-select", decision: "D7", what: "open <select> lists", match: () => false },
  { id: "native-tooltips", decision: "D7", what: "title tooltips", match: () => false },
  { id: "native-frame", decision: "D7", what: "the window frame", match: () => false },
];

/** the exclusions as coverage.json lists them */
function list() { return LIST.map(({ id, decision, what }) => ({ id, decision, what })); }
/** the exclusion that names a scanned item, or null */
function excluded(item) { return LIST.find((x) => x.match(item)) || null; }

module.exports = { LIST, list, excluded };
