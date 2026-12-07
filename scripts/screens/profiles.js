/* The data profiles of the screens tool, each built into a home folder given as a parameter:
 *
 *   typical  the cast of the README screenshots (the guided tour's made-up artists)
 *   stress   about 400 tracks with every awkward case (long and short names, scripts, paths, numbers)
 *   empty    a playlist with no tracks, an empty music folder, an empty Downloads folder
 *   broken   a removed music folder, an unreadable one, an unplugged drive, no playlist link, a damaged ZIP
 *
 * Every profile is deterministic: a fixed list and one fixed instant (CLOCK) used for every date in
 * the data and for every file time, no randomness. `build(name, home)` writes
 *   <home>/Music/…, <home>/Downloads, <home>/Library/Application Support/DJ HQ (the data folder)
 * and returns { name, home, data, clock, cases, afterStart }. `cases` names where each awkward case
 * lives (track ids, file paths), so a frame showing one can be found. `normalise(root)` describes a
 * built tree the way two builds are compared (see `compare`). Audio comes from the bundled ffmpeg;
 * archives are written in plain Node (no zip binary). */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const { writeZip, entries: zipEntries } = require("./zip");

const ROOT = path.resolve(__dirname, "..", "..");
const DAY = 24 * 60 * 60 * 1000;
/** one instant per profile: every date in its data, its file times and the page clock */
const CLOCK = {
  typical: Date.UTC(2026, 2, 14, 19, 30, 0),
  stress: Date.UTC(2026, 2, 15, 19, 30, 0),
  empty: Date.UTC(2026, 2, 16, 19, 30, 0),
  broken: Date.UTC(2026, 2, 17, 19, 30, 0),
};
const NAMES = Object.keys(CLOCK);

let FFMPEG = null;
function ffmpeg() {
  if (!FFMPEG) FFMPEG = require(path.join(ROOT, "node_modules", "ffmpeg-static"));
  return FFMPEG;
}

/** 80×80 artwork: a solid, slightly muted colour with the track's initials (same look as the tour). */
function art(initials, hue) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80">
    <rect width="80" height="80" fill="hsl(${hue},38%,40%)"/>
    <text x="40" y="49" font-family="Helvetica Neue,Helvetica,Arial,sans-serif" font-size="26" font-weight="700"
          fill="rgba(255,255,255,.92)" text-anchor="middle" letter-spacing="1">${initials}</text>
  </svg>`;
  return "data:image/svg+xml," + encodeURIComponent(svg.replace(/\s+/g, " "));
}
const secs = (m, s) => m * 60 + s;
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "x";

/** a path that ffmpeg and ffprobe open on Windows past the 260-character limit (the stress profile's deep
 *  folder lies beyond it there, on purpose): the extended-length form "\\?\C:\…" or "\\?\UNC\server\…"
 *  for a long one; any other path, and every path elsewhere, as it is. Node's own fs needs no help. */
function toolPath(p, platform = process.platform) {
  if (platform !== "win32" || p.length < 240 || p.startsWith("\\\\?\\")) return p;
  const abs = path.win32.normalize(p);
  if (/^[A-Za-z]:\\/.test(abs)) return "\\\\?\\" + abs;
  if (abs.startsWith("\\\\")) return "\\\\?\\UNC\\" + abs.slice(2);
  return p;
}

/** a real audio file: a quiet sine tone of `dur` seconds, tagged unless told otherwise */
function audioArgs(file, dur, { artist = "", title = "", tagged = true, kind = "wav", genre = "" }) {
  const args = ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=220:duration=${dur}`, "-af", "volume=0.1", "-ac", "1",
    "-fflags", "+bitexact", "-flags:a", "+bitexact"];
  if (kind === "hires") args.push("-ar", "96000", "-c:a", "pcm_s24le");
  else if (kind === "mp3") args.push("-ar", "44100", "-c:a", "libmp3lame", "-b:a", "320k");
  else if (kind === "mp3low") args.push("-ar", "22050", "-c:a", "libmp3lame", "-b:a", "32k");
  else if (kind === "flac") args.push("-ar", "44100", "-c:a", "flac");
  else if (kind === "m4a") args.push("-ar", "44100", "-c:a", "aac", "-b:a", "128k");
  else if (kind === "aiff") args.push("-ar", "44100", "-c:a", "pcm_s16be", "-f", "aiff");
  else args.push("-ar", "44100", "-c:a", "pcm_s16le", "-f", "wav");
  if (tagged) args.push("-metadata", `artist=${artist}`, "-metadata", `title=${title}`, ...(genre ? ["-metadata", `genre=${genre}`] : []));
  if (kind === "wav" || kind === "hires" || kind === "aiff") args.push("-write_id3v2", "1", "-id3v2_version", "3");   // what the app reads in WAV / AIFF
  if (kind === "mp3" || kind === "mp3low") args.push("-f", "mp3");
  if (kind === "flac") args.push("-f", "flac");
  if (kind === "m4a") args.push("-f", "ipod");
  args.push(toolPath(file));
  return args;
}
/** run the queued ffmpeg jobs, four at a time */
function runJobs(jobs) {
  return new Promise((resolve, reject) => {
    let next = 0, running = 0, failed = null;
    const pump = () => {
      if (failed) return;
      if (next >= jobs.length && running === 0) return resolve();
      while (running < 4 && next < jobs.length) {
        const args = jobs[next++];
        running++;
        execFile(ffmpeg(), args, { timeout: 60000 }, (e, _o, err) => {
          running--;
          if (e) { failed = new Error("ffmpeg failed for " + args[args.length - 1] + ": " + String(err || e.message).slice(0, 300)); return reject(failed); }
          pump();
        });
      }
    };
    pump();
  });
}

