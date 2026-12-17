/* Made-up cover pictures for GET /api/cover in the screen states (groups sbl, rbl, key): a small PNG in two
 * colours that follow from the file's name, the same in every run; a few names get a 404, as a file whose
 * picture can't be read does. No file is read. */
"use strict";
const zlib = require("zlib");

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4), sum = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type), data]);
  len.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, sum]);
}
/** a `size` x `size` RGB picture: a disc of `b` on `a` */
function png(a, b, size = 40) {
  const head = Buffer.alloc(13), rows = Buffer.alloc(size * (size * 3 + 1));
  head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head[8] = 8; head[9] = 2;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const inside = Math.hypot(x - size * 0.62, y - size * 0.4) < size * 0.28, at = y * (size * 3 + 1) + 1 + x * 3;
    (inside ? b : a).forEach((v, k) => { rows[at + k] = v; });
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
const COLOURS = [[[38, 70, 83], [233, 196, 106]], [[106, 44, 112], [240, 128, 128]], [[20, 90, 70], [168, 218, 220]], [[140, 60, 30], [255, 214, 165]], [[30, 50, 120], [144, 190, 255]]];

/** the handler of "GET /api/cover" */
function cover(req) {
  const name = String((req.query && req.query.path) || "").split(/[\\/]/).pop();
  if (/Glass|Static/.test(name)) return { status: 404, text: "no picture" };
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 9973;
  const [a, b] = COLOURS[h % COLOURS.length];
  return { body: png(a, b), headers: { "content-type": "image/png" } };
}
/** which of the made-up files say they hold a picture: two of three */
const hasPic = (i) => i % 3 !== 2;

module.exports = { cover, hasPic };
