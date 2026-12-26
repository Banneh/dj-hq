/* Page-side helpers of the pls scenarios. PAGE_HELPERS is the body of an async function run in every
 * document (setupDocument): it defines window.__pls. Views are injected into the page (DATA, INBOX, BC,
 * FREEDL_GOT) and put back by __pls.back() in `leave`; nothing is written through the server. */
"use strict";

const PAGE_HELPERS = `
window.__pls = {
  saved: null, inbox: undefined, bc: undefined, got: [],
  /** the same view with other tracks: the counters the pages print are recomputed */
  view(tracks, extra) {
    const n = (f) => tracks.filter(f).length;
    return { ...DATA, ...(extra || {}), tracks: tracks.map((r, i) => ({ ...r, n: i + 1 })),
      have: n((r) => r.have), missing: n((r) => !r.have && !r.na), na_count: n((r) => r.na), in_inbox: n((r) => r.in_inbox),
      upgrades: n((r) => r.upgrade), new_count: n((r) => r.is_new || r.is_new_file), new_tracks: n((r) => r.is_new), new_files: n((r) => r.is_new_file),
      name_checks: n((r) => r.check_name), untagged: n((r) => r.tagged === false) };
  },
  put(tracks, extra) { if (!this.saved) this.saved = DATA; DATA = this.view(tracks, extra); render(); },
  /** the k rows matching pred with the longest names, patched, put in front of the others */
  flag(tracks, pred, k, patch) {
    const len = (r) => (r.title || '').length + (r.artist || '').length;
    const picked = tracks.filter(pred).sort((a, b) => len(b) - len(a)).slice(0, k);
    const ids = new Set(picked.map((r) => r.id));
    return [...picked.map((r, i) => ({ ...r, ...patch(r, i) })), ...tracks.filter((r) => !ids.has(r.id))];
  },
  names(tracks, pred, k) {
    const why = ['no-signal', 'known-right', 'remixer', 'mix-only'];
    return this.flag(tracks, pred, k, (r, i) => i === 0 && r.file
      ? { check_name: true, name_why: 'file-differs', file_artist: (r.artist || 'Unknown') + ' (file)', file_title: r.title }
      : { check_name: true, name_why: why[i % 4] });
  },
  matches(tracks, pred, k) {
    const m = [{ why: 'name' }, { why: 'longer', secs: 14 }, { why: 'file', other: 'Trance/Another Version.wav' }];
    return this.flag(tracks, pred, k, (r, i) => ({ check_match: true, match_ok: false, score: [0.82, 0.9, 0.7][i % 3], match_why: m[i % 3] }));
  },
  search(v) { const q = document.getElementById('q'); q.value = v; Q = v; renderTop(); },
  back() {
    if (this.saved) { DATA = this.saved; this.saved = null; }
    if (this.inbox !== undefined) { INBOX = this.inbox; this.inbox = undefined; }
    if (this.bc !== undefined) { BC = this.bc; this.bc = undefined; }
    for (const id of this.got) FREEDL_GOT.delete(id);
    this.got = [];
    MV_SHOW.set(null); HV_SHOW.set(null); Q = ''; EDIT_ID = null;
    for (const s of [MV_SORT, HV_SORT, AL_SORT, NW_SORT]) if (PREFS['sort.' + s.id]) s.set('');
    const q = document.getElementById('q'); if (q) q.value = '';
    render();
  },
};
return true;`;

module.exports = { PAGE_HELPERS };
