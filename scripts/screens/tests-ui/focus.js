/* npm run test:screens-ui, the keyboard focus on real controls: rows FOC-<area> <palette>-<mode> (fixtures/zfocus.js,
 * measured by scripts/screens/focus-ring.js) in the six palette and mode blocks, and the Tab key over a review of
 * 1000 differences (state SYN-review-many: one stop per difference in order, the median Tab within about one look at
 * the dialog's controls). */
"use strict";

const AREAS = ["FOC-settings", "FOC-shortcuts", "FOC-keys", "FOC-review", "FOC-menu", "FOC-confirm", "FOC-missing", "FOC-inbox", "FOC-collection", "FOC-prepare"];
const BLOCKS = ["cue-light", "cue-dark", "wave-light", "wave-dark", "uv-light", "uv-dark"];

function run({ ok, section, runner, OUT }) {
  section("focus indicators: every control the keyboard reaches, 3:1 or more, six palette and mode blocks");
  const r = runner(["--out", OUT, "--fixture", "zfocus", "--group", "zfocus", "--layer", "core,palettes", "--lang", "en", "--windows", "6"]);
  ok(r.code === 0, `the focus fixtures ran (exit ${r.code})\n${r.out.slice(-3000)}`);
  let rows = 0;
  for (const a of AREAS) for (const b of BLOCKS) {
    const x = r.rows.find((y) => y.id === `${a} ${b}`);
    ok(x && x.ok, `${a} ${b}: ${x ? x.detail : "not reported"}`);
    if (x && x.ok) rows++;
  }
  const low = r.rows.filter((x) => x.ok).map((x) => [x.id, Number((/lowest ([\d.]+):1/.exec(x.detail) || [])[1])]).filter((x) => x[1]).sort((a, b) => a[1] - b[1])[0];
  console.log(`  ${rows}/${AREAS.length * BLOCKS.length} rows ok${low ? `; lowest ${low[1]}:1 in ${low[0]}` : ""}`);
  // where a control sits doesn't depend on the palette: the two Cue blocks
  for (const b of BLOCKS.slice(0, 2)) {
    const x = r.rows.find((y) => y.id === `FOC-edge ${b}`);
    ok(x && x.ok, `FOC-edge ${b}: ${x ? x.detail : "not reported"}`);
  }

  section("Tab over 1000 differences: SYN-review-many");
  const m = runner(["--out", OUT, "--state", "SYN-review-many", "--layer", "core", "--lang", "en", "--mode", "light"]);
  ok(m.code === 0, `SYN-review-many held (exit ${m.code})\n${(/FAIL .*$/m.exec(m.out) || [m.out.slice(-1500)])[0]}`);
  console.log(`  SYN-review-many: exit ${m.code}`);
}

module.exports = { run };
