// The main window's size for the display it is on. No Electron here, so it is tested alone (scripts/test-winsize.js).

export interface Area { width: number; height: number }
export interface Bounds extends Area { x: number; y: number }

const DEFAULT: Area = { width: 1680, height: 1000 };
const MIN: Area = { width: 1440, height: 800 };

/** the size the window opens with and the smallest one it may take, each clamped to the display's work area */
export function windowSize(work: Area): Area & { minWidth: number; minHeight: number } {
  return {
    width: Math.min(DEFAULT.width, work.width),
    height: Math.min(DEFAULT.height, work.height),
    minWidth: Math.min(MIN.width, work.width),
    minHeight: Math.min(MIN.height, work.height),
  };
}

/** `bounds` moved and shrunk so that the whole window is inside the work area */
export function fitBounds(bounds: Bounds, work: Bounds): Bounds {
  const width = Math.min(bounds.width, work.width), height = Math.min(bounds.height, work.height);
  return {
    x: Math.max(work.x, Math.min(bounds.x, work.x + work.width - width)),
    y: Math.max(work.y, Math.min(bounds.y, work.y + work.height - height)),
    width, height,
  };
}
