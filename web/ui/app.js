// Split Pond demo controller: drives two paired Simulations from the same seed
// (selection "tournament" on the left, "random" on the right), renders them
// onto one canvas via SplitView, updates the live two-line chart and single-agent
// inspector, and runs the Python-vs-browser parity replay in Section 3.

import { INPUT_LABELS } from "../src/brain.js";
import { makeConfig } from "../src/config.js";
import { rank } from "../src/evolution.js";
import { Simulation } from "../src/simulation.js";
import { fromSnapshot } from "../src/snapshot.js";
import { ArenaView, POND_PALETTE } from "./arena-view.js";
import { BrainView } from "./brain-view.js";
import { SplitChart } from "./chart.js";
import {
  applyReducedMotion,
  clampSplit,
  createComputeGuard,
  evaluateParity,
  evolveTargetStep,
  nearestAgent,
  nextPrimaryState,
  pickRadius,
  primaryButtonProps,
  resolveSeedInput,
  rovingIndex,
  undoTarget,
} from "./logic.js";
import { SplitView } from "./split-view.js";

document.documentElement.classList.remove("no-js");

/** @typedef {import("../src/simulation.js").GenerationStats} GenerationStats */
/** @typedef {import("../src/snapshot.js").Snapshot} Snapshot */
/** @typedef {import("./chart.js").SplitPoint} SplitPoint */

/**
 * @typedef {object} BATelemetry
 * @property {(options: { provider: "none" | "ga4" | "posthog" | "clarity", key?: string, host?: string, page: string }) => void} init
 * @property {(choice: "granted" | "denied") => void} setConsent
 * @property {(event: string, properties?: Record<string, string | number>) => void} track
 * @property {() => boolean} enabled
 */

/** @returns {BATelemetry | null} */
function telemetry() {
  const w = /** @type {{ baTelemetry?: BATelemetry }} */ (/** @type {unknown} */ (window));
  return w.baTelemetry ?? null;
}

const telemetryState = {
  started: false,
  aha: false,
  pendingAha: false,
};

function trackDemoStart() {
  if (telemetryState.started) return;
  telemetryState.started = true;
  telemetry()?.track("demo_start", { project_id: "neuronet-arena" });
}

function flushDemoAha() {
  if (!telemetryState.pendingAha || telemetryState.aha) return;
  telemetryState.pendingAha = false;
  telemetryState.aha = true;
  if (!telemetryState.started) trackDemoStart();
  telemetry()?.track("demo_aha", { project_id: "neuronet-arena", result: "comparison" });
}

/**
 * @template {Element} T
 * @param {string} id
 * @returns {T}
 */
function $(id) {
  const node = document.getElementById(id);
  if (!node) throw new Error(`#${id} missing`);
  return /** @type {T} */ (/** @type {unknown} */ (node));
}

const EVOLVE_TARGET_GEN = 24; // finishes generations 0..23, then plays gen 24 at 1x
const REDUCED_MOTION_STEP = 300;
const SIM_BUDGET_MS = 8; // within spec's 10 ms simulation cap per frame
const MIN_GEN_MS = 90;
const UNDO_MS = 6000;
const NOTICE_MS = 2000;
const PARITY_FIELDS = /** @type {const} */ (["best", "mean", "survivors", "hazard_steps", "champion"]);
const REDUCED_QUERY = matchMedia("(prefers-reduced-motion: reduce)");

const ui = {
  pondStage: /** @type {HTMLElement} */ ($("pond-stage")),
  pondWrap: /** @type {HTMLElement} */ ($("pond-wrap")),
  pond: /** @type {HTMLCanvasElement} */ ($("pond")),
  tagOn: $("tag-on"),
  tagOff: $("tag-off"),
  seamHit: /** @type {HTMLElement} */ ($("pond-seam-hit")),
  divider: /** @type {HTMLInputElement} */ ($("divider")),
  pondGen: $("pond-gen"),
  pondStep: $("pond-step"),
  statOnMean: $("stat-on-mean"),
  statOnAlive: $("stat-on-alive"),
  statOffMean: $("stat-off-mean"),
  statOffAlive: $("stat-off-alive"),
  chartTakeaway: $("chart-takeaway"),
  chartBox: /** @type {HTMLElement} */ ($("chart")),
  historyBody: /** @type {HTMLTableSectionElement} */ ($("history-table").querySelector("tbody")),
  evolve: /** @type {HTMLButtonElement} */ ($("evolve")),
  skip: /** @type {HTMLButtonElement} */ ($("skip")),
  seed: /** @type {HTMLInputElement} */ ($("seed")),
  restart: /** @type {HTMLButtonElement} */ ($("restart")),
  undo: /** @type {HTMLElement} */ ($("undo")),
  undoText: $("undo-text"),
  undoButton: /** @type {HTMLButtonElement} */ ($("undo-button")),
  inspector: /** @type {HTMLElement} */ ($("inspector")),
  inspectWho: $("inspect-who"),
  followLeader: /** @type {HTMLButtonElement} */ ($("follow-leader")),
  brain: /** @type {HTMLCanvasElement} */ ($("brain")),
  brainTitle: $("brain-title"),
  brainMeta: $("brain-meta"),
  senseStatus: $("sense-status"),
  pairOnVal: $("pair-on-val"),
  pairOffVal: $("pair-off-val"),
  senseList: $("sense-list"),
  energyBar: /** @type {HTMLElement} */ ($("energy-bar")),
  energyVal: $("energy-val"),
  readout: $("readout"),
  parityBadge: $("parity-badge"),
  parityText: $("parity-text"),
  parityRows: $("parity-rows"),
  parityRun: /** @type {HTMLButtonElement} */ ($("parity-run")),
  trainedPlay: /** @type {HTMLButtonElement} */ ($("trained-play")),
  trainedStatus: $("trained-status"),
  trainedHud: $("trained-hud"),
  trainedArena: /** @type {HTMLCanvasElement} */ ($("trained-arena")),
};

