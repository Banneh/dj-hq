/** The user's own rekordbox XML (the file rekordbox imports from): reading it with every
 *  element's place in the text, and writing a changed text back through a backup, a re-read
 *  and a rename. It is edited in place as text, so everything a change does not touch keeps
 *  its exact bytes. Used by Fix cues (cuefix.ts) and the WAV to AIFF copy of an export
 *  (aiff.ts, reading only). */
import * as fs from "fs";

// ---------------- a tolerant, position-keeping XML reader ----------------

export interface El {
  name: string;
  /** offsets: `<` of the start tag, just past its `>`, start of the end tag (= tagEnd when
   *  self-closing), just past the end of the element */
  start: number; tagEnd: number; closeStart: number; end: number;
  selfClosing: boolean;
  attrs: Map<string, string>;
  children: El[];
}

const malformed = (why: string) => Object.assign(new Error("the rekordbox XML can't be read: " + why), { code: "rb_xml_malformed" });

export function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) =>
    e === "amp" ? "&" : e === "lt" ? "<" : e === "gt" ? ">" : e === "quot" ? '"' : e === "apos" ? "'"
      : String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));
}

const ATTR = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function parseAttrs(raw: string): Map<string, string> {
  const m = new Map<string, string>();
  ATTR.lastIndex = 0;
  for (let a; (a = ATTR.exec(raw));) m.set(a[1], unescapeXml(a[2] ?? a[3] ?? ""));
  return m;
}

/** The element tree with offsets; throws rb_xml_malformed on unbalanced tags. */
export function parse(text: string): El[] {
  const top: El[] = [];
  const stack: El[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const lt = text.indexOf("<", i);
    if (lt < 0) break;
    if (text.startsWith("<?", lt)) { const e = text.indexOf("?>", lt + 2); if (e < 0) throw malformed("unfinished declaration"); i = e + 2; continue; }
    if (text.startsWith("<!--", lt)) { const e = text.indexOf("-->", lt + 4); if (e < 0) throw malformed("unfinished comment"); i = e + 3; continue; }
    if (text.startsWith("<![CDATA[", lt)) { const e = text.indexOf("]]>", lt + 9); if (e < 0) throw malformed("unfinished CDATA"); i = e + 3; continue; }
    if (text.startsWith("<!", lt)) { const e = text.indexOf(">", lt + 2); if (e < 0) throw malformed("unfinished declaration"); i = e + 1; continue; }
    // find the tag's end, skipping quoted attribute values
    let j = lt + 1, q = "";
    for (; j < n; j++) {
      const c = text[j];
      if (q) { if (c === q) q = ""; }
      else if (c === '"' || c === "'") q = c;
      else if (c === ">") break;
    }
    if (j >= n) throw malformed("unfinished tag");
    const inner = text.slice(lt + 1, j);
    if (inner.startsWith("/")) {
      const name = inner.slice(1).trim();
      const el = stack.pop();
      if (!el || el.name !== name) throw malformed(`</${name}> does not close <${el ? el.name : "nothing"}>`);
      el.closeStart = lt; el.end = j + 1;
    } else {
      const self = inner.endsWith("/");
      const nm = /^[^\s/>]+/.exec(inner)?.[0];
      if (!nm) throw malformed("a tag without a name");
      const el: El = { name: nm, start: lt, tagEnd: j + 1, closeStart: j + 1, end: j + 1, selfClosing: self,
                       attrs: parseAttrs(inner.slice(nm.length, self ? -1 : undefined)), children: [] };
      (stack.length ? stack[stack.length - 1].children : top).push(el);
      if (!self) stack.push(el);
    }
    i = j + 1;
  }
  if (stack.length) throw malformed(`<${stack[stack.length - 1].name}> is never closed`);
  return top;
}

// ---------------- locations ----------------

/** A path or file://localhost URL as compared: decoded, NFC, case-folded, "/" separators. */
export function locationKey(locOrPath: string): string {
  let s = String(locOrPath || "");
  if (/^file:/i.test(s)) {
    s = s.replace(/^file:(\/\/localhost|\/\/)?/i, "");
    try { s = decodeURIComponent(s); } catch { s = s.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))); }
  }
  s = s.replace(/\\/g, "/");
  if (/^\/[A-Za-z]:\//.test(s)) s = s.slice(1);
  return s.normalize("NFC").toLowerCase();
}

