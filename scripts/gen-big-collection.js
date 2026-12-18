/* A large synthetic collection for measuring DJ HQ (scripts/measure-collection.js):
 *
 *   node scripts/gen-big-collection.js --out <dir> --files 20000 [--seed 1]
 *
 * writes <dir>/Music/Artist <n>/Album <m>/Artist <n> - <Title k>.mp3 (up to 40 artists with 10 albums
 * each): short sine tones from the bundled ffmpeg, each with its own frequency and length, so no two
 * files hold the same audio. Mostly 64 kbit/s MP3, 2% WAV, 1% FLAC, one file in ten without tags, and
 * 50 files one folder deeper (<album>/Extra). The same --seed gives the same names, formats and places.
 * --out must be missing or empty. When every file is written, the last thing made is the marker
 * <dir>/Music/.djhq-synthetic-collection.json ({"generator", "files", "seed", "list"}; "list" holds the path of
 * every file made, relative to Music with "/"): scripts/measure-collection.js measures only a folder that holds it
 * and nothing else, because DJ HQ's scan removes old temp-named files. */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

const MARKER = ".djhq-synthetic-collection.json", GENERATOR = "scripts/gen-big-collection.js";
const ARTISTS = 40, ALBUMS = 10, DEEP = 50;
const WORDS = ["Amber", "Harbour", "Signal", "Meridian", "Lantern", "Cobalt", "Tidal", "Ember", "Glacier", "Quartz", "Velvet", "Northern",
  "Paper", "Satellite", "Hollow", "Crimson", "Drift", "Aurora", "Static", "Monsoon", "Juniper", "Orbit", "Falcon", "Marble"];

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  return i < 0 ? fallback : process.argv[i + 1];
}
function fail(msg) { console.error(msg); process.exit(2); }

/** a small seeded generator (mulberry32) */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** the numbers 0 … n-1 in a seeded order */
function shuffled(n, rnd) {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** what to write: one { file, kind, secs, freq, artist, title, tagged } per file */
function plan(music, count, seed) {
  const rnd = random(seed), order = shuffled(count, rnd);
  const wavs = Math.round(count * 0.02), flacs = Math.round(count * 0.01);
  const kind = new Array(count).fill("mp3");
  order.slice(0, wavs).forEach((i) => (kind[i] = "wav"));
  order.slice(wavs, wavs + flacs).forEach((i) => (kind[i] = "flac"));
  const deep = new Set(shuffled(count, rnd).slice(0, Math.min(DEEP, count)));
  const word = () => WORDS[Math.floor(rnd() * WORDS.length)];
  return Array.from({ length: count }, (_, i) => {
    const artist = "Artist " + ((i % ARTISTS) + 1), album = "Album " + ((Math.floor(i / ARTISTS) % ALBUMS) + 1);
    const title = `${word()} ${word()} ${i + 1}`;
    const dir = path.join(music, artist, album, ...(deep.has(i) ? ["Extra"] : []));
    return { file: path.join(dir, `${artist} - ${title}.${kind[i]}`), kind: kind[i], artist, title,
             secs: (3 + i * 0.0001).toFixed(4), freq: (200 + i * 0.25).toFixed(2), tagged: i % 10 !== 9 };
  });
}

function ffmpegArgs(f) {
  const codec = f.kind === "mp3" ? ["-c:a", "libmp3lame", "-b:a", "64k"] : f.kind === "flac" ? ["-c:a", "flac"] : ["-c:a", "pcm_s16le"];
  const tags = !f.tagged ? [] : ["-metadata", `artist=${f.artist}`, "-metadata", `title=${f.title}`];
  return ["-nostdin", "-v", "error", "-f", "lavfi", "-i", `sine=frequency=${f.freq}:duration=${f.secs}`, "-ar", "44100", "-ac", "1", ...codec, ...tags,
    ...(f.kind === "wav" ? ["-write_id3v2", "1", "-id3v2_version", "3"] : []), f.file];   // what the app reads in a WAV
}

/** run ffmpeg for every file, one process per processor at a time */
function write(ffmpeg, files) {
  return new Promise((resolve, reject) => {
    let next = 0, done = 0, failed = false;
    const one = () => {
      if (failed || next >= files.length) return;
      const f = files[next++];
      execFile(ffmpeg, ffmpegArgs(f), (e, _out, err) => {
        if (failed) return;
        if (e) { failed = true; return reject(new Error(`ffmpeg failed for ${f.file}: ${String(err || e.message).slice(0, 300)}`)); }
        if (++done % 2000 === 0) console.log(`  ${done} of ${files.length}`);
        if (done === files.length) return resolve();
        one();
      });
    };
    for (let i = 0; i < os.cpus().length; i++) one();
  });
}

async function main() {
  const out = arg("out"), count = Number(arg("files")), seed = Number(arg("seed", "1"));
  if (!out || !Number.isInteger(count) || count < 1 || !Number.isInteger(seed)) fail("usage: node scripts/gen-big-collection.js --out <dir> --files <n> [--seed 1]");
  const dir = path.resolve(out);
  if (fs.existsSync(dir) && (!fs.statSync(dir).isDirectory() || fs.readdirSync(dir).length)) fail(`${dir} exists and is not an empty folder`);
  const ffmpeg = require("ffmpeg-static");
  const files = plan(path.join(dir, "Music"), count, seed);
  for (const d of new Set(files.map((f) => path.dirname(f.file)))) fs.mkdirSync(d, { recursive: true });
  const t0 = Date.now();
  await write(ffmpeg, files);
  const list = files.map((f) => path.relative(path.join(dir, "Music"), f.file).split(path.sep).join("/")).sort();
  fs.writeFileSync(path.join(dir, "Music", MARKER), JSON.stringify({ generator: GENERATOR, files: files.length, seed, list }) + "\n");
  const bytes = files.reduce((n, f) => n + fs.statSync(f.file).size, 0);
  console.log(`${files.length} files in ${path.join(dir, "Music")}: ${((Date.now() - t0) / 1000).toFixed(1)} s, ${(bytes / 1e9).toFixed(2)} GB`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
