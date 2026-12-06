#!/usr/bin/env node
/* Checks the docs for agents and contributors against the code, so a map can't drift unnoticed:
 *
 *   - every backticked repo path exists (`src/…`, `web/…`, `scripts/…`, `docs/…`, `.github/…`,
 *     `.claude/…`, `build/…`, root files, and bare `name.ts` = src/name.ts); `{a,b}` is expanded;
 *     a path with `<…>` or `*` needs its fixed folder part to exist
 *   - a file and its symbols are greppable: `path/file.ts symbol`, `path/file.ts` `symbol`, and
 *     `module.symbol` where src/module.ts exists
 *   - every `npm run X` names a script in package.json
 *   - every relative markdown link points at a file that exists (and a heading, for `#anchor`)
 *   - no line numbers: `file.ts:123`, `` `:123` ``, `l. 123`
 *   - every map (docs/ARCHITECTURE.md, docs/arch/**) says "Verified at <sha>, <date>"
 *
 *   node scripts/check-docs.js        (also part of `npm run docs:check`; CI runs it)
 *
 * Node only, no dependencies, any OS. Paths outside the repo (`../…`) are not checked. */
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SRC_EXT = /\.(ts|js|mjs|cjs|css|html)$/;
const FILE_EXT = /\.(ts|js|mjs|cjs|css|html|md|json|ya?ml|ps1|plist|svg|png|txt)$/;
const REPO_DIRS = /^(src|web|scripts|docs|\.github|\.claude|build)\//;
const ROOT_FILES = new Set(["AGENTS.md", "CLAUDE.md", "README.md", "README.pl.md", "package.json",
  "package-lock.json", "tsconfig.json", "LICENSE", ".gitignore"]);
const IDENT = /^[A-Za-z_$][\w$]*$/;

const rel = (abs) => path.relative(ROOT, abs).split(path.sep).join("/");
const readText = (abs) => fs.readFileSync(abs, "utf8").replace(/\r\n/g, "\n");
const existsRel = (r) => fs.existsSync(path.join(ROOT, ...r.split("/")));

function docFiles() {
  const out = [];
  for (const f of ["AGENTS.md", "CLAUDE.md", "web/AGENTS.md", "web/CLAUDE.md"]) if (existsRel(f)) out.push(path.join(ROOT, f));
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "screens") walk(p); }
      else if (e.name.endsWith(".md")) out.push(p);
    }
  };
  walk(path.join(ROOT, "docs"));
  walk(path.join(ROOT, ".claude", "agents"));
  return out.sort();
}

const scripts = Object.keys(JSON.parse(readText(path.join(ROOT, "package.json"))).scripts || {});
const fileCache = new Map();
function fileText(r) {
  if (!fileCache.has(r)) fileCache.set(r, existsRel(r) && fs.statSync(path.join(ROOT, r)).isFile() ? readText(path.join(ROOT, r)) : null);
  return fileCache.get(r);
}
const hasSymbol = (r, sym) => {
  const t = fileText(r);
  if (t === null) return false;
  const esc = sym.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\w$])${esc}($|[^\\w$])`).test(t);
};

function expand(p) {   // a{b,c}d → abd, acd (one level is enough for the docs)
  const m = /\{([^{}]*,[^{}]*)\}/.exec(p);
  if (!m) return [p];
  return m[1].split(",").flatMap((alt) => expand(p.slice(0, m.index) + alt + p.slice(m.index + m[0].length)));
}

/** a backticked token as a repo path, or null when it isn't one */
function asRepoPath(tok) {
  if (/^\.\.\//.test(tok) || /^[a-z]+:\/\//.test(tok)) return null;
  if (ROOT_FILES.has(tok)) return tok;
  if (REPO_DIRS.test(tok)) return tok.replace(/[.,;:]+$/, "");
  if (/^[\w-]+\.ts$/.test(tok)) return "src/" + tok;
  return null;
}

/** a bare script name (`app.js`, `keys.js`) as its one file in web/, web/pages/ or scripts/ */
function bareSource(tok) {
  if (!/^[\w-]+\.(js|ts)$/.test(tok)) return null;
  if (tok.endsWith(".ts")) return existsRel("src/" + tok) ? "src/" + tok : null;
  const hits = ["web/", "web/pages/", "scripts/", "scripts/lib/"].map((d) => d + tok).filter(existsRel);
  return hits.length === 1 ? hits[0] : null;
}

function pathProblem(p) {
  for (const one of expand(p)) {
    const wild = one.search(/[<*]/);
    if (wild >= 0) {
      const dir = one.slice(0, one.lastIndexOf("/", wild) + 1);
      if (dir && !existsRel(dir.replace(/\/$/, ""))) return `folder ${dir} does not exist`;
      continue;
    }
    if (!existsRel(one.replace(/\/$/, ""))) return `${one} does not exist`;
  }
  return null;
}

function slugs(abs) {
  const seen = new Map();
  const out = new Set();
  let fence = false;
  for (const line of readText(abs).split("\n")) {
    if (/^\s*```/.test(line)) fence = !fence;
    if (fence) continue;
    const m = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (!m) continue;
    let s = m[1].toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/ /g, "-");
    const n = seen.get(s) || 0;
    seen.set(s, n + 1);
    out.add(n ? `${s}-${n}` : s);
  }
  return out;
}

