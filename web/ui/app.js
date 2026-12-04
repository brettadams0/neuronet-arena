// The demo page: owns one Simulation and drives it from requestAnimationFrame.
// The rendering modules only read from it, and nothing on the page feeds
// back into it, so what you watch is exactly what the engine computes.

import { makeConfig } from "../src/config.js";
import { rank } from "../src/evolution.js";
import { Simulation } from "../src/simulation.js";
import { fromSnapshot } from "../src/snapshot.js";
import { ArenaView } from "./arena-view.js";
import { BrainView } from "./brain-view.js";
import { Chart } from "./chart.js";
import { nearestAgent, pickRadius, rovingIndex, undoTarget } from "./logic.js";

/** @typedef {import("../src/simulation.js").GenerationStats} GenerationStats */
/** @typedef {import("../src/snapshot.js").Snapshot} Snapshot */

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

const FRAME_BUDGET_MS = 12;
const PARITY_FIELDS = /** @type {const} */ (["best", "mean", "survivors", "hazard_steps", "champion"]);
/** Show the loading message only if loading takes longer than this. */
const LOADING_DELAY_MS = 300;
const UNDO_MS = 6000;
const NOTICE_MS = 2000;
const SOURCE_GROUP = '[aria-label="Starting population"]';

const ui = {
  arena: /** @type {HTMLCanvasElement} */ ($("arena")),
  arenaFrame: /** @type {HTMLElement} */ ($("arena-frame")),
  loading: /** @type {HTMLElement} */ ($("arena-loading")),
  brain: /** @type {HTMLCanvasElement} */ ($("brain")),
  play: /** @type {HTMLButtonElement} */ ($("play")),
  skip: /** @type {HTMLButtonElement} */ ($("skip")),
  restart: /** @type {HTMLButtonElement} */ ($("restart")),
  seed: /** @type {HTMLInputElement} */ ($("seed")),
  hudGen: $("hud-gen"),
  hudStep: $("hud-step"),
  hudAlive: $("hud-alive"),
  hudFocus: $("hud-focus"),
  tileGens: $("tile-gens"),
  tileMean: $("tile-mean"),
  tileBest: $("tile-best"),
  table: /** @type {HTMLTableSectionElement} */ ($("history-table").querySelector("tbody")),
  inspectTitle: $("inspect-title"),
  inspectMeta: $("inspect-meta"),
  energyBar: /** @type {HTMLElement} */ ($("energy-bar")),
  energyVal: $("energy-val"),
  readout: $("readout"),
  parity: /** @type {HTMLElement} */ ($("parity")),
  parityBadge: $("parity-badge"),
  parityText: $("parity-text"),
  parityRows: $("parity-rows"),
  hintRow: /** @type {HTMLElement} */ ($("hint-row")),
  undo: /** @type {HTMLElement} */ ($("undo")),
  undoText: $("undo-text"),
  undoButton: /** @type {HTMLButtonElement} */ ($("undo-button")),
};

/** Shown until there is a population: an arena with no world draws as an empty grid. */
const blank = new Simulation(makeConfig(), 0);

const state = {
  /** @type {Simulation} */
  sim: blank,
  /** @type {number} steps per frame; Infinity means "as many as fit in the frame budget" */
  speed: 1,
  paused: matchMedia("(prefers-reduced-motion: reduce)").matches,
  /** @type {"trained" | "scratch"} */
  source: "trained",
  /** @type {number | null} agent index under inspection, or null to follow the leader */
  focus: null,
  /** @type {[number, number] | null} mouse or pen position in world coordinates */
  pointer: null,
  /** @type {Snapshot | null} */
  trained: null,
  /** @type {{ generation: number, expect: GenerationStats, got: GenerationStats | null } | null} */
  parity: null,
  /** length of sim.history when this run started; later entries are the browser's */
  baseLength: 0,
  /** the seed field as this run started (it may have been edited since) */
  seedText: "1",
  /** a short message that replaces the inspector's meta line until `noticeUntil` */
  notice: "",
  noticeUntil: 0,
};

