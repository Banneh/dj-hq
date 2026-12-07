/* Deliberate exclusions of the screens tool (S2 of the screens runbook), each with the owner's
 * decision. Nothing else may be added without the owner. They are listed apart in coverage.json and
 * are never counted as covered.
 *
 *   D5  what is reachable only while APP.do_all is true: the feature behind
 *       DJ_HQ_DO_ALL_FEATURE_ENABLED ships switched off and gets its own capture later
 *       (scripts/screens/reach.js sorts the string keys by the same rule)
 *   D7  native elements a hidden window cannot capture; the owner makes those pictures by hand on the
 *       app `npm run screens:ux -- --app` starts on a sandbox */
"use strict";

const LIST = [
  { id: "doall-openers", decision: "D5", what: "every opener and branch of web/pages/doall.js (daOpenRun, daConfigure and the rest)",
    match: (item) => item.file === "web/pages/doall.js" },
  { id: "doall-branches", decision: "D5", what: "the branches of other files that are drawn only while APP.do_all is true",
    match: (item) => item.doAll === true },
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