/**
 * @param {number} seed
 * @returns {{ simOn: Simulation, simOff: Simulation }}
 */
function makePair(seed) {
  const simOn = new Simulation(makeConfig({ selection: "tournament" }), seed);
  const simOff = new Simulation(makeConfig({ selection: "random" }), seed);
  simOn.beginGeneration();
  simOff.beginGeneration();
  return { simOn, simOff };
}

const initialPair = makePair(1);

const state = {
  simOn: initialPair.simOn,
  simOff: initialPair.simOff,
  /** @type {SplitPoint[]} */
  history: [],
  seed: 1,
  seedText: "1",
  split: 50,
  speed: 1,
  paused: true,
  evolving: false,
  evolveGenStart: 0,
  reducedComputing: false,
  reducedTimer: 0,
  /** @type {number | null} locked agent index in both worlds, or null for leader */
  focus: null,
  /** @type {"on" | "off"} which world's brain and senses are shown in Section 2 */
  inspectSide: "on",
  /** @type {{ x: number, y: number, side: "on" | "off" } | null} */
  pointer: null,
  pondVisible: true,
  inspectorVisible: false,
  pondRaf: 0,
};

const splitView = new SplitView(ui.pond, state.simOn.cfg.width, state.simOn.cfg.height, POND_PALETTE);
const brainView = new BrainView(ui.brain);
const chart = new SplitChart(ui.chartBox);

splitView.onresize = () => drawPond();
brainView.onresize = () => drawInspector();

// -- sensory DOM skeleton (built once, updated in place) ----------------------

/** @type {{ bar: HTMLElement, val: HTMLElement }[]} */
const senseRows = INPUT_LABELS.map((label) => {
  const row = document.createElement("div");
  row.className = "sense-row";
  const dt = document.createElement("dt");
  dt.textContent = label;
  const meterCell = document.createElement("dd");
  const meter = document.createElement("div");
  meter.className = "sense-meter";
  const bar = document.createElement("span");
  bar.className = "sense-bar";
  meter.append(bar);
  meterCell.append(meter);
  const val = document.createElement("dd");
  val.className = "sense-val";
  val.textContent = "0.00";
  row.append(dt, meterCell, val);
  ui.senseList.append(row);
  return { bar, val };
});

// -- helpers ------------------------------------------------------------------

/** @param {Simulation} sim */
function leaderOf(sim) {
  const agents = sim.agents;
  return agents.length ? rank(agents.map((a) => [a.foodEaten, a.age]))[0] : -1;
}

/** @returns {boolean} */
function isReducedMotion() {
  return REDUCED_QUERY.matches;
}

const computeGuard = createComputeGuard();

function updatePrimaryButton() {
  const props = primaryButtonProps({
    reducedComputing: computeGuard.isActive(),
    paused: state.paused,
    generation: state.simOn.generation,
    stepIndex: Math.max(state.simOn.stepIndex, state.simOff.stepIndex),
    historyLength: state.history.length,
  });
  ui.evolve.textContent = props.text;
  ui.evolve.disabled = props.disabled;
  ui.evolve.setAttribute("aria-pressed", props.ariaPressed);
  if (props.ariaBusy) ui.evolve.setAttribute("aria-busy", props.ariaBusy);
  else ui.evolve.removeAttribute("aria-busy");
}

function updateTakeaway() {
  const last = state.history.at(-1);
  if (!last) {
    ui.chartTakeaway.textContent =
      `Press Evolve to run both ponds through generation 23 from seed ${state.seed}.`;
    return;
  }
  ui.chartTakeaway.textContent =
    `Generation ${last.generation} mean: ${last.on.toFixed(2)} food per agent with selection on, ${last.off.toFixed(2)} with it off.`;
}

/** @param {SplitPoint} pt */
function prependHistoryRow(pt) {
  const tr = document.createElement("tr");
  for (const text of [String(pt.generation), pt.on.toFixed(2), pt.off.toFixed(2)]) {
    const td = document.createElement("td");
    td.textContent = text;
    tr.append(td);
  }
  ui.historyBody.prepend(tr);
}

function syncHistoryUI() {
  chart.reset(state.history);
  ui.historyBody.replaceChildren();
  for (const pt of state.history) prependHistoryRow(pt);
  updateTakeaway();
  const last = state.history.at(-1);
  ui.statOnMean.textContent = last ? last.on.toFixed(2) : "–";
  ui.statOffMean.textContent = last ? last.off.toFixed(2) : "–";
}

