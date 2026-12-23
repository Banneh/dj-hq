/* Beatport links for missing tracks. The server asks MusicBrainz (src/beatport.ts); here a run is
   started after a refresh and followed in the Tasks list. Plain fetch, not api(): a background run
   must not count as busy. "Search on Beatport" (rowMenu, pages/playlist.js) only opens a browser. */
let BP_ON = false;   // a run is followed right now
let BP_AGAIN = 0;    // the timer of the run that goes on after a pause
async function beatportRun() {
  if (!DATA || !DATA.ready || (DATA.settings && !DATA.settings.bandcamp)) return;
  const lib = DATA.active;
  try {
    const run = await fetch('/api/beatport/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(r => r.json());
    if (!run.running || BP_ON) return;
    BP_ON = true;
    qTask(t('beatport.task'), task => bpFollow(task, lib), { quiet: true }).catch(() => {}).finally(() => { BP_ON = false; });
  } catch { /* the server is closing, or offline: the next refresh tries again */ }
}
async function bpFollow(task, lib) {
  let p, miss = 0;
  for (;;) {
    try {
      p = await fetch('/api/beatport/progress').then(r => r.json()); miss = 0;
      task.done = p.done; task.total = p.total; qRender();
      if (!p.running) break;
    } catch (e) { if (++miss > 5) throw e; }
    await new Promise(r => setTimeout(r, 3000));
  }
  task.msg = tn('beatport.found', p.found);
  // MusicBrainz is busy now and then: nothing the user has to act on, the search goes on by itself after the pause
  if (p.error) {
    task.msg = [p.found > 0 ? task.msg : '', t('beatport.stopped')].filter(Boolean).join('. ');
    clearTimeout(BP_AGAIN);
    BP_AGAIN = setTimeout(beatportRun, Math.max(0, p.paused_until - Date.now()) + 5000);
  }
  if (p.found > 0) bpShow(lib);
}
/** the found links into the rows, once the user is not mid-action (as bcFlush) */
async function bpShow(lib) {
  const here = () => !!DATA && DATA.active === lib, wait = () => { setTimeout(() => bpShow(lib), 3000); };
  if (!here()) return;
  if (busy() || MENU) return wait();
  try {
    const v = await api('/api/rescan', {});
    if (!here() || v.active !== lib) return;
    if (busy() || MENU) return wait();
    DATA = v; render();
  } catch { /* the next view brings them */ }
}
async function beatportReject(id) {
  try { DATA = await api('/api/beatport/reject', { id }); render(); toast(t('beatport.rejected')); }
  catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
}