const arenaView = new ArenaView(ui.arena, state.sim.cfg.width, state.sim.cfg.height);
const brainView = new BrainView(ui.brain);
const chart = new Chart(/** @type {HTMLElement} */ ($("chart")));

// -- running ------------------------------------------------------------------

/** True once a population is loaded and running; until then the controls are disabled. */
let ready = false;
let loadingTimer = 0;

/** @param {boolean} on */
function setReady(on) {
  ready = on;
  for (const b of [ui.play, ui.skip, ui.restart]) b.disabled = !on;
  ui.arenaFrame.classList.toggle("is-loading", !on);
  clearTimeout(loadingTimer);
  if (on) {
    ui.loading.hidden = true;
  } else {
    state.focus = null;
    ui.inspectMeta.textContent = "loading…";
    loadingTimer = window.setTimeout(() => (ui.loading.hidden = false), LOADING_DELAY_MS);
  }
}

/** Chart, table, tiles and parity card for the current run. */
function showRun() {
  chart.reset(state.sim.history, state.parity ? state.parity.generation : null);
  ui.table.replaceChildren();
  for (const s of state.sim.history) addTableRow(s);
  updateTiles();
  renderParity();
}

function load() {
  if (state.source === "trained" && !state.trained) {
    // Still fetching; the fetch calls load() again when it lands.
    state.sim = blank;
    setReady(false);
    return;
  }
  if (state.source === "trained" && state.trained) {
    state.sim = fromSnapshot(state.trained);
    state.parity = state.trained.expect
      ? { generation: state.trained.generation, expect: state.trained.expect, got: null }
      : null;
  } else {
    const seed = Math.max(0, Math.min(0xffffffff, Math.floor(Number(ui.seed.value) || 0)));
    ui.seed.value = String(seed);
    state.sim = new Simulation(makeConfig(), seed);
    state.parity = null;
  }
  state.sim.beginGeneration();
  state.focus = null;
  state.baseLength = state.sim.history.length;
  state.seedText = ui.seed.value;
  showRun();
  setReady(true);
}

/** Advance one step, rolling over to the next generation when this one ends. */
function advance() {
  const sim = state.sim;
  if (sim.done) {
    const stats = sim.endGeneration();
    onGeneration(stats);
    sim.beginGeneration();
    if (state.focus !== null) {
      // The inspected agent's genome is gone; say why the inspector jumps.
      state.notice = "New generation · following the leader";
      state.noticeUntil = performance.now() + NOTICE_MS;
    }
    state.focus = null;
    return;
  }
  sim.step();
}

/** @param {GenerationStats} stats */
function onGeneration(stats) {
  chart.push(stats);
  addTableRow(stats);
  updateTiles();
  if (state.parity && stats.generation === state.parity.generation) {
    state.parity.got = stats;
    renderParity();
  }
}

function finishGeneration() {
  if (!ready) return;
  const sim = state.sim;
  while (!sim.done) sim.step();
  advance();
}

/** @param {number} now */
function frame(now) {
  if (ready && !state.paused) {
    if (Number.isFinite(state.speed)) {
      for (let i = 0; i < state.speed; i++) advance();
    } else {
      const until = now + FRAME_BUDGET_MS;
      do advance();
      while (performance.now() < until);
    }
  }
  draw();
  requestAnimationFrame(frame);
}

// -- drawing ------------------------------------------------------------------

/** Pick radius in world pixels for the canvas at its current size. */
function radius() {
  return pickRadius(ui.arena.getBoundingClientRect().width, state.sim.cfg.width);
}

