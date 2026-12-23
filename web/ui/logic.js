// Small pure helpers for the demo page, kept free of the DOM so node:test can
// cover them. None of them touches the simulation.

/** Agents are hard to hit on a phone: never make the target smaller than this. */
export const MIN_PICK_CSS_PX = 22;
/** ...nor smaller than this in world pixels on a large screen. */
export const MIN_PICK_WORLD_PX = 24;

/**
 * Pick radius in world pixels: at least MIN_PICK_CSS_PX on screen at any canvas size.
 * @param {number} cssWidth  rendered width of the canvas in CSS pixels
 * @param {number} worldWidth width of the world in world pixels
 */
export function pickRadius(cssWidth, worldWidth) {
  if (!(cssWidth > 0)) return MIN_PICK_WORLD_PX;
  return Math.max(MIN_PICK_WORLD_PX, (MIN_PICK_CSS_PX * worldWidth) / cssWidth);
}

/**
 * Index of the agent nearest (x, y) within radius r, or null.
 * @param {ReadonlyArray<{ x: number, y: number }>} agents
 * @param {number} x
 * @param {number} y
 * @param {number} r
 * @returns {number | null}
 */
export function nearestAgent(agents, x, y, r) {
  let best = r * r;
  /** @type {number | null} */
  let pick = null;
  for (let i = 0; i < agents.length; i++) {
    const d2 = (agents[i].x - x) ** 2 + (agents[i].y - y) ** 2;
    if (d2 < best) {
      best = d2;
      pick = i;
    }
  }
  return pick;
}

/** A restart is only worth an undo once the run has this many browser generations. */
export const UNDO_MIN_GENERATIONS = 3;

/**
 * Which run an undo should bring back after a restart: the run being discarded
 * if it is worth keeping, otherwise whatever undo is already on offer, so a burst
 * of restarts (seed spinner clicks) still leads back to the run before the first.
 * @template T
 * @param {T | null} pending  snapshot already on offer, if any
 * @param {T} current         snapshot of the run about to be discarded
 * @param {number} generations browser generations the current run has completed
 * @returns {T | null}
 */
export function undoTarget(pending, current, generations) {
  return generations >= UNDO_MIN_GENERATIONS ? current : pending;
}

/**
 * Roving focus for a WAI-ARIA radio group: the index an arrow, Home or End key
 * moves to, skipping disabled items and wrapping around; null for other keys.
 * @param {string} key
 * @param {number} current
 * @param {ReadonlyArray<boolean>} disabled
 * @returns {number | null}
 */
export function rovingIndex(key, current, disabled) {
  const n = disabled.length;
  const moves = /** @type {Record<string, [number, number]>} */ ({
    ArrowRight: [1, current],
    ArrowDown: [1, current],
    ArrowLeft: [-1, current],
    ArrowUp: [-1, current],
    Home: [1, -1],
    End: [-1, n],
  });
  if (!Object.hasOwn(moves, key)) return null;
  let [dir, i] = moves[key];
  for (let k = 0; k < n; k++) {
    i = (((i + dir) % n) + n) % n;
    if (!disabled[i]) return i;
  }
  return null;
}

/**
 * Where a chart tooltip goes: above the marked points if it fits inside the
 * chart, else below them, else beside them (`side`), clamped to the chart.
 * @param {number} top     y of the highest marked point
 * @param {number} bottom  y of the lowest marked point
 * @param {number} height  tooltip height
 * @param {number} chartHeight
 * @param {number} [gap]   space between point and tooltip
 * @returns {{ y: number, side: boolean }} y of the tooltip's top edge
 */
export function tipPlacement(top, bottom, height, chartHeight, gap = 8) {
  if (top - gap - height >= 0) return { y: top - gap - height, side: false };
  if (bottom + gap + height <= chartHeight) return { y: bottom + gap, side: false };
  const mid = (top + bottom) / 2 - height / 2;
  return { y: Math.max(0, Math.min(chartHeight - height, mid)), side: true };
}

/**
 * Clamp a divider percentage into an integer in [0, 100].
 * @param {number} value
 * @returns {number}
 */
export function clampSplit(value) {
  if (!Number.isFinite(value)) return 50;
  return Math.max(0, Math.min(100, Math.round(value)));
}

