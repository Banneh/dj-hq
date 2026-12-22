/* Hand-run probe: reads one PUBLIC YouTube playlist over the real network and prints what DJ HQ makes of it.
 * Not part of the test suites and not run in CI (YouTube may change what it answers at any time); run it when
 * youtubei.js is updated, or when a playlist stops reading.
 *
 *   node scripts/probe-youtube.js "https://www.youtube.com/playlist?list=<a public playlist>"
 *
 * Nothing is saved and no account is used. */
const yt = require("../dist/sources/youtube");

const url = process.argv[2];
if (!url) { console.error("Give the link of a public YouTube playlist."); process.exit(2); }
(async () => {
  const rec = yt.youtube.recognise(url);
  if (!rec) { console.error("Not a YouTube playlist link."); process.exit(2); }
  const t0 = Date.now();
  const r = await yt.youtube.read(rec.url, null);
  console.log(`${r.playlist.title}: ${r.playlist.tracks.length} tracks read, ${r.unreadable} not readable, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  for (const t of r.playlist.tracks.slice(0, 10)) console.log(`  ${t.id}  ${t.dur}s  ${t.user}${t.pub_artist ? " (artist)" : ""} - ${t.title}`);
})().catch((e) => { console.error("Failed:", e.code || "", e.message); process.exit(1); });