function draw() {
  if (!ready) {
    arenaView.draw(blank, -1, -1);
    return;
  }
  const sim = state.sim;
  const agents = sim.agents;
  const leader = agents.length ? rank(agents.map((a) => [a.foodEaten, a.age]))[0] : -1;
  const focus = state.focus ?? leader;
  const p = state.pointer;
  const hover = p ? nearestAgent(agents, p[0], p[1], radius()) : null;
  ui.arena.classList.toggle("over-agent", hover !== null);
  arenaView.draw(sim, leader, focus, hover);

  ui.hudGen.textContent = `Generation ${sim.generation}`;
  ui.hudStep.textContent = `step ${sim.stepIndex} / ${sim.cfg.steps}`;
  ui.hudAlive.textContent = `${agents.filter((a) => a.alive).length} alive`;

  const a = agents[focus];
  if (!a) return;
  brainView.draw(a.brain, a.inputs);
  const title = state.focus === null || focus === leader ? "Leader" : `Agent ${focus}`;
  ui.inspectTitle.textContent = title;
  ui.inspectMeta.textContent =
    performance.now() < state.noticeUntil
      ? state.notice
      : `${a.foodEaten} food · ${a.alive ? `age ${a.age}` : "out of energy"}`;
  ui.hudFocus.textContent =
    `${title} · ${a.foodEaten} food · ${a.alive ? `energy ${a.energy.toFixed(0)}` : "out of energy"}`;
  const e = a.energy / sim.cfg.max_energy;
  ui.energyBar.style.width = `${(e * 100).toFixed(1)}%`;
  ui.energyVal.textContent = a.energy.toFixed(0);
  const turn = a.steer > 0.05 ? "right" : a.steer < -0.05 ? "left" : "straight";
  ui.readout.innerHTML = "";
  const parts = [
    ["steering ", `${turn} ${Math.abs(a.steer).toFixed(2)}`],
    [" · speed ", `${a.speed.toFixed(2)} px/step`],
    [" · touched hazards for ", `${a.hazardSteps} steps`],
  ];
  for (const [label, value] of parts) {
    ui.readout.append(label);
    const b = document.createElement("b");
    b.textContent = value;
    ui.readout.append(b);
  }
}

function updateTiles() {
  const h = state.sim.history;
  const last = h[h.length - 1];
  ui.tileGens.textContent = String(h.length);
  ui.tileMean.textContent = last ? last.mean.toFixed(1) : "–";
  ui.tileBest.textContent = last ? String(last.best) : "–";
}

/** @param {GenerationStats} s */
function addTableRow(s) {
  const tr = document.createElement("tr");
  for (const v of [s.generation, s.mean.toFixed(2), s.best, s.survivors]) {
    const td = document.createElement("td");
    td.textContent = String(v);
    tr.append(td);
  }
  ui.table.prepend(tr);
}

function renderParity() {
  const p = state.parity;
  ui.parity.hidden = false;
  ui.parityRows.replaceChildren();
  if (!p) {
    ui.parityBadge.className = "badge";
    ui.parityBadge.textContent = "idle";
    ui.parityText.textContent =
      "Switch to the population trained in Python to watch this browser reproduce a generation the Python engine already scored.";
    return;
  }
  ui.parityText.textContent =
    `This population was trained for ${p.generation} generations by the Python engine, which also ` +
    `recorded what generation ${p.generation} scores. Your browser is replaying that generation now.`;
  let allMatch = true;
  for (const field of PARITY_FIELDS) {
    const tr = document.createElement("tr");
    const name = document.createElement("th");
    name.scope = "row";
    name.textContent = field.replace("_", " ");
    const py = document.createElement("td");
    py.textContent = String(p.expect[field]);
    const js = document.createElement("td");
    if (p.got) {
      const match = p.got[field] === p.expect[field];
      allMatch &&= match;
      js.textContent = String(p.got[field]);
      js.className = match ? "match" : "miss";
    } else {
      js.textContent = "…";
      js.className = "pending";
    }
    tr.append(name, py, js);
    ui.parityRows.append(tr);
  }
  if (!p.got) {
    ui.parityBadge.className = "badge";
    ui.parityBadge.textContent = "running";
  } else if (allMatch) {
    ui.parityBadge.className = "badge ok";
    ui.parityBadge.textContent = "identical";
    ui.parityText.textContent =
      `Generation ${p.generation}, replayed here from the Python engine's snapshot, scored exactly what ` +
      "Python recorded. (That the engines match bit for bit, step by step, is checked in CI against a " +
      "golden trace.)";
  } else {
    ui.parityBadge.className = "badge bad";
    ui.parityBadge.textContent = "mismatch";
  }
}

