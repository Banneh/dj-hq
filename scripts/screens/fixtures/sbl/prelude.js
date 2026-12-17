/* Set builder frames: nothing sounds and nothing is read for sound. A media element keeps the source it is
 * given without loading it, so the decks of the transition preview and the bottom player stay where a state
 * put them; `play()` only resolves, and the decks' audio context never runs. The decks' engine is a stub too:
 * no worklet is loaded, nothing is decoded, and no position ever comes back, so a pressed Play holds still. */
(() => {
  const proto = HTMLMediaElement.prototype;
  Object.defineProperty(proto, "src", { configurable: true, get() { return this.getAttribute("data-src") || ""; }, set(v) { this.setAttribute("data-src", v); } });
  proto.play = function () { return Promise.resolve(); };
  const AC = window.AudioContext;
  if (!AC) return;
  window.AudioContext = class extends AC {
    constructor(...a) { super(...a); this.suspend().catch(() => {}); }
    resume() { return Promise.resolve(); }
    get audioWorklet() { return { addModule: () => Promise.resolve() }; }
    decodeAudioData() { return Promise.resolve(this.createBuffer(2, 1024, 44100)); }
  };
  // the engine holds whatever a start asks it about, so a pressed Play gets to its plan
  window.AudioWorkletNode = class {
    constructor() {
      const port = this.port = { onmessage: null, postMessage(m) {
        if (m.type === "ask") queueMicrotask(() => port.onmessage && port.onmessage({ data: { type: "held", paths: m.paths, ask: m.ask } }));
      } };
    }
    connect() {}
    disconnect() {}
  };
})();