/**
 * Pixel x-coordinate of the split seam inside a canvas of width `canvasWidth`.
 * Guaranteed 0 at 0% and `canvasWidth` at 100%.
 * @param {number} canvasWidth
 * @param {number} percent integer in [0, 100]
 * @returns {number}
 */
export function splitPixel(canvasWidth, percent) {
  const p = clampSplit(percent);
  if (p <= 0) return 0;
  if (p >= 100) return canvasWidth;
  return Math.round((canvasWidth * p) / 100);
}

/**
 * Uniform letterbox transform fitting a world of (worldW × worldH) inside a
 * canvas of (canvasW × canvasH) without distorting circles.
 * @param {number} canvasW
 * @param {number} canvasH
 * @param {number} worldW
 * @param {number} worldH
 * @returns {{ scale: number, offsetX: number, offsetY: number }}
 */
export function fitWorld(canvasW, canvasH, worldW, worldH) {
  if (!(canvasW > 0) || !(canvasH > 0)) return { scale: 1, offsetX: 0, offsetY: 0 };
  const scale = Math.min(canvasW / worldW, canvasH / worldH);
  return {
    scale,
    offsetX: (canvasW - worldW * scale) / 2,
    offsetY: (canvasH - worldH * scale) / 2,
  };
}

/**
 * Keep two SVG end-of-line labels separated by at least `minGap` pixels inside
 * [top, bottom], preserving their vertical order.
 * @param {number} yA
 * @param {number} yB
 * @param {number} minGap
 * @param {number} top
 * @param {number} bottom
 * @returns {[number, number]}
 */
export function separateLabels(yA, yB, minGap, top, bottom) {
  let a = Math.max(top, Math.min(bottom, yA));
  let b = Math.max(top, Math.min(bottom, yB));
  const diff = b - a;
  if (Math.abs(diff) >= minGap) return [a, b];
  const mid = (a + b) / 2;
  const aFirst = a <= b;
  let hi = mid - minGap / 2;
  let lo = mid + minGap / 2;
  if (hi < top) {
    hi = top;
    lo = Math.min(bottom, top + minGap);
  } else if (lo > bottom) {
    lo = bottom;
    hi = Math.max(top, bottom - minGap);
  }
  return aFirst ? [hi, lo] : [lo, hi];
}

/**
 * Target step index for a generation paced to last at least `minGenMs` during
 * the Evolve burst. Returns `totalSteps` once `elapsedMs >= minGenMs`.
 * @param {number} elapsedMs
 * @param {number} totalSteps
 * @param {number} minGenMs
 * @returns {number}
 */
export function evolveTargetStep(elapsedMs, totalSteps, minGenMs) {
  if (!(minGenMs > 0) || elapsedMs >= minGenMs) return totalSteps;
  if (elapsedMs <= 0) return 0;
  return Math.max(1, Math.min(totalSteps, Math.ceil((elapsedMs / minGenMs) * totalSteps)));
}

/**
 * Clamp raw seed text from the seed input into an unsigned 32-bit integer.
 * @param {string | number} raw
 * @returns {number}
 */
export function resolveSeedInput(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(0xffffffff, Math.floor(n)));
}

/**
 * Compare browser-computed generation stats against Python's expected stats.
 * Returns the badge verdict, summary copy, and status text so UI messages
 * always reflect the actual comparison result.
 * @param {Readonly<Record<string, number>>} expect
 * @param {Readonly<Record<string, number>>} got
 * @param {readonly string[]} fields
 * @param {number} generation
 * @param {"check" | "replay"} [mode]
 * @returns {{
 *   allMatch: boolean,
 *   mismatches: string[],
 *   badge: "identical" | "mismatch",
 *   summary: string,
 *   status: string,
 * }}
 */
export function evaluateParity(expect, got, fields, generation, mode = "check") {
  /** @type {string[]} */
  const mismatches = [];
  for (const field of fields) {
    if (got[field] !== expect[field]) mismatches.push(field.replace("_", " "));
  }
  const allMatch = mismatches.length === 0;
  if (allMatch) {
    return {
      allMatch: true,
      mismatches,
      badge: "identical",
      summary: `Generation ${generation}, replayed in this browser from Python's snapshot, matched every metric bit for bit.`,
      status:
        mode === "replay"
          ? `Generation ${generation} matched Python bit for bit while replaying.`
          : `Verified generation ${generation}: every value matches Python identically.`,
    };
  }
  const list = mismatches.join(", ");
  return {
    allMatch: false,
    mismatches,
    badge: "mismatch",
    summary: `Generation ${generation} differed from Python's recorded snapshot on: ${list}.`,
    status: `Mismatch on generation ${generation}: browser differed from Python on ${list}.`,
  };
}

