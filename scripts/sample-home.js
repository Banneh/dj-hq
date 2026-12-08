/* The throw-away home the screenshot scripts run the app in (screenshots.js for the README,
 * the screens tool's `typical` profile is the same data): a sample library with real audio files, a Downloads
 * folder and the app's data folder, with made-up artists and tracks (the same cast as the guided
 * tour's sample data). Requiring it builds the folders and points HOME at them; cleanup() removes
 * them again. Nothing of yours is touched. The cast, its files and its data are the `typical`
 * profile of the screens tool (scripts/screens/profiles.js), built here with today's dates. */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
/* The sandbox home. On a Mac it is /Users/Shared, so the paths in the pictures read
 * ~/Music/Trance and ~/Downloads like everyone's; elsewhere the system temp dir.
 * Only folders that do not exist yet are created, and only those are removed again. */
const SHARED = "/Users/Shared";
let HOME = path.join(os.tmpdir(), "djhq-screens");
const created = [];
function claim(dir) {
  if (fs.existsSync(dir)) throw new Error(`${dir} exists already — not touching it`);
  fs.mkdirSync(dir, { recursive: true });
  created.unshift(dir);   // removed in reverse order
}
function cleanup() {
  for (const d of created) fs.rmSync(d, { recursive: true, force: true });
}
if (process.platform === "darwin") {
  try { fs.accessSync(SHARED, fs.constants.W_OK); HOME = SHARED; } catch {}
}
if (HOME !== SHARED) fs.rmSync(HOME, { recursive: true, force: true });
process.env.HOME = HOME;   // os.homedir() → the sandbox
delete process.env.DJ_HQ_DO_ALL_FEATURE_ENABLED;   // the screens show the app as it ships: without Do everything (a feature switch)
delete process.env.dj_hq_do_all_feature_enabled;
// nor developer mode or an addon built from source (feature switches too)
for (const k of ["DJ_HQ_DEVELOPER_MODE", "dj_hq_developer_mode", "DJHQ_ADDON_DIR", "DJHQ_ADDON_URL", "DJHQ_ADDON_CHANNEL", "DJHQ_ADDONS"]) delete process.env[k];
process.env.USERPROFILE = HOME;

const DATA = path.join(HOME, "Library", "Application Support", "DJ HQ");
if (HOME === SHARED) { claim(path.join(HOME, "Music")); claim(path.join(HOME, "Downloads")); claim(path.join(HOME, "Library")); }
else claim(HOME);

// ---------------- the sample playlist ----------------

/* built in a child process so that this require stays synchronous, as the scripts expect */
const { art } = require("./screens/profiles");
const built = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, "screens", "profiles.js"), "typical", HOME, String(Date.now())],
  { encoding: "utf8", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: ["ignore", "pipe", "inherit"] }).trim().split("\n").pop());
const naId = built.naId;

module.exports = { ROOT, HOME, DATA, naId, art, cleanup };