// ---------------- reading and writing the file ----------------

const stamp = (d = new Date()) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};
/** The file as text: the path a symlink points to (the rename below must replace the
 *  real file, not the link), its bytes, the text without a BOM. Refused when the bytes
 *  aren't valid UTF-8: decoding would quietly change them, and every existing track must
 *  keep its exact bytes. */
function readXml(file: string): { file: string; bytes: Buffer; text: string; bom: boolean; st: fs.Stats } {
  let real: string, bytes: Buffer, st: fs.Stats;
  try { real = fs.realpathSync(file); st = fs.statSync(real); bytes = fs.readFileSync(real); }
  catch (e: any) {
    throw Object.assign(new Error("the rekordbox XML isn't there: " + file), { code: e?.code === "ENOENT" ? "rb_xml_not_found" : "rb_xml_unreadable" });
  }
  let text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes))
    throw Object.assign(new Error("the rekordbox XML has bytes that aren't UTF-8, so DJ HQ left it alone: " + file), { code: "rb_xml_not_utf8" });
  const bom = text.charCodeAt(0) === 0xfeff;
  if (bom) text = text.slice(1);   // kept out of the text, written back by swapIn
  return { file: real, bytes, text, bom, st };
}

type XmlRead = ReturnType<typeof readXml>;

/** Put `next` in the file's place: read it again (refuse if it changed meanwhile), copy it
 *  to <file>.backup-YYYYMMDD-HHMMSS next to it, write a temp file beside it and rename
 *  that over the original. Returns the backup's path. */
function swapIn({ file, bytes, bom, st }: XmlRead, next: string): string {
  const changed = () => Object.assign(new Error("the rekordbox XML changed while DJ HQ was working on it; nothing was written"), { code: "rb_xml_changed" });
  const again = (() => { try { return fs.readFileSync(file); } catch { return null; } })();
  const st2 = (() => { try { return fs.statSync(file); } catch { return null; } })();
  if (!again || !st2 || !again.equals(bytes) || st2.mtimeMs !== st.mtimeMs) throw changed();
  let backup = `${file}.backup-${stamp()}`;
  for (let i = 2; fs.existsSync(backup); i++) backup = `${file}.backup-${stamp()}-${i}`;
  fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
  const tmp = `${file}.djhq-tmp`;
  const fd = fs.openSync(tmp, "w", st.mode & 0o777);
  try {
    fs.writeFileSync(fd, (bom ? "\ufeff" : "") + next, "utf8");
    try { fs.fsyncSync(fd); } catch { /* ignore */ }
  } finally { fs.closeSync(fd); }
  // nothing was changed after all: no temp file and no extra backup are left behind
  const undo = () => { for (const f of [tmp, backup]) try { fs.unlinkSync(f); } catch { /* ignore */ } };
  // last look right before the swap
  const st3 = (() => { try { return fs.statSync(file); } catch { return null; } })();
  if (!st3 || st3.mtimeMs !== st.mtimeMs || st3.size !== st.size) { undo(); throw changed(); }
  try { fs.renameSync(tmp, file); }
  catch (e: any) {
    // Windows refuses while something holds the file open (rekordbox, a virus scanner,
    // a sync client): wait a moment and try once more, like writeFileAtomic
    const busy = e?.code === "EPERM" || e?.code === "EBUSY" || e?.code === "EACCES";
    try {
      if (!busy) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
      fs.renameSync(tmp, file);
    } catch (e2: any) {
      undo();
      throw Object.assign(new Error("the rekordbox XML is in use by another program; nothing was written (" + (e2?.code || e2?.message || e2) + ")"), { code: "rb_xml_in_use" });
    }
  }
  return backup;
}

/** Change the file through `fn` (the text in, the new text out, or null for no change),
 *  through swapIn. Returns the backup's path, or null when nothing changed. */
export function rewriteXmlFile(chosen: string, fn: (text: string) => string | null): { file: string; backup: string | null } {
  const x = readXml(chosen);
  const next = fn(x.text);
  if (next == null || next === x.text) return { file: x.file, backup: null };
  return { file: x.file, backup: swapIn(x, next) };
}
/** The file's text (no BOM) and the real path, for a look without writing. */
export function readXmlText(chosen: string): { file: string; text: string } {
  const x = readXml(chosen);
  return { file: x.file, text: x.text };
}
