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
