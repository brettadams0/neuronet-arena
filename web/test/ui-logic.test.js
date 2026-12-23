// The page's pure helpers: hit targets, undo, radio-group keys, tooltip placement,
// split divider mapping, aspect-fit transform, label separation and evolve pacing.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { makeConfig } from "../src/config.js";
import { Simulation } from "../src/simulation.js";
import { fromSnapshot } from "../src/snapshot.js";
import {
  MIN_PICK_CSS_PX,
  MIN_PICK_WORLD_PX,
  applyReducedMotion,
  clampSplit,
  createComputeGuard,
  evaluateParity,
  evolveTargetStep,
  fitWorld,
  formatAxisValue,
  nearestAgent,
  nextPrimaryState,
  niceStep,
  pickRadius,
  primaryButtonProps,
  resolveSeedInput,
  rovingIndex,
  separateLabels,
  splitPixel,
  tipPlacement,
  undoTarget,
} from "../ui/logic.js";
import { SplitView } from "../ui/split-view.js";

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

test("evaluateParity reports identical on real trained snapshot and mismatch when expect is altered", () => {
  const fields = /** @type {const} */ (["best", "mean", "survivors", "hazard_steps", "champion"]);
  const snap = JSON.parse(readFileSync(new URL("../data/trained.json", import.meta.url), "utf8"));
  const sim = fromSnapshot(snap);
  const got = sim.runGeneration();

  const okCheck = evaluateParity(snap.expect, got, fields, snap.generation, "check");
  assert.equal(okCheck.allMatch, true);
  assert.equal(okCheck.badge, "identical");
  assert.match(okCheck.status, /matches Python identically/i);

  const okReplay = evaluateParity(snap.expect, got, fields, snap.generation, "replay");
  assert.equal(okReplay.allMatch, true);
  assert.equal(okReplay.badge, "identical");
  assert.match(okReplay.status, /matched Python bit for bit/i);

  // Injected mismatch: raise expect.best by 1. Neither check nor replay may report success.
  const tampered = { ...snap.expect, best: snap.expect.best + 1 };
  for (const mode of /** @type {const} */ (["check", "replay"])) {
    const bad = evaluateParity(tampered, got, fields, snap.generation, mode);
    assert.equal(bad.allMatch, false);
    assert.equal(bad.badge, "mismatch");
    assert.deepEqual(bad.mismatches, ["best"]);
    assert.doesNotMatch(bad.status, /verified|identical|matched/i);
    assert.match(bad.status, /mismatch/i);
    assert.match(bad.status, /\bbest\b/);
    assert.match(bad.summary, /\bbest\b/);
  }
});

test("nextPrimaryState preserves evolving across pause and resumes evolving on Play", () => {
  // Initial load -> Evolve starts evolving burst.
  const start = nextPrimaryState({ paused: true, evolving: false, generation: 0, stepIndex: 0, historyLength: 0 }, 24);
  assert.deepEqual(start, { paused: false, evolving: true, action: "evolve" });

  // Pause at generation 6 mid-burst -> evolving stays true.
  const paused = nextPrimaryState({ paused: false, evolving: true, generation: 6, stepIndex: 396, historyLength: 6 }, 24);
  assert.deepEqual(paused, { paused: true, evolving: true, action: "pause" });

  // Play from paused gen 6 -> resumes evolving burst, not 1x play.
  const resumed = nextPrimaryState({ paused: true, evolving: true, generation: 6, stepIndex: 396, historyLength: 6 }, 24);
  assert.deepEqual(resumed, { paused: false, evolving: true, action: "evolve" });

  // Once targetGen is reached -> Pause/Play stays regular play.
  const pausedAfter = nextPrimaryState({ paused: false, evolving: false, generation: 24, stepIndex: 120, historyLength: 24 }, 24);
  assert.deepEqual(pausedAfter, { paused: true, evolving: false, action: "pause" });
  const resumedAfter = nextPrimaryState({ paused: true, evolving: false, generation: 24, stepIndex: 120, historyLength: 24 }, 24);
  assert.deepEqual(resumedAfter, { paused: false, evolving: false, action: "play" });
});