// -- paired simulation stepping -----------------------------------------------

/** Advance one synchronized step across both ponds. */
function stepPair() {
  if (!state.simOn.done) state.simOn.step();
  if (!state.simOff.done) state.simOff.step();
}

/** Complete the current generation in both ponds and begin the next. */
function completeGeneration() {
  const sOn = state.simOn.endGeneration();
  const sOff = state.simOff.endGeneration();
  /** @type {SplitPoint} */
  const pt = { generation: sOn.generation, on: sOn.mean, off: sOff.mean };
  state.history.push(pt);
  state.simOn.beginGeneration();
  state.simOff.beginGeneration();
  chart.push(pt);
  prependHistoryRow(pt);
  ui.statOnMean.textContent = pt.on.toFixed(2);
  ui.statOffMean.textContent = pt.off.toFixed(2);
  updateTakeaway();
  if (!telemetryState.aha) telemetryState.pendingAha = true;
}

/** Finish the current generation immediately (N key / Next gen button). */
function finishGeneration() {
  if (state.reducedComputing) return;
  trackDemoStart();
  while (!state.simOn.done || !state.simOff.done) stepPair();
  completeGeneration();
  if (state.evolving && state.simOn.generation >= EVOLVE_TARGET_GEN) {
    state.evolving = false;
    setSpeed(1);
  }
  drawPond();
  drawInspector();
  updatePrimaryButton();
}

// -- drawing ------------------------------------------------------------------

function drawPond() {
  const simOn = state.simOn;
  const simOff = state.simOff;
  const leaderOn = leaderOf(simOn);
  const leaderOff = leaderOf(simOff);
  const focusOn = state.focus ?? leaderOn;
  const focusOff = state.focus ?? leaderOff;

  let hoverOn = null;
  let hoverOff = null;
  if (state.pointer) {
    const r = pickRadius(splitView.worldCssWidth(), simOn.cfg.width);
    if (state.pointer.side === "on") {
      hoverOn = nearestAgent(simOn.agents, state.pointer.x, state.pointer.y, r);
    } else {
      hoverOff = nearestAgent(simOff.agents, state.pointer.x, state.pointer.y, r);
    }
  }
  ui.pond.classList.toggle("over-agent", hoverOn !== null || hoverOff !== null);

  splitView.draw(simOn, simOff, state.split, {
    leaderOn,
    leaderOff,
    focusOn,
    focusOff,
    hoverOn,
    hoverOff,
  });

  ui.pondGen.textContent = String(simOn.generation);
  const step = Math.max(simOn.stepIndex, simOff.stepIndex);
  ui.pondStep.textContent = `step ${step} / ${simOn.cfg.steps}`;
  const aliveOn = simOn.agents.filter((a) => a.alive).length;
  const aliveOff = simOff.agents.filter((a) => a.alive).length;
  ui.statOnAlive.textContent = `${aliveOn} alive`;
  ui.statOffAlive.textContent = `${aliveOff} alive`;
  flushDemoAha();
}

function drawInspector() {
  const simOn = state.simOn;
  const simOff = state.simOff;
  const leaderOn = leaderOf(simOn);
  const leaderOff = leaderOf(simOff);
  const idx = state.focus ?? (state.inspectSide === "on" ? leaderOn : leaderOff);
  const aOn = simOn.agents[idx];
  const aOff = simOff.agents[idx];
  const active = state.inspectSide === "on" ? aOn : aOff;
  if (!active) return;

  brainView.draw(active.brain, active.inputs);

  const label = state.focus === null ? `Leader (#${idx})` : `Agent #${idx}`;
  const sideLabel = state.inspectSide === "on" ? "selection on" : "selection off";
  ui.inspectWho.textContent =
    state.focus === null
      ? `Following ${label} (${sideLabel}). Click any agent in the pond to lock onto its index in both worlds.`
      : `Locked onto ${label} in both worlds — showing ${sideLabel} below.`;
  ui.followLeader.hidden = state.focus === null;
  ui.brainTitle.textContent = `${label} · ${sideLabel}`;
  ui.brainMeta.textContent = `${active.foodEaten} food · 112 weights`;
  ui.senseStatus.textContent = active.alive ? `age ${active.age}` : "out of energy";

  if (aOn) {
    ui.pairOnVal.textContent =
      `${aOn.foodEaten} food · ${aOn.alive ? `${aOn.energy.toFixed(0)} energy` : "out of energy"}`;
  }
  if (aOff) {
    ui.pairOffVal.textContent =
      `${aOff.foodEaten} food · ${aOff.alive ? `${aOff.energy.toFixed(0)} energy` : "out of energy"}`;
  }

  for (let i = 0; i < senseRows.length; i++) {
    const v = active.inputs[i] ?? 0;
    const clamped = Math.max(-1, Math.min(1, v));
    const { bar, val } = senseRows[i];
    const signed = i === 1 || i === 2 || i === 4 || i === 5;
    bar.classList.toggle("is-neg", clamped < 0);
    if (signed) {
      const mag = Math.abs(clamped) * 50;
      bar.style.left = clamped >= 0 ? "50%" : `${(50 - mag).toFixed(1)}%`;
      bar.style.width = `${mag.toFixed(1)}%`;
    } else {
      bar.style.left = "0%";
      bar.style.width = `${(Math.max(0, clamped) * 100).toFixed(1)}%`;
    }
    val.textContent = (signed && clamped > 0 ? "+" : "") + clamped.toFixed(2);
  }

  const ePct = Math.max(0, Math.min(1, active.energy / simOn.cfg.max_energy)) * 100;
  ui.energyBar.style.width = `${ePct.toFixed(1)}%`;
  ui.energyVal.textContent = active.energy.toFixed(0);

  const turn = active.steer > 0.05 ? "right" : active.steer < -0.05 ? "left" : "straight";
  ui.readout.replaceChildren();
  const parts = [
    ["Steering ", `${turn} ${Math.abs(active.steer).toFixed(2)}`],
    [" · speed ", `${active.speed.toFixed(2)} px/step`],
    [" · hazard steps ", String(active.hazardSteps)],
  ];
  for (const [k, v] of parts) {
    ui.readout.append(k);
    const b = document.createElement("b");
    b.textContent = v;
    ui.readout.append(b);
  }
}

