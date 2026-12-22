// The page's pure helpers: hit targets, undo, radio-group keys, tooltip placement,
// split divider mapping, aspect-fit transform, label separation and evolve pacing.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MIN_PICK_CSS_PX,
  MIN_PICK_WORLD_PX,
  clampSplit,
  evolveTargetStep,
  fitWorld,
  nearestAgent,
  pickRadius,
  rovingIndex,
  separateLabels,
  splitPixel,
  tipPlacement,
  undoTarget,
} from "../ui/logic.js";

test("the pick radius is never under 22 CSS px, nor under 24 world px", () => {
  for (const css of [320, 358, 640, 900, 960, 1400, 1920]) {
    const r = pickRadius(css, 960);
    assert.ok((r * css) / 960 >= MIN_PICK_CSS_PX - 1e-9, `${css}px canvas`);
    assert.ok(r >= MIN_PICK_WORLD_PX);
  }
  assert.equal(pickRadius(1920, 960), MIN_PICK_WORLD_PX);
  assert.equal(pickRadius(0, 960), MIN_PICK_WORLD_PX);
});

test("nearestAgent picks the closest agent inside the radius, or none", () => {
  const agents = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 100, y: 100 }];
  assert.equal(nearestAgent(agents, 7, 0, 24), 1);
  assert.equal(nearestAgent(agents, 2, 1, 24), 0);
  assert.equal(nearestAgent(agents, 50, 50, 24), null);
  assert.equal(nearestAgent([], 0, 0, 24), null);
});

test("undo keeps a run worth keeping, and survives a burst of short restarts", () => {
  const long = { id: "long" };
  assert.equal(undoTarget(null, { id: "a" }, 2), null);
  assert.equal(undoTarget(null, long, 3), long);
  // Two spinner clicks after the long run: the long run stays on offer.
  assert.equal(undoTarget(long, { id: "short" }, 0), long);
  const longer = { id: "longer" };
  assert.equal(undoTarget(long, longer, 5), longer);
});

test("radio-group keys wrap, skip disabled items and support Home/End", () => {
  const none = [false, false, false, false];
  assert.equal(rovingIndex("ArrowRight", 0, none), 1);
  assert.equal(rovingIndex("ArrowRight", 3, none), 0);
  assert.equal(rovingIndex("ArrowLeft", 0, none), 3);
  assert.equal(rovingIndex("ArrowDown", 1, none), 2);
  assert.equal(rovingIndex("ArrowUp", 1, none), 0);
  assert.equal(rovingIndex("Home", 2, none), 0);
  assert.equal(rovingIndex("End", 0, none), 3);
  assert.equal(rovingIndex("Enter", 0, none), null);
  assert.equal(rovingIndex("ArrowRight", 1, [true, false]), 1);
  assert.equal(rovingIndex("Home", 1, [true, false]), 1);
});

test("the tooltip sits above the points, else below, else beside them", () => {
  assert.deepEqual(tipPlacement(100, 120, 50, 170), { y: 42, side: false });
  assert.deepEqual(tipPlacement(30, 60, 50, 170), { y: 68, side: false });
  assert.deepEqual(tipPlacement(30, 150, 50, 170), { y: 65, side: true });
  assert.deepEqual(tipPlacement(10, 165, 60, 170), { y: 57.5, side: true });
});

test("split divider clamps to [0, 100] and maps 0/100 to exact canvas edges", () => {
  assert.equal(clampSplit(-10), 0);
  assert.equal(clampSplit(150), 100);
  assert.equal(clampSplit(49.6), 50);
  assert.equal(clampSplit(Number.NaN), 50);
  assert.equal(splitPixel(1140, 0), 0);
  assert.equal(splitPixel(1140, 100), 1140);
  assert.equal(splitPixel(1140, 50), 570);
});

test("fitWorld preserves aspect ratio and centers the world inside the canvas", () => {
  const exact = fitWorld(960, 600, 960, 600);
  assert.deepEqual(exact, { scale: 1, offsetX: 0, offsetY: 0 });
  const wide = fitWorld(1200, 600, 960, 600);
  assert.deepEqual(wide, { scale: 1, offsetX: 120, offsetY: 0 });
  const tall = fitWorld(960, 800, 960, 600);
  assert.deepEqual(tall, { scale: 1, offsetX: 0, offsetY: 100 });
});

test("separateLabels keeps overlapping end labels apart inside bounds", () => {
  assert.deepEqual(separateLabels(20, 90, 18, 10, 150), [20, 90]);
  const [a, b] = separateLabels(50, 50, 18, 10, 150);
  assert.ok(b - a >= 18);
  const [topA, topB] = separateLabels(10, 12, 18, 10, 150);
  assert.equal(topA, 10);
  assert.equal(topB, 28);
  const [botA, botB] = separateLabels(148, 150, 18, 10, 150);
  assert.equal(botB, 150);
  assert.equal(botA, 132);
});

test("evolveTargetStep paces generation steps across minGenMs", () => {
  assert.equal(evolveTargetStep(0, 600, 90), 0);
  assert.equal(evolveTargetStep(45, 600, 90), 300);
  assert.equal(evolveTargetStep(90, 600, 90), 600);
  assert.equal(evolveTargetStep(120, 600, 90), 600);
});