/** set every file and folder under `dir` to `ms` (after the build; deepest first) */
function stamp(dir, ms) {
  const t = new Date(ms);
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) { try { walk(p); } catch { /* unreadable on purpose */ } }
      try { fs.utimesSync(p, t, t); } catch { /* unreadable on purpose */ }
    }
  };
  walk(dir);
  fs.utimesSync(dir, t, t);
}

function layout(home) {
  const data = path.join(home, "Library", "Application Support", "DJ HQ");
  const music = path.join(home, "Music");
  const downloads = path.join(home, "Downloads");
  for (const d of [data, music, downloads]) fs.mkdirSync(d, { recursive: true });
  return { home, data, music, downloads };
}

function writeData(data, state, prefs) {
  fs.writeFileSync(path.join(data, "state.json"), JSON.stringify(state));
  fs.writeFileSync(path.join(data, "prefs.json"), JSON.stringify(prefs));
}
const VERSION = () => require(path.join(ROOT, "package.json")).version;

// ---------------- typical: the cast of the README screenshots ----------------

const PLAYLIST = "Trance Selection";
const free = (s) => ({ buy_url: "https://hypeddit.com/track/" + s, buy_title: "FREE DOWNLOAD" });
const buy = (artist, s, title = "Buy the WAV") => ({ buy_url: `https://${slug(artist)}.bandcamp.com/track/${s}`, buy_title: title });

/** id, artist, title, length, initials, hue, link, options ("added" and "newfile" are days before the clock) */
const CAST = [
  [900001, "Nova Pulse",       "Midnight Runner (Extended Mix)", secs(6, 42), "NP", 262, free("midnight-runner"), { added: 2 }],
  [900002, "Aurelia Kane",     "Glasshouse",                     secs(5, 18), "AK", 320, free("glasshouse"), { file: "wav", untagged: true, newfile: true }],
  [900003, "Velour Static",    "Sirens Over Lisbon (Club Edit)", secs(7, 5),  "VS", 198, buy("Velour Static", "sirens-over-lisbon"), { desc: "https://hypeddit.com/track/sirens-over-lisbon" }],
  [900004, "Kessler & Monroe", "Half Light",                     secs(6, 10), "KM", 28,  {}, { file: "hires" }],
  [900005, "Oriel",            "Tidal (Original Mix)",           secs(5, 54), "OR", 160, { buy_url: "https://toneden.io/oriel/post/tidal", buy_title: "Free download" }, {}],
  [900006, "Luma District",    "Northern Sky",                   secs(6, 27), "LD", 210, buy("Luma District", "northern-sky", "Buy lossless"), { file: "mp3" }],
  [900007, "Faye Idris",       "Paper Lanterns",                 secs(4, 48), "FI", 345, {}, {}],
  [900008, "Solenne",          "Afterglow (Dub)",                secs(7, 31), "SO", 95,  {}, { na: true }],
  [900009, "Marrow & Vane",    "Cold Fusion",                    secs(6, 3),  "MV", 10,  free("cold-fusion"), { added: 1 }],
  [900010, "Ida Lennox",       "Second Sun (Extended Mix)",      secs(7, 12), "IL", 120, buy("Ida Lennox", "second-sun"), { file: "wav", dir: 2 }],
  [900011, "Perihelion",       "Wavelength",                     secs(5, 36), "PH", 285, free("wavelength"), {}],
  [900012, "Tamsin Rowe",      "Still Water",                    secs(6, 55), "TR", 48,  {}, { file: "wav", dir: 2, manual: true }],
  [900013, "Nova Pulse",       "Daybreak",                       secs(5, 2),  "NP", 262, free("daybreak"), {}],
  [900014, "Castellan",        "Orbital Drift (Club Mix)",       secs(8, 4),  "CA", 180, buy("Castellan", "orbital-drift"), { file: "wav" }],
];
const NA_ID = 900008;