// -- main animation loop (strictly gated on playing + visible + tab active) ---

function stopPondLoop() {
  if (state.pondRaf) {
    cancelAnimationFrame(state.pondRaf);
    state.pondRaf = 0;
  }
}

function cancelReducedCompute() {
  if (state.reducedTimer) {
    clearTimeout(state.reducedTimer);
    state.reducedTimer = 0;
  }
  computeGuard.cancel();
  state.reducedComputing = false;
}

function schedulePondLoop() {
  const rm = applyReducedMotion(state, isReducedMotion());
  if (rm.shouldStop) {
    state.paused = rm.paused;
    state.evolving = rm.evolving;
    stopPondLoop();
    updatePrimaryButton();
    return;
  }
  if (isReducedMotion() || state.pondRaf || state.paused || !state.pondVisible || document.hidden) return;
  state.pondRaf = requestAnimationFrame(pondFrame);
}

/** @param {number} now */
function pondFrame(now) {
  state.pondRaf = 0;
  if (state.paused || !state.pondVisible || document.hidden) return;

  const t0 = performance.now();

  if (state.evolving) {
    const elapsed = now - state.evolveGenStart;
    const targetStep = evolveTargetStep(elapsed, state.simOn.cfg.steps, MIN_GEN_MS);
    while (performance.now() - t0 < SIM_BUDGET_MS) {
      if (state.simOn.done && state.simOff.done) {
        if (elapsed < MIN_GEN_MS) break;
        completeGeneration();
        state.evolveGenStart = performance.now();
        if (state.simOn.generation >= EVOLVE_TARGET_GEN) {
          state.evolving = false;
          setSpeed(1);
        }
        break;
      }
      const cur = Math.max(state.simOn.stepIndex, state.simOff.stepIndex);
      if (elapsed < MIN_GEN_MS && cur >= targetStep) break;
      stepPair();
    }
  } else if (Number.isFinite(state.speed)) {
    for (let i = 0; i < state.speed; i++) {
      if (state.simOn.done && state.simOff.done) {
        completeGeneration();
        break;
      }
      stepPair();
      if (performance.now() - t0 >= SIM_BUDGET_MS) break;
    }
  } else {
    do {
      if (state.simOn.done && state.simOff.done) {
        completeGeneration();
      } else {
        stepPair();
      }
    } while (performance.now() - t0 < SIM_BUDGET_MS);
  }

  drawPond();
  if (state.inspectorVisible) drawInspector();
  updatePrimaryButton();
  schedulePondLoop();
}

/**
 * Under prefers-reduced-motion: compute generations 0..23 and step 300 of
 * generation 24 in short non-blocking slices, then render one still frame
 * and the finished chart without running any animation loop.
 */
function runReducedEvolve() {
  if (computeGuard.isActive()) return;
  const token = computeGuard.begin();
  state.reducedComputing = true;
  state.paused = true;
  state.evolving = false;
  stopPondLoop();
  updatePrimaryButton();

  const slice = () => {
    state.reducedTimer = 0;
    if (!computeGuard.isCurrent(token)) return;
    const t0 = performance.now();
    while (performance.now() - t0 < SIM_BUDGET_MS) {
      if (state.simOn.generation < EVOLVE_TARGET_GEN) {
        if (state.simOn.done && state.simOff.done) {
          completeGeneration();
        } else {
          stepPair();
        }
      } else if (Math.max(state.simOn.stepIndex, state.simOff.stepIndex) < REDUCED_MOTION_STEP) {
        if (state.simOn.done && state.simOff.done) break;
        stepPair();
      } else {
        if (!computeGuard.finish(token)) return;
        state.reducedComputing = false;
        drawPond();
        drawInspector();
        updatePrimaryButton();
        return;
      }
    }
    state.reducedTimer = window.setTimeout(slice, 0);
  };
  state.reducedTimer = window.setTimeout(slice, 0);
}

