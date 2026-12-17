/* Set builder frames: nothing sounds and nothing is read for sound. A media element keeps the source it is
 * given without loading it, so the decks of the transition preview and the bottom player stay where a state
 * put them; `play()` only resolves, and the preview's audio context never runs. */
(() => {
  const proto = HTMLMediaElement.prototype;
  Object.defineProperty(proto, "src", { configurable: true, get() { return this.getAttribute("data-src") || ""; }, set(v) { this.setAttribute("data-src", v); } });
  proto.play = function () { return Promise.resolve(); };
  const AC = window.AudioContext;
  if (!AC) return;
  window.AudioContext = class extends AC {
    constructor(...a) { super(...a); this.suspend().catch(() => {}); }
    resume() { return Promise.resolve(); }
  };
})();