/** the typical profile; `now` is the instant its dates count from (the README script passes the real time) */
async function buildTypical(home, now = CLOCK.typical) {
  const L = layout(home);
  const MUSIC = path.join(L.music, "Trance"), MUSIC2 = path.join(L.music, "Bandcamp purchases");
  for (const d of [MUSIC, MUSIC2]) fs.mkdirSync(d, { recursive: true });
  const jobs = [], tracks = [], assigned = {}, acquired = {}, found = {};
  const audio = (file, dur, o) => jobs.push(audioArgs(file, dur, { genre: PLAYLIST, ...o, kind: o.kind || "wav" }));
  for (const [id, artist, title, dur, ini, hue, link, o] of CAST) {
    tracks.push({ id, title, user: artist, pub_artist: null, dur, url: `https://soundcloud.com/${slug(artist)}/${slug(title)}`,
                  art: art(ini, hue), buy_url: link.buy_url || null, buy_title: link.buy_title || null, sc_dl: false,
                  desc_links: o.desc ? [[o.desc, "free dl <3 " + o.desc, ""]] : [], added: o.added ? now - o.added * DAY : 0 });
    if (o.file) {
      const ext = o.file === "mp3" ? ".mp3" : ".wav";
      const name = `${artist} - ${title}${ext}`;
      audio(path.join(o.dir === 2 ? MUSIC2 : MUSIC, name), dur, { artist, title, tagged: !o.untagged, kind: o.file });
      if (o.manual) assigned[String(id)] = "Bandcamp purchases/" + name;
      acquired[`lib1:${id}`] = o.newfile ? now - 1 * DAY : 0;
    }
  }
  // files that aren't in the playlist: one already found on SoundCloud, one untagged live recording
  audio(path.join(MUSIC, "Rook & Finch - Velvet Hours.wav"), secs(6, 3), { artist: "Rook & Finch", title: "Velvet Hours" });
  found["x:" + path.join(MUSIC, "Rook & Finch - Velvet Hours.wav")] =
    { id: 900101, url: "https://soundcloud.com/rook-finch/velvet-hours", title: "Velvet Hours", user: "Rook & Finch", dur: secs(6, 3) };
  audio(path.join(MUSIC, "Unknown - Live Jam 03.wav"), secs(8, 12), { artist: "", title: "", tagged: false });
  // the Downloads folder: two fresh downloads and a Bandcamp zip
  audio(path.join(L.downloads, "Nova Pulse - Midnight Runner (Extended Mix).wav"), secs(6, 42), { artist: "Nova Pulse", title: "Midnight Runner (Extended Mix)" });
  audio(path.join(L.downloads, "Luma District - Northern Sky.wav"), secs(6, 27), { artist: "Luma District", title: "Northern Sky" });
  const stage = fs.mkdtempSync(path.join(home, "zip-"));
  const z1 = path.join(stage, "Velour Static - Sirens Over Lisbon (Club Edit).wav"), z2 = path.join(stage, "Velour Static - Interlude.wav");
  audio(z1, secs(7, 5), { artist: "Velour Static", title: "Sirens Over Lisbon (Club Edit)" });
  audio(z2, secs(1, 48), { artist: "Velour Static", title: "Interlude" });
  await runJobs(jobs);
  writeZip(path.join(L.downloads, "Velour Static - Sirens Over Lisbon.zip"), [{ file: z1 }, { file: z2 }], now);
  fs.rmSync(stage, { recursive: true, force: true });

  writeData(L.data, {
    libraries: [{ id: "lib1", dir: MUSIC, dirs: [MUSIC2], url: "https://soundcloud.com/you/sets/trance-selection",
                  playlist: { title: PLAYLIST, url: "https://soundcloud.com/you/sets/trance-selection", tracks },
                  seen_mark: now - 3 * DAY, acq_init: true }],
    active: "lib1", dur_cache: {}, overrides: {}, edits: {}, assigned, found, na: {}, acquired, client_id: null, device: "xdj-700",
    settings: { auto_move: false, refresh_min: 15, bandcamp: false },
  }, { tourDone: true, theme: "light", newsSeen: VERSION() });
  return { ...L, naId: NA_ID, cases: { na: [NA_ID], manual: [900012], untagged: [900002], hires: [900004], mp3: [900006] },
           /** once the server runs: the not-available track, as the README script marks it */
           afterStart: async (api) => { await api("/api/override", { id: NA_ID, status: "na" }); } };
}