function checkFile(abs, problems) {
  const r = rel(abs);
  const lines = readText(abs).split("\n");
  const say = (i, msg) => problems.push(`${r}:${i + 1}: ${msg}`);
  const isMap = r === "docs/ARCHITECTURE.md" || r.startsWith("docs/arch/");
  if (isMap && !/Verified at [0-9a-f]{7,40}, \d{4}-\d{2}-\d{2}/.test(lines.slice(0, 12).join("\n")))
    say(0, 'a map needs "Verified at <sha>, <yyyy-mm-dd>" in its first lines');
  let fence = false;
  lines.forEach((line, i) => {
    if (/^\s*```/.test(line)) { fence = !fence; return; }

    // line numbers drift: name the file and the symbol instead
    const ln = /\b[\w.\/-]+\.(?:ts|js|md|json|ya?ml|css|html):\d+/.exec(line) || /`:\d+(?:[-–]\d+)?`/.exec(line)
      || /(^|[\s(])l\.\s?\d+/.exec(line);
    if (ln) say(i, `line number reference "${ln[0].trim()}": use the file and the symbol name`);

    for (const m of line.matchAll(/npm run ([\w:.-]*[\w])/g))
      if (!scripts.includes(m[1])) say(i, `"npm run ${m[1]}": no such script in package.json`);

    if (fence) return;

    for (const m of line.replace(/(`+)[^`]+?\1/g, "").matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
      const target = m[1];
      if (/^[a-z]+:/i.test(target)) continue;
      const [file, anchor] = target.split("#");
      const dest = file ? path.resolve(path.dirname(abs), decodeURI(file)) : abs;
      if (rel(dest).startsWith("..")) continue;   // outside the repo (the workspace): not checkable here
      if (!fs.existsSync(dest)) { say(i, `link to ${target}: ${rel(dest)} does not exist`); continue; }
      if (anchor && dest.endsWith(".md") && !slugs(dest).has(anchor.toLowerCase())) say(i, `link to ${target}: no heading #${anchor}`);
    }

    // inline code spans, in order, with the text between them
    const spans = [];
    const re = /(`+)([^`]+?)\1/g;
    let m;
    while ((m = re.exec(line))) spans.push({ text: m[2].trim(), start: m.index, end: m.index + m[0].length });
    spans.forEach((sp, k) => {
      const words = sp.text.split(/\s+/);
      const head = words[0];
      const repoPath = asRepoPath(head);
      if (repoPath) {
        const pr = pathProblem(repoPath);
        if (pr) { say(i, `\`${sp.text}\`: ${pr}`); return; }
      }
      const source = repoPath && SRC_EXT.test(repoPath) && !/[<*{]/.test(repoPath) ? repoPath : bareSource(head);
      if (source) {
        // `path symbol symbol` in one span
        if (words.length > 1 && words.slice(1).every((w) => w.replace(/\(\)$/, "").split("/").every((x) => IDENT.test(x)))) {
          for (const w of words.slice(1)) for (const x of w.replace(/\(\)$/, "").split("/"))
            if (!hasSymbol(source, x)) say(i, `\`${sp.text}\`: ${x} not found in ${source}`);
        }
        // `path` `symbol`, `symbol` … right after it
        if (words.length === 1) {
          for (let j = k + 1; j < spans.length; j++) {
            const gap = line.slice(spans[j - 1].end, spans[j].start);
            if (!(j === k + 1 ? /^\s*\(?\s*$/ : /^\s*[,/+]\s*$/).test(gap)) break;
            const sym = spans[j].text.replace(/\(\)$/, "");
            if (!IDENT.test(sym)) break;
            if (!hasSymbol(source, sym)) say(i, `\`${head}\` \`${sym}\`: ${sym} not found in ${source}`);
          }
        }
        return;
      }
      // `module.symbol` for src/module.ts
      const ms = /^([a-z][\w]*)\.([A-Za-z_$][\w$]*)(\(.*\))?$/.exec(sp.text);
      if (ms && !FILE_EXT.test("." + ms[2]) && !/^(xml|db|txt|tmp|zip|dmg|exe|wav|aif|aiff|mp3|flac|icloud|djhq)$/.test(ms[2])
        && existsRel(`src/${ms[1]}.ts`) && !hasSymbol(`src/${ms[1]}.ts`, ms[2]))
        say(i, `\`${sp.text}\`: ${ms[2]} not found in src/${ms[1]}.ts`);
    });
  });
}

function main() {
  const problems = [];
  const files = docFiles();
  for (const f of files) checkFile(f, problems);
  for (const p of problems) console.error(p);
  if (problems.length) {
    console.error(`\n${problems.length} problem(s) in the docs. Fix the doc (or the code it names), then run again.`);
    process.exit(1);
  }
  console.log(`docs ok: ${files.length} files checked`);
}

main();