test("reduced-motion compute guard cancels stale slices, keeps button focusable, and stops loops on toggle", () => {
  assert.equal(resolveSeedInput("7"), 7);
  assert.equal(resolveSeedInput("-5"), 0);
  assert.equal(resolveSeedInput("99999999999"), 0xffffffff);
  assert.equal(resolveSeedInput("abc"), 0);

  // Computing under reduced motion must keep the button enabled (aria-busy only) so focus never drops.
  const computingBtn = primaryButtonProps({
    reducedComputing: true,
    paused: true,
    generation: 3,
    stepIndex: 100,
    historyLength: 3,
  });
  assert.equal(computingBtn.text, "Computing…");
  assert.equal(computingBtn.ariaBusy, "true");
  assert.equal(computingBtn.disabled, false);

  // Typing a new seed mid-compute cancels the active token so stale slices are ignored.
  const guard = createComputeGuard();
  const t1 = guard.begin();
  assert.equal(guard.isActive(), true);
  assert.equal(guard.isCurrent(t1), true);
  assert.equal(guard.cancel(), true);
  assert.equal(guard.isActive(), false);
  assert.equal(guard.isCurrent(t1), false);
  assert.equal(guard.finish(t1), false);

  const t2 = guard.begin();
  assert.equal(guard.isCurrent(t2), true);
  assert.equal(guard.finish(t2), true);
  assert.equal(guard.isActive(), false);

  // Turning reduced motion on mid-run stops playback and flips button from Pause to Play.
  const running = { paused: false, evolving: true };
  assert.equal(
    primaryButtonProps({ reducedComputing: false, ...running, generation: 5, stepIndex: 120, historyLength: 5 }).text,
    "Pause",
  );
  const rm = applyReducedMotion(running, true);
  assert.deepEqual(rm, { shouldStop: true, paused: true, evolving: true });
  assert.equal(
    primaryButtonProps({ reducedComputing: false, ...rm, generation: 5, stepIndex: 120, historyLength: 5 }).text,
    "Play",
  );
});

test("undo preserves evolving state so Play resumes Evolve after Restart + Undo", () => {
  const beforeRestart = { generation: 6, stepIndex: 120, historyLength: 6, evolving: true };
  const kept = undoTarget(null, beforeRestart, beforeRestart.historyLength);
  assert.ok(kept);
  assert.equal(kept.evolving, true);
  const afterUndo = { paused: true, ...kept };
  const resumed = nextPrimaryState(afterUndo, 24);
  assert.deepEqual(resumed, { paused: false, evolving: true, action: "evolve" });
});

test("SplitView records both trails even when one side is clipped at divider 0 or 100", () => {
  const noop = () => {};
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    globalAlpha: 1,
    setTransform: noop,
    fillRect: noop,
    strokeRect: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    closePath: noop,
    fill: noop,
    stroke: noop,
    save: noop,
    restore: noop,
    rect: noop,
    clip: noop,
  };
  const canvas = /** @type {unknown} */ ({
    width: 960,
    height: 600,
    clientWidth: 960,
    clientHeight: 600,
    dataset: {},
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 600 }),
  });

  const simOn = new Simulation(makeConfig({ selection: "tournament" }), 1);
  const simOff = new Simulation(makeConfig({ selection: "random" }), 1);
  simOn.beginGeneration();
  simOff.beginGeneration();

  const view = new SplitView(/** @type {HTMLCanvasElement} */ (canvas), 960, 600);
  // Play 10 steps with divider at 100 (selection-off side clipped out).
  for (let s = 0; s <= 10; s++) {
    view.draw(simOn, simOff, 100, { leaderOn: 0, leaderOff: 0, focusOn: 0, focusOff: 0 });
    if (s < 10) {
      simOn.step();
      simOff.step();
    }
  }
  assert.ok(view.trailOn.points.length >= 2, "selection-on trail recorded");
  assert.deepEqual(view.trailOff.points, view.trailOn.points, "selection-off trail matches while clipped at 100");

  // Move divider to 0 and step 5 more times: selection-on trail must stay in sync too.
  for (let s = 0; s < 5; s++) {
    simOn.step();
    simOff.step();
    view.draw(simOn, simOff, 0, { leaderOn: 0, leaderOff: 0, focusOn: 0, focusOff: 0 });
  }
  assert.deepEqual(view.trailOn.points, view.trailOff.points, "selection-on trail stays in sync while clipped at 0");
});