// ---------------- stress: every awkward case ----------------

/** [case, artist, title] titles and artists */
const NAME_CASES = [
  ["one-char", "X", "Ø"],
  ["long-brackets", "Kessler & Monroe", "Northern Lights Over The Old Harbour (Extended Club Mix) [Remastered 2024] (feat. Ida Lennox, Faye Idris & The Orbital Strings Ensemble) [Original Mix]"],
  ["no-space", "Aurelia_Kane_Featuring_Velour_Static", "SirensOverLisbonClubEditExtendedVersionRemasteredFinalFinalVersionTwoPointOh"],
  ["polish", "Zażółć Gęślą", "Zażółć gęślą jaźń (Łódź Mix)"],
  ["german", "Größenwahn Straße", "Über den Dächern (Bjørn Åkesson Remix)"],
  ["cyrillic", "Мария Солнцева", "Северное сияние (Ночной микс)"],
  ["japanese", "夜明けのリズム", "東京の夜 (Extended Mix)"],
  ["chinese", "北京星光", "夜空中最亮的星"],
  ["korean", "서울 리듬", "한밤의 노래 (Club Edit)"],
  ["arabic", "فرقة الليل", "ضوء القمر"],
  ["hebrew", "להקת הלילה", "אור הירח"],
  ["mixed-rtl", "DJ Noor نور", "Desert Wind ريح الصحراء (Extended Mix)"],
  ["emoji", "Nova Pulse", "Midnight Runner 🌙✨ (Club Mix)"],
  ["capitals", "MARROW & VANE", "COLD FUSION (EXTENDED MIX)"],
  ["empty-artist", "", "Untitled Track 07"],
  ["same-title-a", "Oriel", "Tidal"],
  ["same-title-b", "Perihelion", "Tidal"],
  ["ten-artists", "Nova Pulse, Aurelia Kane, Velour Static, Oriel, Luma District, Faye Idris, Solenne, Marrow, Ida Lennox, Castellan", "Collective"],
];
/** [case, file name, kind] file names */
const FILE_CASES = [
  ["name-255", "Kessler & Monroe - " + "Northern Lights Over The Old Harbour ".repeat(6).slice(0, 220).trim() + ".wav", "wav"],
  ["dots", "Nova.Pulse - Mid.night.Run.ner.v2.final.wav", "wav"],
  ["no-ext", "Velour Static - Sirens Without Extension", "wav"],
  ["wav", "Oriel - Tidal Wave.wav", "wav"],
  ["aiff", "Luma District - Northern Sky.aiff", "aiff"],
  ["mp3", "Faye Idris - Paper Lanterns.mp3", "mp3"],
  ["flac", "Solenne - Afterglow.flac", "flac"],
  ["m4a", "Perihelion - Wavelength.m4a", "m4a"],
  ["special", "Rook & Finch - #1 Hits & 'Rarities' 100%.wav", "wav"],
  ["lossy-low", "Marrow & Vane - Cold Fusion (rip).mp3", "mp3low"],
];
/** counters the app pluralises (Polish needs one, few, many) */
const COUNTS = [0, 1, 2, 5, 22];
/** lengths and dates */
const LENGTHS = [7, secs(59, 59), 2 * 3600, 11 * 3600 + 23 * 60 + 45];

