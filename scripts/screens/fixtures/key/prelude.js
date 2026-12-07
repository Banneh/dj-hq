/* Track analysis frames: nothing sounds and nothing plays. A file in the deck still loads its audio
 * (its length is read from the file), but `play()` only resolves, so the play head stays where the state
 * put it; the piano's audio context starts suspended and never resumes, so its notes are only drawn. */
(() => {
  HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  class QuietContext extends AC {
    constructor(...a) { super(...a); this.suspend().catch(() => {}); }
    resume() { return Promise.resolve(); }
  }
  window.AudioContext = QuietContext;
  window.webkitAudioContext = QuietContext;
})();
