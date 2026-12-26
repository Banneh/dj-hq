// The main window's size per display (src/winsize.ts). Run: npm run test:winsize
const assert = require("assert");
const { windowSize, fitBounds } = require("../dist/winsize");

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log("ok   " + name); }
  catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
}
const inside = (b, w) => b.x >= w.x && b.y >= w.y && b.x + b.width <= w.x + w.width && b.y + b.height <= w.y + w.height;

test("a large display: the default size and the minimum", () => {
  assert.deepStrictEqual(windowSize({ width: 1920, height: 1040 }), { width: 1680, height: 1000, minWidth: 1440, minHeight: 800 });
});
test("a display lower and narrower than the default: the window takes the work area", () => {
  assert.deepStrictEqual(windowSize({ width: 1536, height: 824 }), { width: 1536, height: 824, minWidth: 1440, minHeight: 800 });
});
test("a display smaller than the minimum: size and minimum are the work area", () => {
  assert.deepStrictEqual(windowSize({ width: 1280, height: 680 }), { width: 1280, height: 680, minWidth: 1280, minHeight: 680 });
});
test("from a large display to a small one: the whole window stays visible", () => {
  const small = { x: 1920, y: 40, width: 1280, height: 680 };
  for (const at of [{ x: 2000, y: 100 }, { x: 1500, y: -200 }, { x: 3100, y: 600 }]) {
    const b = fitBounds({ ...at, width: 1680, height: 1000 }, small);
    assert.ok(inside(b, small), JSON.stringify(b));
    assert.deepStrictEqual([b.width, b.height], [1280, 680]);
  }
});
test("a window that fits keeps its size, and its place when it is inside", () => {
  const work = { x: 0, y: 25, width: 1920, height: 1040 };
  assert.deepStrictEqual(fitBounds({ x: 100, y: 50, width: 1500, height: 900 }, work), { x: 100, y: 50, width: 1500, height: 900 });
  assert.deepStrictEqual(fitBounds({ x: -300, y: 900, width: 1500, height: 900 }, work), { x: 0, y: 165, width: 1500, height: 900 });
});
test("a display left of the main one (negative coordinates)", () => {
  const work = { x: -1280, y: 0, width: 1280, height: 680 };
  const b = fitBounds({ x: -900, y: 100, width: 1680, height: 1000 }, work);
  assert.deepStrictEqual(b, { x: -1280, y: 0, width: 1280, height: 680 });
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