async function buildStress(home, now = CLOCK.stress) {
  const L = layout(home);
  const MAIN = path.join(L.music, "Stress Test");
  const DEEP = path.join(L.music, ...Array.from({ length: 11 }, (_, i) => "level " + (i + 2)));
  const SPACES = path.join(L.music, "A Very Long Folder Name With Spaces For Testing How Paths Wrap In The Interface");
  const CLOUD = path.join(L.home, "Library", "CloudStorage", "GoogleDrive-dj@example.com", "My Drive", "DJ Music");
  for (const d of [MAIN, DEEP, SPACES, CLOUD]) fs.mkdirSync(d, { recursive: true });
  const cases = {};
  const mark = (c, v) => (cases[c] = cases[c] || []).push(v);
  const jobs = [], tracks = [], assigned = {}, acquired = {}, found = {}, na = {}, dl_dead = {};
  let id = 800000;
  const next = () => ++id;
  const track = (o) => {
    const t = { id: o.id || next(), title: o.title, user: o.artist, pub_artist: null, dur: o.dur || 4,
                url: `https://soundcloud.com/${slug(o.artist)}/${slug(o.title)}-${id}`, art: o.noArt ? "" : art((o.artist || "?").slice(0, 2).toUpperCase(), (id * 37) % 360),
                buy_url: o.buy_url || null, buy_title: o.buy_title || null, sc_dl: !!o.sc_dl, desc_links: o.desc_links || [],
                added: o.added != null ? now - o.added : 0 };
    tracks.push(t);
    return t;
  };
  const file = (dir, name, dur, o) => { const p = path.join(dir, name); jobs.push(audioArgs(p, dur, { kind: o.kind || "wav", artist: o.artist, title: o.title, tagged: o.tagged !== false })); return p; };

  // names and scripts: every case as a track, half with a file
  NAME_CASES.forEach(([c, artist, title], i) => {
    const t = track({ artist, title, dur: 2 + (i % 4), added: (i % 3) * DAY });
    mark("name:" + c, t.id);
    if (i % 2 === 0) { const p = file(MAIN, `${(artist || "Unknown").slice(0, 60)} - ${title.slice(0, 120)}.wav`.replace(/[/\\:]/g, "_"), t.dur, { artist, title }); mark("file:name:" + c, p); acquired[`lib1:${t.id}`] = 0; }
  });
  // file names and formats
  FILE_CASES.forEach(([c, name, kind], i) => {
    const artist = name.split(" - ")[0], title = (name.split(" - ")[1] || name).replace(/\.[a-z0-9]+$/i, "");
    const t = track({ artist, title, dur: 3 + (i % 3) });
    const p = file(i % 3 === 0 ? DEEP : i % 3 === 1 ? SPACES : MAIN, name, t.dur, { kind, artist, title });
    mark("file:" + c, p); mark("track:file:" + c, t.id);
  });
  // where files live: deep, spaces, cloud
  { const t = track({ artist: "Ida Lennox", title: "Deep Folder" }); mark("path:deep", file(DEEP, "Ida Lennox - Deep Folder.wav", 3, { artist: "Ida Lennox", title: "Deep Folder" })); mark("track:path:deep", t.id); }
  { const t = track({ artist: "Castellan", title: "In The Cloud" }); mark("path:cloud", file(CLOUD, "Castellan - In The Cloud.wav", 3, { artist: "Castellan", title: "In The Cloud" })); mark("track:path:cloud", t.id); }
  // lengths without files (the playlist's own length is shown)
  LENGTHS.forEach((d) => mark("length:" + d, track({ artist: "Solenne", title: "Length " + d, dur: d }).id));
  // dates: a minute ago, three years ago
  mark("date:minute", track({ artist: "Nova Pulse", title: "Added A Minute Ago", added: 60 * 1000 }).id);
  mark("date:3y", track({ artist: "Nova Pulse", title: "Added Three Years Ago", added: 3 * 365 * DAY }).id);
  // track states: five links, dead links, no artwork, a found file, a lossy file with a better version, duplicates
  {
    const links = ["https://hypeddit.com/track/five", "https://toneden.io/x/post/five", "https://www.dropbox.com/s/five/five.wav?dl=0",
      "https://drive.google.com/file/d/0123456789abcdef/view", "https://example-label.bandcamp.com/track/five"];
    const t = track({ artist: "Perihelion", title: "Five Links", buy_url: links[4], buy_title: "Buy lossless", desc_links: links.slice(0, 4).map((l) => [l, "free dl " + l, ""]) });
    mark("links:five", t.id);
    const d = track({ artist: "Faye Idris", title: "Dead Links", buy_url: "https://hypeddit.com/track/dead", buy_title: "FREE DOWNLOAD" });
    dl_dead[String(d.id)] = { urls: ["https://hypeddit.com/track/dead"], at: now - DAY };
    mark("links:dead", d.id);
    mark("art:none", track({ artist: "Oriel", title: "No Artwork", noArt: true }).id);
    const n = track({ artist: "Solenne", title: "Not Available Here" });
    na[String(n.id)] = { sig: "", at: now - DAY };
    mark("na", n.id);
    const lossy = track({ artist: "Marrow & Vane", title: "Cold Fusion (rip)" });
    mark("lossy-better", lossy.id);
    const dupA = track({ artist: "Luma District", title: "Twin" });
    file(MAIN, "Luma District - Twin.wav", 3, { artist: "Luma District", title: "Twin" });
    file(SPACES, "Luma District - Twin (copy).wav", 3, { artist: "Luma District", title: "Twin" });
    mark("duplicates", dupA.id);
  }
  // counters: playlists whose missing counts are 0, 1, 2, 5, 22 are not possible in one library;
  // the bulk tracks below give one large list, the small counts come from the filters
  for (let i = tracks.length; i < 400; i++) {
    const n = i + 1;
    const hasFile = n % 3 === 0;
    const t = track({ artist: "Bulk Artist " + ((n % 40) + 1), title: "Bulk Track " + n, dur: 2 + (n % 4),
                      added: (n % 30) * DAY, ...(n % 5 === 0 ? { buy_url: `https://hypeddit.com/track/bulk-${n}`, buy_title: "FREE DOWNLOAD" } : {}) });
    if (hasFile) file(MAIN, `Bulk Artist ${(n % 40) + 1} - Bulk Track ${n}.${n % 9 === 0 ? "mp3" : "wav"}`, t.dur, { kind: n % 9 === 0 ? "mp3" : "wav", artist: t.user, title: t.title });
  }
  mark("bulk", "tracks " + tracks.length);
  // Downloads: many files, a zip, files that match nothing
  for (let i = 1; i <= 12; i++) file(L.downloads, `Download ${i} - Track ${COUNTS[i % COUNTS.length]}.wav`, 2, { artist: "Download " + i, title: "Track " + i });
  const stage = fs.mkdtempSync(path.join(home, "zip-"));
  const zf = [file(stage, "Stress - Zip One.wav", 2, { artist: "Stress", title: "Zip One" }), file(stage, "Stress - Zip Two.wav", 2, { artist: "Stress", title: "Zip Two" })];
  await runJobs(jobs);
  writeZip(path.join(L.downloads, "Stress - Album.zip"), zf.map((f) => ({ file: f })), now);
  fs.rmSync(stage, { recursive: true, force: true });
  mark("downloads", "files 13");

  writeData(L.data, {
    libraries: [{ id: "lib1", dir: MAIN, dirs: [DEEP, SPACES, CLOUD], url: "https://soundcloud.com/you/sets/stress-test",
                  playlist: { title: "Stress Test: Extended Club Mixes, Remasters and Everything In Between", url: "https://soundcloud.com/you/sets/stress-test", tracks },
                  seen_mark: now - 10 * DAY, acq_init: true }],
    active: "lib1", dur_cache: {}, overrides: {}, edits: {}, assigned, found, na, acquired, dl_dead, client_id: null, device: "xdj-700",
    settings: { auto_move: false, refresh_min: 15, bandcamp: false },
  }, { tourDone: true, theme: "light", newsSeen: VERSION() });
  return { ...L, cases, afterStart: null };
}