/**
 * Compute the next playback state when the primary Evolve/Pause/Play button
 * is activated. Pausing during an Evolve burst preserves `evolving` so Play
 * resumes evolving through `targetGen` instead of dropping to 1x.
 * @param {{ paused: boolean, evolving: boolean, generation: number, stepIndex: number, historyLength: number }} s
 * @param {number} targetGen
 * @returns {{ paused: boolean, evolving: boolean, action: "pause" | "evolve" | "play" }}
 */
export function nextPrimaryState(s, targetGen) {
  if (!s.paused) {
    return {
      paused: true,
      evolving: s.evolving && s.generation < targetGen,
      action: "pause",
    };
  }
  if (s.evolving && s.generation < targetGen) {
    return { paused: false, evolving: true, action: "evolve" };
  }
  if (s.generation < targetGen && s.historyLength === 0 && s.stepIndex === 0) {
    return { paused: false, evolving: true, action: "evolve" };
  }
  return { paused: false, evolving: false, action: "play" };
}

/**
 * Compute accessible label and ARIA attributes for the primary Evolve/Pause/Play
 * button. Never disables the button while computing under reduced motion so
 * keyboard focus never drops to <body>.
 * @param {{ reducedComputing: boolean, paused: boolean, generation: number, stepIndex: number, historyLength: number }} s
 * @returns {{ text: string, ariaBusy: "true" | null, ariaPressed: "true" | "false", disabled: false }}
 */
export function primaryButtonProps(s) {
  if (s.reducedComputing) {
    return { text: "Computing…", ariaBusy: "true", ariaPressed: "false", disabled: false };
  }
  if (!s.paused) {
    return { text: "Pause", ariaBusy: null, ariaPressed: "true", disabled: false };
  }
  const atStart = s.generation === 0 && s.stepIndex === 0 && s.historyLength === 0;
  return { text: atStart ? "Evolve" : "Play", ariaBusy: null, ariaPressed: "false", disabled: false };
}

/**
 * Cancellation token guard for chunked reduced-motion computation. Calling
 * `cancel()` immediately invalidates any in-flight slice (e.g. when a new seed
 * is typed mid-compute).
 */
export function createComputeGuard() {
  let token = 0;
  let active = false;
  return {
    isActive: () => active,
    begin() {
      token += 1;
      active = true;
      return token;
    },
    /** @param {number} t */
    isCurrent: (t) => active && t === token,
    /** @param {number} t */
    finish(t) {
      if (t !== token) return false;
      active = false;
      return true;
    },
    cancel() {
      const wasActive = active;
      token += 1;
      active = false;
      return wasActive;
    },
  };
}

/**
 * State update when prefers-reduced-motion becomes active mid-run: pauses
 * autonomous loops cleanly while keeping `evolving` intact for any later step.
 * @param {{ paused: boolean, evolving: boolean }} s
 * @param {boolean} reduced
 * @returns {{ shouldStop: boolean, paused: boolean, evolving: boolean }}
 */
export function applyReducedMotion(s, reduced) {
  if (!reduced || s.paused) {
    return { shouldStop: false, paused: s.paused, evolving: s.evolving };
  }
  return { shouldStop: true, paused: true, evolving: s.evolving };
}

/**
 * Clean y-axis step size from {1, 2, 5} × 10^k so gridlines stay evenly spaced
 * without awkward half-integer rounding.
 * @param {number} max
 * @returns {number}
 */
export function niceStep(max) {
  const raw = Math.max(1e-9, max) / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 5, 10]) if (m * mag >= raw) return m * mag;
  return 10 * mag;
}

/**
 * Format a chart axis tick value accurately without rounding away decimals or
 * showing floating-point representation noise.
 * @param {number} value
 * @returns {string}
 */
export function formatAxisValue(value) {
  const clean = Math.abs(value) < 1e-12 ? 0 : Number(value.toPrecision(10));
  return String(clean);
}


