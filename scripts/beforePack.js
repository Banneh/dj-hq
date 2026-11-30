/* electron-builder beforePack: refuse to package a dist/ that does not match src/.
   tsc leaves the output of deleted sources behind, and electron-builder packs dist/**: a stale
   file would ship code that no longer exists. `npm run build` clears dist/ first (prebuild), so a
   file without a source means the build was skipped. */
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const dist = path.join(root, "dist");

/** every .js under dist/, relative to it */
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith(".js")) out.push(path.relative(dist, p));
  }
  return out;
}

exports.default = async function beforePack() {
  if (!fs.existsSync(dist)) throw new Error("dist/ is missing: run npm run build first");
  const orphans = walk(dist).filter((rel) => {
    const src = path.join(root, "src", rel.replace(/\.js$/, ".ts"));
    return !fs.existsSync(src);
  });
  if (orphans.length) {
    throw new Error(
      "dist/ has files without a source in src/ (stale build, run npm run build):\n  " + orphans.join("\n  "),
    );
  }
};