// ---------------- empty and broken ----------------

async function buildEmpty(home, now = CLOCK.empty) {
  const L = layout(home);
  const MUSIC = path.join(L.music, "Empty");
  fs.mkdirSync(MUSIC, { recursive: true });
  writeData(L.data, {
    libraries: [{ id: "lib1", dir: MUSIC, dirs: [], url: "https://soundcloud.com/you/sets/empty",
                  playlist: { title: "Empty Playlist", url: "https://soundcloud.com/you/sets/empty", tracks: [] }, seen_mark: now, acq_init: true }],
    active: "lib1", dur_cache: {}, overrides: {}, edits: {}, assigned: {}, found: {}, na: {}, acquired: {}, client_id: null, device: "xdj-700",
    settings: { auto_move: false, refresh_min: 15, bandcamp: false },
  }, { tourDone: true, theme: "light", newsSeen: VERSION() });
  // "no playlist at all" is the welcome screen: states clear DATA.libraries in the page (ONB-01)
  return { ...L, cases: { "playlist:zero-tracks": ["lib1"], "collection:empty": [MUSIC], "downloads:empty": [L.downloads] }, afterStart: null };
}

async function buildBroken(home, now = CLOCK.broken) {
  const L = layout(home);
  const GONE = path.join(L.music, "Removed Folder");                 // never created
  const LOCKED = path.join(L.music, "Unreadable Folder");
  const DRIVE = path.join(L.home, "Volumes", "USB Drive", "Music");  // a drive that is not there
  const OK = path.join(L.music, "Still Here");
  fs.mkdirSync(LOCKED, { recursive: true });
  fs.mkdirSync(OK, { recursive: true });
  const jobs = [audioArgs(path.join(OK, "Nova Pulse - Daybreak.wav"), 3, { artist: "Nova Pulse", title: "Daybreak" }),
    audioArgs(path.join(L.downloads, "Oriel - Tidal.wav"), 2, { artist: "Oriel", title: "Tidal" })];
  await runJobs(jobs);
  // a damaged archive: a real one cut in half
  const stage = fs.mkdtempSync(path.join(home, "zip-"));
  const zf = path.join(stage, "a.wav");
  await runJobs([audioArgs(zf, 2, { artist: "Broken", title: "Zip" })]);
  const tmpZip = path.join(stage, "whole.zip");
  writeZip(tmpZip, [{ file: zf, name: "Broken - Zip.wav" }], now);
  const whole = fs.readFileSync(tmpZip);
  fs.writeFileSync(path.join(L.downloads, "Broken - Album.zip"), whole.subarray(0, Math.floor(whole.length / 2)));
  fs.rmSync(stage, { recursive: true, force: true });
  const tracks = [{ id: 700001, title: "Daybreak", user: "Nova Pulse", pub_artist: null, dur: 3, url: "https://soundcloud.com/nova-pulse/daybreak",
                    art: art("NP", 262), buy_url: null, buy_title: null, sc_dl: false, desc_links: [], added: 0 }];
  writeData(L.data, {
    libraries: [
      { id: "lib1", dir: GONE, dirs: [LOCKED, DRIVE, OK], url: "", playlist: { title: "Broken Playlist", url: "", tracks }, seen_mark: now, acq_init: true },
    ],
    active: "lib1", dur_cache: {}, overrides: {}, edits: {}, assigned: {}, found: {}, na: {}, acquired: {}, client_id: null, device: "xdj-700",
    settings: { auto_move: false, refresh_min: 15, bandcamp: false },
  }, { tourDone: true, theme: "light", newsSeen: VERSION() });
  // last: the folder nobody may read (POSIX permissions; Windows has no chmod, see `cases`)
  const unreadable = process.platform !== "win32";
  if (unreadable) fs.chmodSync(LOCKED, 0o000);
  return { ...L, cases: { "folder:removed": [GONE], "folder:unreadable": unreadable ? [LOCKED] : [], "folder:unplugged": [DRIVE],
                          "link:none": ["lib1"], "zip:damaged": [path.join(L.downloads, "Broken - Album.zip")],
                          /* a state file that cannot be read empties the data the other cases need, so states
                             enter that note through DATA.state_problem (SHL-12) */
                          "state-file:unreadable": [] }, afterStart: null };
}