/** Sync an uncommitted seed edit before starting a run from generation 0. */
function syncPendingSeed() {
  const raw = ui.seed.value.trim();
  if (!raw) return;
  const next = resolveSeedInput(raw);
  if (String(next) !== state.seedText) {
    restartRun(ui.seed, () => `Seed ${next}`);
  }
}

/** @param {boolean} paused */
function setPaused(paused) {
  if (state.reducedComputing) return;
  state.paused = paused;
  if (paused) {
    // Keep `state.evolving` intact so Play resumes an in-progress Evolve burst.
    stopPondLoop();
  } else if (isReducedMotion()) {
    state.paused = true;
    finishGeneration();
    return;
  } else {
    if (state.evolving && state.simOn.generation < EVOLVE_TARGET_GEN) {
      const doneFraction = Math.max(state.simOn.stepIndex, state.simOff.stepIndex) / state.simOn.cfg.steps;
      state.evolveGenStart = performance.now() - doneFraction * MIN_GEN_MS;
    }
    schedulePondLoop();
  }
  updatePrimaryButton();
}

function triggerPrimaryAction() {
  if (state.reducedComputing) return;
  if (state.paused) syncPendingSeed();
  const next = nextPrimaryState(
    {
      paused: state.paused,
      evolving: state.evolving,
      generation: state.simOn.generation,
      stepIndex: Math.max(state.simOn.stepIndex, state.simOff.stepIndex),
      historyLength: state.history.length,
    },
    EVOLVE_TARGET_GEN,
  );
  state.evolving = next.evolving;
  if (next.action === "pause") {
    setPaused(true);
    return;
  }
  if (next.action === "evolve") {
    trackDemoStart();
    if (isReducedMotion()) {
      runReducedEvolve();
      return;
    }
    setPaused(false);
    return;
  }
  trackDemoStart();
  if (isReducedMotion()) {
    finishGeneration();
    return;
  }
  setPaused(false);
}

// -- divider ------------------------------------------------------------------

/** @param {number} pct */
function setSplit(pct) {
  const next = clampSplit(pct);
  if (next === state.split && ui.divider.value === String(next)) return;
  trackDemoStart();
  state.split = next;
  ui.divider.value = String(next);
  ui.divider.setAttribute("aria-valuetext", `${next}% selection on, ${100 - next}% selection off`);
  ui.pondStage.style.setProperty("--split", String(next));
  ui.tagOn.classList.toggle("is-hidden", next <= 4);
  ui.tagOff.classList.toggle("is-hidden", next >= 96);
  drawPond();
}

ui.divider.addEventListener("input", () => setSplit(Number(ui.divider.value)));

/** Drag anywhere along the vertical 2px seam line on desktop. */
let seamDragging = false;
/** @param {PointerEvent} e */
function updateSplitFromPointer(e) {
  const rect = ui.pondWrap.getBoundingClientRect();
  if (!rect.width) return;
  const pct = ((e.clientX - rect.left) / rect.width) * 100;
  setSplit(pct);
}

ui.seamHit.addEventListener("pointerdown", (e) => {
  seamDragging = true;
  ui.seamHit.setPointerCapture(e.pointerId);
  ui.divider.focus();
  updateSplitFromPointer(e);
});
ui.seamHit.addEventListener("pointermove", (e) => {
  if (!seamDragging) return;
  updateSplitFromPointer(e);
});
ui.seamHit.addEventListener("pointerup", () => { seamDragging = false; });
ui.seamHit.addEventListener("pointercancel", () => { seamDragging = false; });

// -- radio groups & controls --------------------------------------------------

/**
 * @param {string} groupSelector
 * @param {HTMLElement} chosen
 */
function checkRadio(groupSelector, chosen) {
  for (const b of document.querySelectorAll(`${groupSelector} [role="radio"]`)) {
    b.setAttribute("aria-checked", String(b === chosen));
    b.setAttribute("tabindex", b === chosen ? "0" : "-1");
  }
}

for (const group of document.querySelectorAll('[role="radiogroup"]')) {
  const radios = /** @type {HTMLButtonElement[]} */ ([...group.querySelectorAll('[role="radio"]')]);
  const checked = radios.find((r) => r.getAttribute("aria-checked") === "true") ?? radios[0];
  for (const r of radios) r.setAttribute("tabindex", r === checked ? "0" : "-1");
  group.addEventListener("keydown", (event) => {
    const e = /** @type {KeyboardEvent} */ (event);
    const i = radios.indexOf(/** @type {HTMLButtonElement} */ (document.activeElement));
    if (i < 0 || e.ctrlKey || e.metaKey || e.altKey) return;
    const j = rovingIndex(e.key, i, radios.map((r) => r.disabled));
    if (j === null) return;
    e.preventDefault();
    radios[j].focus();
    if (j !== i) radios[j].click();
  });
}

/** @param {number} speed */
function setSpeed(speed) {
  state.speed = speed;
  const key = Number.isFinite(speed) ? String(speed) : "max";
  const btn = document.querySelector(`[data-speed="${key}"]`);
  if (btn instanceof HTMLElement) checkRadio('[aria-label="Speed"]', btn);
}

