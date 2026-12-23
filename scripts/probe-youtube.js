/* Hand-run probe: reads one PUBLIC YouTube playlist over the real network and prints what DJ HQ makes of it.
 * Not part of the test suites and not run in CI (YouTube may change what it answers at any time); run it when
 * youtubei.js is updated, or when a playlist stops reading.
 *
 *   node scripts/probe-youtube.js "https://www.youtube.com/playlist?list=<a public playlist>" [--all] [--raw <folder>]
 *
 * It prints the total the page states, the rows read and the rows without a length (--all: every row, not only the
 * first ten); --raw saves each raw answer of YouTube to <folder> (keep that folder out of the repo).
 * Nothing is saved otherwise and no account is used. */
const fs = require("fs");
const path = require("path");
const yt = require("../dist/sources/youtube");

const args = process.argv.slice(2);
const url = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--raw");
const all = args.includes("--all");
const rawDir = args.includes("--raw") ? args[args.indexOf("--raw") + 1] : null;
if (!url) { console.error("Give the link of a public YouTube playlist."); process.exit(2); }
(async () => {
  const rec = yt.youtube.recognise(url);
  if (!rec) { console.error("Not a YouTube playlist link."); process.exit(2); }
  // the browse answers, as they came: the stated total is read from page 1
  const pages = [];
  yt.setFetch(async (input, init) => {
    const res = await globalThis.fetch(input, init);
    const u = String(typeof input === "string" ? input : input?.url);
    if (/\/youtubei\/v1\/browse/.test(u)) pages.push(res.clone().json().catch(() => null));
    return res;
  });
  const t0 = Date.now();
  let r, err = null;
  try { r = await yt.youtube.read(rec.url, null); } catch (e) { err = e; }
  const raws = await Promise.all(pages);
  if (rawDir) {
    fs.mkdirSync(rawDir, { recursive: true });
    raws.forEach((b, i) => fs.writeFileSync(path.join(rawDir, `page-${String(i + 1).padStart(3, "0")}.json`), JSON.stringify(b, null, 1)));
  }
  const stated = [];
  const walk = (v) => {
    if (typeof v === "string") { if (/^\s*(\d[\d,.]*\s+(videos?|episodes?)|no (videos|episodes))\s*$/i.test(v)) stated.push(v.trim()); }
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") { if (Array.isArray(v.runs)) walk(v.runs.map((r) => r?.text || "").join("")); Object.values(v).forEach(walk); }
  };
  walk([raws[0]?.header, raws[0]?.sidebar]);
  console.log(`${raws.length} page(s) asked, stated total: ${stated.length ? [...new Set(stated)].join(" / ") : "none found"}`);
  if (err) throw err;
  const noLength = r.playlist.tracks.filter((t) => !t.dur);
  console.log(`${r.playlist.title}: ${r.playlist.tracks.length} tracks read, ${r.ids.length} videos listed, ${r.unreadable} not readable, ${noLength.length} without a length, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  for (const t of all ? r.playlist.tracks : r.playlist.tracks.slice(0, 10)) console.log(`  ${t.id}  ${t.dur}s  ${t.user}${t.pub_artist ? " (artist)" : ""} - ${t.title}`);
  for (const t of noLength) console.log(`  no length: ${t.id}  ${t.user} - ${t.title}`);
})().catch((e) => { console.error("Failed:", e.code || "", e.message); process.exit(1); });