const BUILDERS = { typical: buildTypical, stress: buildStress, empty: buildEmpty, broken: buildBroken };

/** build profile `name` into `home` (which must not exist yet, or be empty); `now` defaults to its CLOCK */
async function build(name, home, { now } = {}) {
  if (!BUILDERS[name]) throw new Error("unknown profile " + name);
  fs.mkdirSync(home, { recursive: true });
  if (fs.readdirSync(home).length) throw new Error(home + " is not empty");
  const at = now != null ? now : CLOCK[name];
  const t0 = Date.now();
  const p = await BUILDERS[name](home, at);
  // the unreadable folder of `broken` keeps its time from before chmod; every other file gets the clock
  stamp(home, at);
  return { name, clock: at, ...p, seconds: (Date.now() - t0) / 1000 };
}

// ---------------- comparing two builds ----------------

const AUDIO = /\.(wav|aiff?|mp3|flac|m4a)$/i;
/** size, duration and tags of an audio file (encoders may stamp their version into the bytes) */
function audioInfo(file) {
  const { execFileSync } = require("child_process");
  const probe = require(path.join(ROOT, "node_modules", "ffprobe-static")).path;
  const out = JSON.parse(execFileSync(probe, ["-v", "error", "-show_entries", "format=duration:format_tags:stream_tags", "-of", "json", toolPath(file)], { encoding: "utf8" }));
  const tags = { ...(out.format && out.format.tags || {}) };
  for (const s of out.streams || []) Object.assign(tags, s.tags || {});
  for (const k of Object.keys(tags)) if (/^(encoder|encoded_by|isft|tsse)$/i.test(k)) delete tags[k];
  return { size: fs.statSync(file).size, duration: Number(out.format && out.format.duration).toFixed(3), tags: sortKeys(tags) };
}
function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
}
function replaceRoot(v, root) {
  if (typeof v === "string") return v.split(root).join("<SANDBOX>");
  if (Array.isArray(v)) return v.map((x) => replaceRoot(x, root));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [replaceRoot(k, root), replaceRoot(x, root)]));
  return v;
}

