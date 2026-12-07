/* Sidebar, header and shared parts (group shl). */
"use strict";
const { closeAll, onPage, shows, both, settled } = require("../scenario-lib");

/** the Tasks panel with a Download all opened into its tracks and a Bandcamp run */
const TASKS = `
  QUEUE = []; Q_OPEN.clear();
  const now = Date.now();
  QUEUE.push({ id: 9001, label: tn('playlist.missing.dlAllTask', 4), status: 'running', started: now - 40000, done: 3, total: 4, msg: '', items: [
    { id: 9011, label: 'Nova Pulse - Daybreak', status: 'done', msg: 'Nova Pulse - Daybreak.wav', dl: { url: 'https://www.dropbox.com/s/sample/daybreak.wav?dl=0', id: '', name: 'Nova Pulse - Daybreak' } },
    { id: 9012, label: 'Perihelion - Wavelength', status: 'failed', msg: t('app.queue.noFileBulk'), dl: { url: 'https://www.dropbox.com/s/sample/wavelength.wav?dl=0', id: '', name: 'Perihelion - Wavelength' } },
    { id: 9013, label: 'Marrow & Vane - Cold Fusion', status: 'done', msg: 'Marrow & Vane - Cold Fusion.wav', dl: { url: 'https://www.dropbox.com/s/sample/cold-fusion.wav?dl=0', id: '', name: 'Marrow & Vane - Cold Fusion' } },
    { id: 9014, label: 'Oriel - Tidal (Original Mix)', status: 'running', msg: '', dl: { url: 'https://www.dropbox.com/s/sample/tidal.wav?dl=0', id: '', name: 'Oriel - Tidal (Original Mix)' } } ] });
  QUEUE.push({ id: 9002, label: t('app.queue.bandcamp'), status: 'done', started: now - 600000, ended: now - 540000, done: 3, total: 3, msg: tn('app.queue.bandcampFound', 1), items: [
    { label: 'Faye Idris - Paper Lanterns', status: 'miss', msg: t('tags.link.notFound') },
    { label: 'Kessler & Monroe - Half Light', status: 'done', msg: 'Half Light (Original Mix)' },
    { label: 'Solenne - Afterglow (Dub)', status: 'miss', msg: t('tags.link.notFound') } ] });
  QUEUE.push({ id: 9003, label: t('app.queue.tags', { lib: qLib() }), status: 'done', started: now - 900000, ended: now - 880000, done: 0, total: 0, msg: '' });
  Q_OPEN.add(9001);
  qToggle(document.getElementById('btn-queue'));
  return true;`;

module.exports = {
  contract: 1,
  group: { id: "shl", title: "Sidebar, header, shared parts" },
  setupDocument: settled,
  states: [
    { id: "SHL-01a", kind: "part", profile: "typical", layers: ["core", "min", "control"], covers: ["renderSidebar"], crop: ".sidebar",
      async enter(win) { await win.js(`go('missing'); return true;`); },
      assert: both(onPage("missing"), shows(".sidebar #nav")), leave: closeAll },
    { id: "SHL-07a", kind: "popover", profile: "typical", layers: ["core", "min"], covers: ["qToggle"],
      async enter(win) { await win.js(`go('missing'); ${TASKS}`); },
      assert: shows(".qpanel"),
      async leave(win) { await closeAll(win); await win.js(`QUEUE = []; Q_OPEN.clear(); return true;`); } },
    { id: "SHL-08a", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["openGuide"],
      async enter(win) { await win.js(`go('missing'); openGuide(); return true;`); await win.tick(500); },
      assert: shows(".guide-head"),
      async leave(win) { await win.js(`if (typeof closeGuide === 'function') closeGuide(true); return true;`); await closeAll(win); } },
    { id: "SHL-10a", kind: "part", profile: "typical", layers: ["core", "min"], covers: ["playFile"], crop: "#player",
      volatile: "the playback position comes from the audio element, which runs on real time",
      async enter(win) {
        await win.js(`go('have'); const t = DATA.tracks.find(x => x.file && x.path && !x.lossy); playFile(t.path, t.title, t.artist); return true;`);
        await win.waitFor("#player:not([hidden])");
        // paused at once: the bar stops moving, so the page can be idle (the position stays volatile)
        await win.js(`if (PLAYER.audio) { PLAYER.audio.pause(); PLAYER.audio.currentTime = 0; } return true;`);
      },
      assert: shows("#player"),
      async leave(win) { await win.js(`if (typeof stopPlayer === 'function') stopPlayer(); return true;`); await closeAll(win); } },
  ],
  missing: [],
};
