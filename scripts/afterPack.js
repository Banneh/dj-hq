/* electron-builder afterPack hook: ad-hoc sign the macOS app bundle when no Developer ID signs it.
   With a Developer ID (CI: CSC_LINK; locally: CSC_NAME or one found in the keychain unless
   CSC_IDENTITY_AUTO_DISCOVERY=false) electron-builder signs and notarizes after this hook, so it
   does nothing. Without one there is nothing to notarize, but a complete ad-hoc
   signature still matters: an app whose seal is missing or broken gets macOS's
   "damaged, move to Bin" dialog, which can only be fixed from Terminal. A properly
   sealed ad-hoc app gets the "Apple couldn't verify" dialog instead, which users can
   get past in System Settings → Privacy & Security → Open Anyway. */
const { execFileSync } = require("child_process");
const path = require("path");

/** a "Developer ID Application" identity in the keychain (what electron-builder would find) */
function hasDeveloperId() {
  try { return /Developer ID Application/.test(execFileSync("security", ["find-identity", "-v", "-p", "codesigning"], { encoding: "utf8" })); }
  catch { return false; }
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "darwin") return;
  const env = process.env;
  if (env.CSC_LINK || env.CSC_NAME || (env.CSC_IDENTITY_AUTO_DISCOVERY !== "false" && hasDeveloperId())) {
    console.log("  • Developer ID signing follows: no ad-hoc signature");
    return;
  }
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const sign = (p, extra = []) => execFileSync("codesign", ["--force", "--sign", "-", "--timestamp=none", ...extra, p], { stdio: "inherit" });
  // helper binaries that live outside the standard bundle locations: sign them first,
  // then the bundle itself (inside-out, like codesign expects)
  const unpacked = path.join(app, "Contents", "Resources", "app.asar.unpacked", "node_modules");
  for (const bin of [["ffmpeg-static", "ffmpeg"], ["ffprobe-static", "bin", "darwin", context.arch === 3 ? "arm64" : "x64", "ffprobe"]]) {
    const p = path.join(unpacked, ...bin);
    try { sign(p); } catch (e) { console.warn("  • could not sign", p, e.message); }
  }
  sign(app, ["--deep", "--options", "runtime", "--entitlements", path.join(__dirname, "entitlements.plist")]);
  execFileSync("codesign", ["--verify", "--deep", "--strict", "--verbose=2", app], { stdio: "inherit" });
  console.log("  • ad-hoc signed", path.basename(app));
};