/** the normalised description of a built tree under `root` (S4): one line per entry */
function normalise(root, start = root) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(d, e.name), rel = path.relative(root, p).split(path.sep).join("/");
      let st;
      try { st = fs.lstatSync(p); } catch { continue; }
      const time = st.mtimeMs;
      if (e.isDirectory()) {
        let mode = "dir";
        try { fs.readdirSync(p); } catch { mode = "dir-unreadable"; }
        out.push({ rel, kind: mode, time });
        if (mode === "dir") walk(p);
        continue;
      }
      if (/\.zip$/i.test(e.name)) { let z = null; try { z = zipEntries(p); } catch { z = null; } out.push({ rel, kind: "zip", time, entries: z, size: z ? undefined : st.size }); continue; }
      if (/\.json$/i.test(e.name)) {
        let j;
        try { j = sortKeys(replaceRoot(JSON.parse(fs.readFileSync(p, "utf8")), root)); } catch { j = "unparsable " + st.size; }
        out.push({ rel, kind: "json", time, json: j });
        continue;
      }
      if (AUDIO.test(e.name) || !path.extname(e.name) && st.size > 1000) { out.push({ rel, kind: "audio", time, ...audioInfo(p) }); continue; }
      out.push({ rel, kind: "file", time, size: st.size, sha256: crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex") });
    }
  };
  walk(start);
  return out;
}
/** the differences between two normalised trees (empty when the builds are "the same state") */
function compare(a, b) {
  const diffs = [];
  const map = (l) => new Map(l.map((x) => [x.rel, JSON.stringify(x)]));
  const A = map(a), B = map(b);
  for (const [k, v] of A) if (!B.has(k)) diffs.push("only in first: " + k); else if (B.get(k) !== v) diffs.push("differs: " + k);
  for (const k of B.keys()) if (!A.has(k)) diffs.push("only in second: " + k);
  return diffs;
}

/* `node scripts/screens/profiles.js typical <home> [<now ms>]`: the typical profile into an existing
 * home, synchronously for a caller that waits (scripts/sample-home.js); prints its naId */
if (require.main === module) {
  const [name, home, now] = process.argv.slice(2);
  if (name !== "typical" || !home) { console.error("usage: profiles.js typical <home> [<now ms>]"); process.exit(2); }
  buildTypical(home, now ? Number(now) : CLOCK.typical).then((p) => { console.log(JSON.stringify({ naId: p.naId })); },
    (e) => { console.error(e.message); process.exit(1); });
}

module.exports = { NAMES, CLOCK, CAST, PLAYLIST, NA_ID, art, slug, toolPath, build, buildTypical, normalise, compare, audioArgs, runJobs };