for (const b of document.querySelectorAll("[data-speed]")) {
  b.addEventListener("click", () => {
    const v = /** @type {HTMLElement} */ (b).dataset.speed;
    trackDemoStart();
    setSpeed(v === "max" ? Infinity : Number(v));
    state.evolving = false;
    if (state.paused && !isReducedMotion()) setPaused(false);
  });
}

for (const b of document.querySelectorAll("[data-side]")) {
  b.addEventListener("click", () => {
    const side = /** @type {HTMLElement} */ (b).dataset.side === "off" ? "off" : "on";
    state.inspectSide = side;
    checkRadio('[aria-label="Inspect world"]', /** @type {HTMLElement} */ (b));
    drawInspector();
  });
}

ui.evolve.addEventListener("click", triggerPrimaryAction);
ui.skip.addEventListener("click", finishGeneration);
ui.followLeader.addEventListener("click", () => {
  state.focus = null;
  drawPond();
  drawInspector();
});

// -- restart & undo -----------------------------------------------------------

/**
 * @typedef {object} RunSnapshot
 * @property {Simulation} simOn
 * @property {Simulation} simOff
 * @property {SplitPoint[]} history
 * @property {number} seed
 * @property {string} seedText
 * @property {number | null} focus
 * @property {boolean} evolving
 */

/** @returns {RunSnapshot} */
function captureRun() {
  return {
    simOn: state.simOn,
    simOff: state.simOff,
    history: state.history.slice(),
    seed: state.seed,
    seedText: state.seedText,
    focus: state.focus,
    evolving: state.evolving && state.simOn.generation < EVOLVE_TARGET_GEN,
  };
}

/** @param {RunSnapshot} snap */
function restoreRun(snap) {
  cancelReducedCompute();
  stopPondLoop();
  state.simOn = snap.simOn;
  state.simOff = snap.simOff;
  state.history = snap.history.slice();
  state.seed = snap.seed;
  state.seedText = snap.seedText;
  ui.seed.value = snap.seedText;
  state.focus = snap.focus;
  state.evolving = snap.evolving && snap.simOn.generation < EVOLVE_TARGET_GEN;
  state.paused = true;
  splitView.clearTrails();
  syncHistoryUI();
  drawPond();
  drawInspector();
  updatePrimaryButton();
}

/** @type {RunSnapshot | null} */
let undoSnap = null;
/** @type {HTMLElement | null} */
let undoReturn = null;
let undoTimer = 0;
let undoHeld = false;

function scheduleUndoEnd() {
  clearTimeout(undoTimer);
  if (!undoHeld) undoTimer = window.setTimeout(() => endUndo(), UNDO_MS);
}

/** @param {string} [message] */
function endUndo(message) {
  clearTimeout(undoTimer);
  const hadFocus = ui.undo.contains(document.activeElement);
  undoSnap = null;
  undoHeld = false;
  ui.undoButton.hidden = true;
  if (hadFocus) {
    const back = /** @type {HTMLButtonElement | null} */ (undoReturn);
    (back && !back.disabled ? back : ui.evolve).focus();
  }
  if (message) {
    ui.undoText.textContent = message;
    undoTimer = window.setTimeout(() => endUndo(), NOTICE_MS);
  } else {
    ui.undoText.textContent = "";
  }
}

/**
 * @param {HTMLElement} trigger
 * @param {() => string} describe
 */
function restartRun(trigger, describe, preserveRawInput = false) {
  const wasComputing = state.reducedComputing;
  cancelReducedCompute();
  const before = captureRun();
  const completed = wasComputing ? 0 : before.history.length;

  stopPondLoop();
  const seed = resolveSeedInput(ui.seed.value);
  if (!preserveRawInput) ui.seed.value = String(seed);
  state.seed = seed;
  state.seedText = String(seed);
  const pair = makePair(seed);
  state.simOn = pair.simOn;
  state.simOff = pair.simOff;
  state.history = [];
  state.focus = null;
  state.evolving = false;
  state.paused = true;
  splitView.clearTrails();
  syncHistoryUI();
  drawPond();
  drawInspector();
  updatePrimaryButton();

  undoSnap = undoTarget(undoSnap, before, completed);
  if (!undoSnap) return;
  const lost = undoSnap.history.length;
  undoReturn = trigger;
  ui.undoText.textContent = `${describe()} · ${lost} gen${lost === 1 ? "" : "s"} cleared`;
  ui.undoButton.hidden = false;
  scheduleUndoEnd();
}

ui.restart.addEventListener("click", () => restartRun(ui.restart, () => "Restarted"));
ui.seed.addEventListener("input", () => {
  if (!state.reducedComputing) return;
  const raw = ui.seed.value.trim();
  if (!raw) {
    cancelReducedCompute();
    updatePrimaryButton();
    return;
  }
  restartRun(ui.seed, () => `Seed ${resolveSeedInput(raw)}`, true);
});
ui.seed.addEventListener("change", () => restartRun(ui.seed, () => `Seed ${resolveSeedInput(ui.seed.value)}`));
ui.undoButton.addEventListener("click", () => {
  if (!undoSnap) return;
  const snap = undoSnap;
  restoreRun(snap);
  endUndo(`Restored · gen ${snap.simOn.generation}`);
});