test("growth metadata, JSON-LD WebApplication, telemetry adapter, hidden buttons and no-JS attribution match contract", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  const telemetrySrc = readFileSync(new URL("../telemetry.js", import.meta.url), "utf8");

  assert.match(telemetrySrc, /^\/\* ba-telemetry v2 \*\//);
  assert.match(telemetrySrc, /No analytics are running on this page\./);
  assert.match(html, /<script src="\.\/telemetry\.js" defer><\/script>/);
  assert.match(html, /data-ba-page="demo-neuronet-arena"/);
  assert.match(html, /data-ba-telemetry="none"/);
  assert.match(html, /data-privacy-choices/);
  assert.match(html, /No analytics are running on this page\./);
  assert.match(html, /Allow analytics/);
  assert.match(html, /Decline analytics/);
  assert.doesNotMatch(html, /override this setting/i);
  assert.match(html, /Read the experiment/);
  assert.match(html, /controlled experiment results from the Python engine/);
  assert.doesNotMatch(html, /from the Python and JS engines/);
  assert.match(css, /\.btn\[hidden\][\s\S]*?display:\s*none/);

  const ldMatch = /<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/.exec(html);
  assert.ok(ldMatch, "JSON-LD script missing");
  const ld = JSON.parse(ldMatch[1]);
  assert.equal(ld["@context"], "https://schema.org");
  assert.equal(ld["@type"], "WebApplication");
  assert.equal(ld["@id"], "https://brettadams.ca/neuronet-arena/#app");
  assert.equal(ld.url, "https://brettadams.ca/neuronet-arena/");
  assert.equal(ld.name, "neuronet-arena");
  assert.equal(ld.image, "https://brettadams.ca/neuronet-arena/og.png");
  assert.equal(ld.isAccessibleForFree, true);
  assert.deepEqual(ld.author, { "@id": "https://brettadams.ca/#person" });
  for (const forbidden of ["aggregateRating", "review", "offers", "Product", "FAQPage"]) {
    assert.equal(Object.hasOwn(ld, forbidden), false, `unexpected JSON-LD key ${forbidden}`);
  }
});

test("niceStep and formatAxisValue produce evenly spaced, unrounded chart axis ticks", () => {
  assert.equal(niceStep(4), 2);
  assert.equal(niceStep(6), 2);
  assert.equal(niceStep(6.8), 5);
  assert.equal(niceStep(7.5), 5);
  assert.equal(niceStep(13.5), 5);
  assert.equal(niceStep(24), 10);

  // Every tick label for any realistic peak (>= 4) matches its exact gridline value.
  for (const peak of [4, 5.5, 6.2, 6.8, 7.5, 10.1, 13.5, 21.4, 34]) {
    const step = niceStep(peak);
    const yMax = Math.ceil(peak / step) * step;
    const count = Math.round(yMax / step);
    const labels = [];
    for (let i = 0; i <= count; i++) labels.push(formatAxisValue(i * step));
    assert.deepEqual(
      labels.map(Number),
      Array.from({ length: count + 1 }, (_, i) => i * step),
      `peak=${peak}`,
    );
  }

  // Fractional values are formatted cleanly instead of rounded to integers.
  assert.equal(formatAxisValue(0), "0");
  assert.equal(formatAxisValue(2.5), "2.5");
  assert.equal(formatAxisValue(0.1 + 0.2), "0.3");
});