// -- restart and undo ---------------------------------------------------------
//
// A restart throws the run away, so once the run has a few browser generations
// it is kept and an Undo is offered for a few seconds. Nothing touches a
// Simulation after it is replaced, so keeping the object keeps the run exactly
// as it was, mid-generation included.

/**
 * @typedef {object} RunSnapshot
 * @property {Simulation} sim
 * @property {typeof state.parity} parity
 * @property {"trained" | "scratch"} source
 * @property {string} seed
 * @property {number | null} focus
 * @property {number} baseLength
 */

/** @returns {RunSnapshot} */
function capture() {
  return {
    sim: state.sim,
    parity: state.parity,
    source: state.source,
    seed: state.seedText,
    focus: state.focus,
    baseLength: state.baseLength,
  };
}

/** @param {RunSnapshot} snap */
function restore(snap) {
  state.sim = snap.sim;
  state.parity = snap.parity;
  state.source = snap.source;
  ui.seed.value = state.seedText = snap.seed;
  state.focus = snap.focus;
  state.baseLength = snap.baseLength;
  check(SOURCE_GROUP, /** @type {HTMLElement} */ (document.querySelector(`[data-source="${snap.source}"]`)));
  showRun();
  setReady(true);
}

/** @type {RunSnapshot | null} */
let undoSnap = null;
/** @type {HTMLElement | null} the control that caused the restart; focus returns there */
let undoReturn = null;
let undoTimer = 0;
let undoHeld = false;

/**
 * Restart the run, offering an undo if what it discards is worth keeping.
 * @param {HTMLElement} trigger
 * @param {() => string} describe what happened, e.g. "Restarted"; called after loading
 */
function restart(trigger, describe) {
  const before = ready ? capture() : null;
  const generations = before ? before.sim.history.length - before.baseLength : 0;
  load();
  if (!before) return;
  undoSnap = undoTarget(undoSnap, before, generations);
  if (!undoSnap) return;
  const lost = undoSnap.sim.history.length - undoSnap.baseLength;
  undoReturn = trigger;
  ui.undoText.textContent = `${describe()} · ${lost} generation${lost === 1 ? "" : "s"} cleared`;
  ui.undoButton.hidden = false;
  ui.hintRow.classList.add("undo-on");
  scheduleUndoEnd();
}

function scheduleUndoEnd() {
  clearTimeout(undoTimer);
  if (!undoHeld) undoTimer = window.setTimeout(() => endUndo(), UNDO_MS);
}

/** @param {string} [message] left in the status line briefly, without the button */
function endUndo(message) {
  clearTimeout(undoTimer);
  const hadFocus = ui.undo.contains(document.activeElement);
  undoSnap = null;
  undoHeld = false;
  ui.undoButton.hidden = true;
  if (hadFocus) {
    const back = /** @type {HTMLButtonElement | null} */ (undoReturn);
    (back && !back.disabled ? back : ui.play).focus();
  }
  if (message) {
    ui.undoText.textContent = message;
    undoTimer = window.setTimeout(() => endUndo(), NOTICE_MS);
  } else {
    ui.undoText.textContent = "";
    ui.hintRow.classList.remove("undo-on");
  }
}

ui.undoButton.addEventListener("click", () => {
  if (!undoSnap) return;
  const snap = undoSnap;
  restore(snap);
  endUndo(`Restored · generation ${snap.sim.generation}`);
});
// Keep the offer open while someone is reaching for it.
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

// -- controls -----------------------------------------------------------------