for (const [type, held] of /** @type {const} */ ([
  ["pointerenter", true],
  ["focusin", true],
  ["pointerleave", false],
  ["focusout", false],
])) {
  ui.undo.addEventListener(type, () => {
    if (!undoSnap) return;
    undoHeld = held;
    if (held) clearTimeout(undoTimer);
    else scheduleUndoEnd();
  });
}

// -- canvas hover & click (follow agent in both worlds) -----------------------

ui.pond.addEventListener("pointermove", (e) => {
  if (e.pointerType === "touch") {
    state.pointer = null;
    return;
  }
  state.pointer = splitView.toWorld(e.clientX, e.clientY, state.split);
  if (state.paused) drawPond();
});
ui.pond.addEventListener("pointerleave", () => {
  state.pointer = null;
  if (state.paused) drawPond();
});
ui.pond.addEventListener("click", (e) => {
  const hit = splitView.toWorld(e.clientX, e.clientY, state.split);
  const sim = hit.side === "on" ? state.simOn : state.simOff;
  const r = pickRadius(splitView.worldCssWidth(), sim.cfg.width);
  const picked = nearestAgent(sim.agents, hit.x, hit.y, r);
  state.focus = picked;
  if (picked !== null) {
    trackDemoStart();
    state.inspectSide = hit.side;
    const btn = document.querySelector(`[data-side="${hit.side}"]`);
    if (btn instanceof HTMLElement) checkRadio('[aria-label="Inspect world"]', btn);
  }
  drawPond();
  drawInspector();
});

for (const link of document.querySelectorAll("a[data-proof-project]")) {
  link.addEventListener("click", () => {
    const el = /** @type {HTMLElement} */ (link);
    const projectId = el.dataset.proofProject;
    const destination = el.dataset.proofDest;
    const slot = el.dataset.proofSlot;
    if (projectId && destination && slot) {
      telemetry()?.track("proof_open", { project_id: projectId, destination, slot });
    }
  });
}

// -- keyboard shortcuts (Space, N) --------------------------------------------

const OWNS_SPACE = "button, a[href], input, select, textarea, summary, [contenteditable], [tabindex]:not(main)";

document.addEventListener("keydown", (event) => {
  const target = /** @type {HTMLElement} */ (event.target);
  if (event.ctrlKey || event.metaKey || event.altKey || target.closest("input, textarea, select")) return;
  if (event.key === " " && !target.closest(OWNS_SPACE)) {
    event.preventDefault();
    triggerPrimaryAction();
  } else if (event.key === "n" || event.key === "N") {
    finishGeneration();
  }
});

// -- Section 3: Same bits (Python parity + trained population replay) ---------

const trainedView = new ArenaView(
  ui.trainedArena,
  state.simOn.cfg.width,
  state.simOn.cfg.height,
  POND_PALETTE,
);

const trained = {
  /** @type {Snapshot | null} */
  snapshot: null,
  /** @type {Simulation | null} */
  sim: null,
  /** @type {GenerationStats | null} */
  verified: null,
  verifying: false,
  playing: false,
  visible: false,
  raf: 0,
};

trainedView.onresize = () => drawTrained();

function drawTrained() {
  const sim = trained.sim;
  if (!sim) return;
  const leader = leaderOf(sim);
  trainedView.draw(sim, leader, leader);
  ui.trainedHud.textContent = `gen ${sim.generation} · step ${sim.stepIndex} / ${sim.cfg.steps}`;
}

/**
 * @param {"check" | "replay"} [mode]
 * @returns {ReturnType<typeof evaluateParity> | null}
 */
function renderParityTable(mode = "check") {
  const snap = trained.snapshot;
  if (!snap || !snap.expect) return null;
  const expect = snap.expect;
  const got = trained.verified;
  ui.parityRows.replaceChildren();

  for (const field of PARITY_FIELDS) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.scope = "row";
    th.textContent = field.replace("_", " ");
    const py = document.createElement("td");
    py.textContent = String(expect[field]);
    const js = document.createElement("td");
    if (got) {
      const ok = got[field] === expect[field];
      js.textContent = String(got[field]);
      js.className = ok ? "match" : "miss";
    } else {
      js.textContent = trained.verifying ? "…" : "–";
      js.className = "pending";
    }
    tr.append(th, py, js);
    ui.parityRows.append(tr);
  }

  if (trained.verifying) {
    ui.parityBadge.className = "badge";
    ui.parityBadge.textContent = "running";
    return null;
  }
  if (!got) {
    ui.parityBadge.className = "badge";
    ui.parityBadge.textContent = "ready";
    return null;
  }
  const verdict = evaluateParity(expect, got, PARITY_FIELDS, snap.generation, mode);
  ui.parityBadge.className = verdict.allMatch ? "badge ok" : "badge bad";
  ui.parityBadge.textContent = verdict.badge;
  ui.parityText.textContent = verdict.summary;
  return verdict;
}

function stopTrainedLoop() {
  if (trained.raf) {
    cancelAnimationFrame(trained.raf);
    trained.raf = 0;
  }
}

