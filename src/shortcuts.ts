/* Keyboard shortcuts as the preferences keep them (PREFS.keys; web/shortcuts.js is the model: the
 * defaults, matching a keydown, the editor). PREFS.keys holds the keys you changed, by action id:
 * { "$v": 2, "cue.loop": "Mod+Alt+KeyL", "mod.hotDel": "Shift" }. A key is its modifiers, in the
 * order of MODS, then the physical key (KeyboardEvent.code); a delete modifier (mod.hotDel,
 * mod.memDel) is modifiers only.
 *
 * Mod is the primary modifier: Cmd on a Mac, Ctrl on Windows and Linux, so one set of keys works on
 * every computer (the set is shared between computers). Ctrl and Meta are the physical keys that are
 * not the primary one there: Control on a Mac, the Windows / Super key elsewhere.
 *
 * Format 1 (DJ HQ 3.7 and older, a set without "$v") named the physical modifiers of the computer
 * that saved it: 'Meta+KeyM' was Cmd+M on a Mac, 'Ctrl+KeyM' Ctrl+M on Windows. migrateKeys turns
 * such a set into format 2 once, on the computer that wrote it (core.init); a set with "$v" is
 * never rewritten, so a set that came from another computer keeps its meaning. Either form matches
 * the same keys on the computer that saved it (web/shortcuts.js reads Ctrl and Meta literally). */

/** the format of a set with Mod; KEYS_FORMAT_FIELD holds it (never an action: their ids have a dot) */
export const KEYS_FORMAT = 2;
export const KEYS_FORMAT_FIELD = "$v";
/** a stored key's modifiers, in this order */
const MODS = ["Mod", "Ctrl", "Alt", "Shift", "Meta"];

/** the physical modifier Mod is on a platform (process.platform): Cmd (Meta) on a Mac, Ctrl elsewhere */
export const primaryMod = (platform: string): string => (platform === "darwin" ? "Meta" : "Ctrl");

/** the app menu's role items that have a key of their own, by key code: a shortcut of the user's with the
 *  primary modifier on that key takes it (web/shortcuts.js sends those keys as `taken`) */
export const MENU_KEYS: Record<string, string[]> = {
  KeyH: ["hide", "hideOthers"], KeyM: ["minimize"], KeyR: ["reload"], KeyI: ["toggleDevTools"],
  Digit0: ["resetZoom"], Equal: ["zoomIn"], Minus: ["zoomOut"], KeyF: ["togglefullscreen"],
};
/** the menu roles whose key these combos take on this system, sorted */
export function menuRolesFreed(combos: string[], platform: string): string[] {
  const prim = primaryMod(platform), roles = new Set<string>();
  for (const c of combos) {
    const p = c.split("+"), code = p.pop() || "";
    if (p.includes(prim)) for (const r of MENU_KEYS[code] || []) roles.add(r);
  }
  return [...roles].sort();
}

/** a menu template item, as far as freeMenuItems reads it (no Electron import here) */
export interface MenuTplItem {
  role?: string; label?: string; registerAccelerator?: boolean; accelerator?: string;
  click?: (...a: any[]) => void; submenu?: unknown;
}
/** Free the freed roles' keys in a menu template, submenus included. Windows and Linux: the item keeps
 *  its role and its accelerator is not registered (registerAccelerator). A Mac ignores that option, so
 *  there the item loses its role and key and keeps its click (actions[role], what the role would do);
 *  a role without an action falls back to registerAccelerator. Other items are not touched. */
export function freeMenuItems(items: MenuTplItem[], freed: Set<string>, platform: string, actions: Record<string, () => void>): void {
  for (const it of items) {
    const role = it.role;
    if (role && freed.has(role)) {
      if (platform === "darwin" && actions[role]) {
        delete it.role; delete it.accelerator;
        it.click = () => actions[role]();
      } else it.registerAccelerator = false;
    }
    if (Array.isArray(it.submenu)) freeMenuItems(it.submenu as MenuTplItem[], freed, platform, actions);
  }
}

/** A key as format 2 writes it on this platform: its primary modifier becomes Mod, the modifiers in
 *  order. null when it isn't one (an empty part, a modifier this format doesn't know). */
export function neutralCombo(c: string, platform: string): string | null {
  const parts = c.split("+");
  if (parts.some((p) => !p)) return null;
  const code = MODS.includes(parts[parts.length - 1]) ? "" : parts.pop()!;   // a delete modifier has no key
  if (!parts.every((m) => MODS.includes(m))) return null;
  const prim = primaryMod(platform), have = new Set(parts.map((m) => (m === prim ? "Mod" : m)));
  return [...MODS.filter((m) => have.has(m)), ...(code ? [code] : [])].join("+");
}

/** A format 1 set as format 2, the primary modifier of `platform` (the computer that saved it)
 *  written as Mod and the set marked with its format. Anything else is returned as it is (changed
 *  false): no set, a set already marked (format 2, or a newer one this version doesn't know), a
 *  value that is no set; so is an entry that isn't a key this format knows. */
export function migrateKeys(keys: unknown, platform: string): { keys: unknown; changed: boolean } {
  if (!keys || typeof keys !== "object" || Array.isArray(keys)) return { keys, changed: false };
  const src = keys as Record<string, unknown>;
  if (Object.prototype.hasOwnProperty.call(src, KEYS_FORMAT_FIELD)) return { keys, changed: false };
  const out: Record<string, unknown> = { [KEYS_FORMAT_FIELD]: KEYS_FORMAT };
  for (const [id, v] of Object.entries(src)) {
    const value = typeof v === "string" ? neutralCombo(v, platform) ?? v : v;
    // an own "__proto__" (JSON can have one) stays a plain entry
    Object.defineProperty(out, id, { value, enumerable: true, writable: true, configurable: true });
  }
  return { keys: out, changed: true };
}
