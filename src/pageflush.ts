/* What the page still holds back (web/pages/cues.js flushEdits: edits waiting their moment) is saved before the window
   goes: on a close, on a quit and before an update installs (src/main.ts). Asking again meanwhile waits for the same
   save, and every wait has a limit, so none of this can keep the app from quitting. */

/** how long the page gets to save before the app goes on without it */
export const PAGE_FLUSH_MS = 3000;
type Held = { preventDefault(): void };

export function createPageFlush(run: () => Promise<unknown>, ms = PAGE_FLUSH_MS) {
  let flushing: Promise<void> | null = null, done = false, quitting: Promise<unknown> | null = null, quitReady = false;
  const flush = (): Promise<void> => flushing ||= new Promise<void>((resolve) => {
    const end = () => { clearTimeout(timer); done = true; resolve(); };
    const timer = setTimeout(end, ms);
    Promise.resolve().then(run).then(end, end);
  });
  return {
    flush,
    /** a window's "close": held until the page has saved, then `close` asks for it again */
    close(e: Held, close: () => void): void {
      if (done) return;
      e.preventDefault();
      void flush().then(close);
    },
    /** the app's "before-quit": held until the page has saved and `after` is over, then `quit` asks for it again */
    quit(e: Held, after: () => unknown, quit: () => void): void {
      if (quitReady) return;
      e.preventDefault();
      quitting ||= flush().then(after).catch(() => {}).then(() => { quitReady = true; quit(); });
    },
    /** the app stays after all (an update that did not install): the next close or quit asks the page again */
    again(): void { flushing = quitting = null; done = quitReady = false; },
  };
}
