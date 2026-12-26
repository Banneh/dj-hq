# web/: the page side of DJ HQ

Plain JS served as it is (no framework, no bundler, no build step). Everything is global on purpose:
markup uses inline `onclick` handlers. The repo rules in `../AGENTS.md` apply; the map of this folder is
[../docs/arch/web.md](../docs/arch/web.md).

## Conventions

- **Script order** is `web/index.html`: `i18n.js`, every `lang/en/*.js`, every `lang/pl/*.js`, `app.js`,
  `shortcuts.js`, `listkit.js`, `addons.js`, the pages, the rest, then `boot()`. A file that isn't listed there never runs
  (`docs/generated/modules.md` flags one).
- **The view:** every mutating `api()` call answers the full view; assign it (`DATA = v; render()`), don't
  patch `DATA` by hand. `api(path, body?)` POSTs when a body is given and throws an Error with
  `.code` / `.vars` on `{error}`.
- **Strings:** `t(key, vars)` plain text, `th` safe HTML (only `<b><i><kbd><br>`), `tn` / `tnh` plurals
  (`{one, few, many, other}`: Polish needs all). Never call `t()` at a script's top level (the language
  isn't set yet). Error text: `errText(e, area)`, which looks up `<area>.code.<code>`, then
  `err.<code>`. Every key in both `lang/en/` and `lang/pl/`.
- **Lists:** a filter is `showFilter`, not a chip; counts, sorting, arrow keys and selection come from
  `listkit.js` too ([../docs/arch/web.md](../docs/arch/web.md#the-shell-in-detail)).
- **Keys:** a new shortcut goes into `KB_DEF` in `web/shortcuts.js`; handlers test `kbIs(e, id)`; never
  hard-code `e.key`.
- **Optional modules** (`sync.js`, extension UI): hooks into the shell are guarded with
  `typeof fn === 'function'`, so the page works without them.
- **Sizes come from tokens** in `web/app.css` `:root`: type `--fs-meta|control|label|section|dialog|page|display`
  (with `--lh-*`), space `--sp-1`…`--sp-6` (4 px step), radius `--r-sm|md|lg|xl` (`50%` for circles,
  `--r-pill` only for a switch track), colours from the palette tokens. No new raw font size, radius
  or off-step gap; no blur, glow or decorative gradient; no icon tile in front of a heading.
- **Headless:** `revealItem()` returns null and pickers answer `{unsupported: true}`; the UI must hide or
  explain those actions.

## Adding a page

1. `web/pages/<id>.js` registering `PAGES.<id>` (the contract is documented at the top of `web/app.js`:
   `title`, `sub`, `actions`, `tools`, `body(q)`, `search`, `after`, `selbar`, `onShow`, `onHide`, `place`, `placeBack`,
   `onCover`, `toast`, `noData`), plus `web/pages/<id>.css` if it needs styles.
2. `<script>` and `<link>` in `web/index.html` (pages load after `app.js`).
3. Strings in BOTH `web/lang/en/<area>.js` and `web/lang/pl/<area>.js`, each with its `<script>` tag (the
   en block, then the pl block).
4. A `NAV` entry in `web/app.js` with the label `app.nav.<id>` in `lang/*/app.js`.
5. Optionally a Guide entry (`web/guide.js`, `lang/*/guide.js`).
6. Update `docs/arch/web.md` and run `npm run docs:gen` in the same commit.
7. A new page, dialog, menu or branch of one needs a state of the screens tool
   (`scripts/screens/scenarios/`, [runbook](../docs/runbooks/headless-testing.md#the-screens-tool-npm-run-screensux)):
   `npm run test:screens` fails on one that no state, sheet or exclusion names.

## Adding an endpoint the page calls

A function in `src/core.ts` returning `buildView()` / `answerWith(ref)`; a `case` in `src/server.ts`
with the right wrapper (`route` / `idle` / `direct`, see `docs/arch/server-routes.md`); new error codes
in `lang/en/err.js` and `lang/pl/err.js`; the README HTTP API table if it is user-visible.