function scheduleTrainedLoop() {
  if (isReducedMotion()) {
    if (trained.playing) {
      trained.playing = false;
      stopTrainedLoop();
      ui.trainedPlay.textContent = "Replay trained population";
      ui.trainedPlay.setAttribute("aria-pressed", "false");
    }
    return;
  }
  if (trained.raf || !trained.playing || !trained.visible || document.hidden) return;
  trained.raf = requestAnimationFrame(trainedFrame);
}

function trainedFrame() {
  trained.raf = 0;
  if (!trained.playing || !trained.visible || document.hidden || !trained.sim) return;
  const sim = trained.sim;
  if (sim.done) {
    const stats = sim.endGeneration();
    if (trained.snapshot && stats.generation === trained.snapshot.generation && !trained.verified) {
      trained.verified = stats;
      const verdict = renderParityTable("replay");
      if (verdict) ui.trainedStatus.textContent = verdict.status;
    }
    sim.beginGeneration();
  } else {
    sim.step();
  }
  drawTrained();
  scheduleTrainedLoop();
}

function runParityVerification() {
  const snap = trained.snapshot;
  if (!snap || trained.verifying) return;
  trained.verifying = true;
  ui.parityRun.setAttribute("aria-busy", "true");
  ui.trainedStatus.textContent = `Replaying generation ${snap.generation}…`;
  renderParityTable("check");

  const verifier = fromSnapshot(snap);
  verifier.beginGeneration();

  const chunk = () => {
    const t0 = performance.now();
    while (!verifier.done && performance.now() - t0 < SIM_BUDGET_MS) {
      verifier.step();
    }
    if (!verifier.done) {
      window.setTimeout(chunk, 0);
      return;
    }
    trained.verified = verifier.endGeneration();
    trained.verifying = false;
    ui.parityRun.removeAttribute("aria-busy");
    const verdict = renderParityTable("check");
    if (verdict) ui.trainedStatus.textContent = verdict.status;
  };
  window.setTimeout(chunk, 0);
}

ui.parityRun.addEventListener("click", runParityVerification);
ui.trainedPlay.addEventListener("click", () => {
  if (!trained.sim) return;
  if (isReducedMotion()) {
    // Under reduced motion, step forward 150 steps per click with no loop.
    const sim = trained.sim;
    for (let i = 0; i < 150; i++) {
      if (sim.done) {
        const stats = sim.endGeneration();
        if (trained.snapshot && stats.generation === trained.snapshot.generation && !trained.verified) {
          trained.verified = stats;
          const verdict = renderParityTable("replay");
          if (verdict) ui.trainedStatus.textContent = verdict.status;
        }
        sim.beginGeneration();
        break;
      }
      sim.step();
    }
    drawTrained();
    return;
  }
  trained.playing = !trained.playing;
  ui.trainedPlay.textContent = trained.playing ? "Pause replay" : "Replay trained population";
  ui.trainedPlay.setAttribute("aria-pressed", String(trained.playing));
  if (trained.playing) scheduleTrainedLoop();
  else stopTrainedLoop();
});

// -- visibility, reduced-motion & viewport observers --------------------------

function onReducedMotionChange() {
  const rm = applyReducedMotion(state, isReducedMotion());
  if (rm.shouldStop) {
    state.paused = rm.paused;
    state.evolving = rm.evolving;
    stopPondLoop();
    updatePrimaryButton();
  }
  if (isReducedMotion() && trained.playing) {
    trained.playing = false;
    stopTrainedLoop();
    ui.trainedPlay.textContent = "Replay trained population";
    ui.trainedPlay.setAttribute("aria-pressed", "false");
  }
}

REDUCED_QUERY.addEventListener("change", onReducedMotionChange);

new IntersectionObserver((entries) => {
  state.pondVisible = entries[0].isIntersecting;
  if (state.pondVisible) schedulePondLoop();
  else stopPondLoop();
}, { threshold: 0.01 }).observe(ui.pondWrap);

new IntersectionObserver((entries) => {
  state.inspectorVisible = entries[0].isIntersecting;
  if (state.inspectorVisible) drawInspector();
}, { threshold: 0.01 }).observe(ui.inspector);

new IntersectionObserver((entries) => {
  trained.visible = entries[0].isIntersecting;
  if (trained.visible) scheduleTrainedLoop();
  else stopTrainedLoop();
}, { threshold: 0.01 }).observe(ui.trainedArena);

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    stopPondLoop();
    stopTrainedLoop();
  } else {
    schedulePondLoop();
    scheduleTrainedLoop();
  }
});

// -- boot (single crisp initial frame, zero background loops) -----------------

telemetry()?.init({ provider: "none", page: "demo-neuronet-arena" });
ui.pondStage.style.setProperty("--split", String(state.split));
syncHistoryUI();
drawPond();
drawInspector();
updatePrimaryButton();

fetch("./data/trained.json")
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
  .then((/** @type {Snapshot} */ data) => {
    trained.snapshot = data;
    trained.sim = fromSnapshot(data);
    trained.sim.beginGeneration();
    renderParityTable();
    drawTrained();
  })
  .catch(() => {
    ui.parityRun.disabled = true;
    ui.trainedPlay.disabled = true;
    ui.trainedStatus.textContent = "Trained population snapshot unavailable.";
  });
