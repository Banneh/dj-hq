/* Test helper (row ID4): changes one pixel of a PNG in place.  electron pixel-flip.js <file.png> */
"use strict";
const { app, nativeImage } = require("electron");
const fs = require("fs");
if (process.platform === "darwin") { app.setActivationPolicy("prohibited"); if (app.dock) app.dock.hide(); }
app.whenReady().then(() => {
  const file = process.argv[2];
  const img = nativeImage.createFromPath(file);
  const size = img.getSize();
  const b = Buffer.from(img.toBitmap());
  const i = (10 * size.width + 10) * 4;
  b[i] = 255 - b[i]; b[i + 1] = 255 - b[i + 1]; b[i + 2] = 255 - b[i + 2];
  fs.writeFileSync(file, nativeImage.createFromBitmap(b, size).toPNG());
  app.exit(0);
});