/** @param {boolean} paused */
function setPaused(paused) {
  state.paused = paused;
  ui.play.textContent = paused ? "Play" : "Pause";
  ui.play.setAttribute("aria-pressed", String(paused));
}

/**
 * Check one radio in a group; it also becomes the group's tab stop.
 * @param {string} groupSelector
 * @param {HTMLElement} chosen
 */
function check(groupSelector, chosen) {
  for (const b of document.querySelectorAll(`${groupSelector} [role="radio"]`)) {
    b.setAttribute("aria-checked", String(b === chosen));
    b.setAttribute("tabindex", b === chosen ? "0" : "-1");
  }
}

// Radio groups (WAI-ARIA): one tab stop; arrows, Home and End move and select.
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

ui.play.addEventListener("click", () => setPaused(!state.paused));
ui.skip.addEventListener("click", finishGeneration);
ui.restart.addEventListener("click", () => restart(ui.restart, () => "Restarted"));
ui.seed.addEventListener("change", () => {
  const scratch = /** @type {HTMLElement} */ (document.querySelector('[data-source="scratch"]'));
  check(SOURCE_GROUP, scratch);
  state.source = "scratch";
  restart(ui.seed, () => `Seed ${ui.seed.value}`);
});

for (const b of document.querySelectorAll("[data-speed]")) {
  b.addEventListener("click", () => {
    const v = /** @type {HTMLElement} */ (b).dataset.speed;
    state.speed = v === "max" ? Infinity : Number(v);
    check('[aria-label="Speed"]', /** @type {HTMLElement} */ (b));
    if (state.paused && ready) setPaused(false);
  });
}

for (const b of document.querySelectorAll("[data-source]")) {
  const button = /** @type {HTMLElement} */ (b);
  button.addEventListener("click", () => {
    if (button.getAttribute("aria-checked") === "true") return;
    const source = button.dataset.source === "scratch" ? "scratch" : "trained";
    check(SOURCE_GROUP, button);
    state.source = source;
    restart(button, () => (source === "scratch" ? "Switched to from scratch" : "Switched to trained in Python"));
  });
}

ui.arena.addEventListener("pointermove", (event) => {
  state.pointer = event.pointerType === "touch" ? null : arenaView.toWorld(event);
});
ui.arena.addEventListener("pointerleave", () => (state.pointer = null));
ui.arena.addEventListener("click", (event) => {
  if (!ready) return;
  const [x, y] = arenaView.toWorld(event);
  state.focus = nearestAgent(state.sim.agents, x, y, radius());
  state.noticeUntil = 0;
});

/** Focus inside one of these keeps Space for itself; <main tabindex="-1"> does not count. */
const OWNS_SPACE = "button, a[href], input, select, textarea, summary, [contenteditable], [tabindex]:not(main)";

document.addEventListener("keydown", (event) => {
  const target = /** @type {HTMLElement} */ (event.target);
  if (event.ctrlKey || event.metaKey || event.altKey || target.closest("input, textarea, select")) return;
  if (event.key === " " && !target.closest(OWNS_SPACE)) {
    event.preventDefault();
    if (ready) setPaused(!state.paused);
  } else if (event.key === "n" || event.key === "N") {
    finishGeneration();
  }
});

// -- boot ---------------------------------------------------------------------

setPaused(state.paused);
setReady(false);
requestAnimationFrame(frame);

fetch("data/trained.json")
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
  .then((/** @type {Snapshot} */ data) => {
    state.trained = data;
    // "From scratch" may have been chosen while this loaded.
    if (state.source === "trained") load();
  })
  .catch((err) => {
    console.warn("trained population unavailable; starting from scratch", err);
    const trained = /** @type {HTMLButtonElement} */ (document.querySelector('[data-source="trained"]'));
    trained.disabled = true;
    if (state.source === "trained") {
      state.source = "scratch";
      check(SOURCE_GROUP, /** @type {HTMLElement} */ (document.querySelector('[data-source="scratch"]')));
      load();
    }
  });
