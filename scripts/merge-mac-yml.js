/* CI: the arm64 and x64 Macs are built in two jobs, and each writes its own latest-mac.yml naming only
   its own zip. electron-updater reads one latest-mac.yml and picks the file for its arch from `files`
   (an "arm64" url on Apple Silicon, the others on Intel), so the two lists are joined into one.
   usage: node scripts/merge-mac-yml.js <out.yml> <in1.yml> <in2.yml> … */
const fs = require("fs");

// The oldest macOS the bundled Electron runs on (Electron 44 and newer: macOS 13). electron-updater
// compares this with os.release(), which on a Mac is the Darwin version (macOS 13 is Darwin 22), and
// a Mac below it reports "no update" instead of installing an app that would not start. Raise it
// together with package.json build.mac.minimumSystemVersion when Electron drops another macOS.
const MIN_DARWIN = "22.0.0";

function parse(text) {
  const out = { files: [], top: {} };
  let cur = null, inFiles = false;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let m;
    if ((m = /^([A-Za-z]\w*):\s*(.*)$/.exec(line))) {   // a top-level key
      inFiles = m[1] === "files" && !m[2];
      if (!inFiles) out.top[m[1]] = m[2];
      cur = null;
    } else if (inFiles && (m = /^\s*-\s+(\w+):\s*(.*)$/.exec(line))) {
      cur = { [m[1]]: m[2] }; out.files.push(cur);
    } else if (inFiles && cur && (m = /^\s+(\w+):\s*(.*)$/.exec(line))) {
      cur[m[1]] = m[2];
    } else {
      throw new Error("unexpected line in latest-mac.yml: " + line);
    }
  }
  return out;
}

const [outPath, ...inputs] = process.argv.slice(2);
if (!outPath || inputs.length < 2) { console.error("usage: merge-mac-yml.js <out> <in1> <in2> …"); process.exit(2); }
const docs = inputs.map((p) => parse(fs.readFileSync(p, "utf8")));
const versions = new Set(docs.map((d) => d.top.version));
if (versions.size !== 1) throw new Error("the builds disagree on the version: " + [...versions].join(", "));
const files = [];
for (const d of docs) for (const f of d.files) if (!files.some((g) => g.url === f.url)) files.push(f);
if (!files.some((f) => /arm64/.test(f.url)) || !files.some((f) => !/arm64/.test(f.url))) {
  throw new Error("need both an arm64 and an x64 zip, got: " + files.map((f) => f.url).join(", "));
}
// the legacy single-file fields name the Intel zip (older updaters without arch support are Intel)
const intel = files.find((f) => !/arm64/.test(f.url));
const dates = docs.map((d) => d.top.releaseDate).filter(Boolean).sort();
const lines = ["version: " + docs[0].top.version, "files:"];
for (const f of files) {
  const keys = Object.keys(f);
  lines.push("  - " + keys[0] + ": " + f[keys[0]]);
  for (const k of keys.slice(1)) lines.push("    " + k + ": " + f[k]);
}
lines.push("path: " + intel.url, "sha512: " + intel.sha512);
if (dates.length) lines.push("releaseDate: " + dates[dates.length - 1]);
lines.push("minimumSystemVersion: " + MIN_DARWIN);
fs.writeFileSync(outPath, lines.join("\n") + "\n");
console.log(fs.readFileSync(outPath, "utf8"));
