// Draws two Simulations from the same seed onto ONE canvas, clipped at a
// movable vertical divider: selection on to the left, selection off to the
// right. At generation 0 both simulations are identical, so the seam is
// invisible and divider=0 and divider=100 render pixel-for-pixel identically.

import {
  POND_PALETTE,
  clearTrail,
  createTrailState,
  drawArenaScene,
  recordTrail,
} from "./arena-view.js";
import { fitWorld, splitPixel } from "./logic.js";

/** @typedef {import("../src/simulation.js").Simulation} Simulation */
/** @typedef {import("./arena-view.js").ArenaPalette} ArenaPalette */
/** @typedef {import("./arena-view.js").WorldTransform} WorldTransform */

/**
 * @typedef {object} SplitDrawOptions
 * @property {number} leaderOn
 * @property {number} leaderOff
 * @property {number} focusOn
 * @property {number} focusOff
 * @property {number | null} [hoverOn]
 * @property {number | null} [hoverOff]
 */

export class SplitView {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {number} width  world width
   * @param {number} height world height
   * @param {Partial<ArenaPalette>} [palette]
   */
  constructor(canvas, width, height, palette = {}) {
    this.canvas = canvas;
    this.worldW = width;
    this.worldH = height;
    /** @type {Readonly<ArenaPalette>} */
    this.palette = Object.freeze({ ...POND_PALETTE, ...palette });
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas unavailable");
    this.ctx = ctx;
    this.trailOn = createTrailState();
    this.trailOff = createTrailState();
    /** @type {WorldTransform} */
    this.transform = { scale: 1, offsetX: 0, offsetY: 0 };
    this.dpr = 1;
    this.drawCount = 0;
    /** @type {(() => void) | null} */
    this.onresize = null;
    this.resize();
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => this.resize()).observe(canvas);
    }
  }

  resize() {
    const dpr = Math.min((typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1, 2);
    const cssW = this.canvas.clientWidth || this.worldW;
    const cssH = this.canvas.clientHeight || Math.round((cssW * this.worldH) / this.worldW);
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    this.dpr = dpr;
    this.transform = fitWorld(w, h, this.worldW, this.worldH);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.onresize?.();
    }
  }

  clearTrails() {
    clearTrail(this.trailOn);
    clearTrail(this.trailOff);
  }

  /**
   * Rendered CSS width of the 960px world inside this canvas (for hit targets).
   * @returns {number}
   */
  worldCssWidth() {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !this.canvas.width) return rect.width || this.worldW;
    return (this.worldW * this.transform.scale) * (rect.width / this.canvas.width);
  }

  /**
   * Map client pointer coordinates to world coordinates and which side of the
   * divider is visible under the pointer.
   * @param {number} clientX
   * @param {number} clientY
   * @param {number} splitPercent integer in [0, 100]
   * @returns {{ x: number, y: number, side: "on" | "off" }}
   */
  toWorld(clientX, clientY, splitPercent) {
    const rect = this.canvas.getBoundingClientRect();
    const dprX = rect.width ? this.canvas.width / rect.width : 1;
    const dprY = rect.height ? this.canvas.height / rect.height : 1;
    const px = (clientX - rect.left) * dprX;
    const py = (clientY - rect.top) * dprY;
    const splitPx = splitPixel(this.canvas.width, splitPercent);
    return {
      x: (px - this.transform.offsetX) / this.transform.scale,
      y: (py - this.transform.offsetY) / this.transform.scale,
      side: px < splitPx ? "on" : "off",
    };
  }

  /**
   * @param {Simulation} simOn
   * @param {Simulation} simOff
   * @param {number} splitPercent integer in [0, 100]
   * @param {SplitDrawOptions} opts
   */
  draw(simOn, simOff, splitPercent, opts) {
    const { ctx, canvas, worldW, worldH, palette, transform } = this;
    const w = canvas.width;
    const h = canvas.height;
    const splitPx = splitPixel(w, splitPercent);

    // Keep both trails synchronized even when one half is fully clipped out
    // at divider 0 or 100, so moving the divider immediately shows its trail.
    recordTrail(this.trailOn, simOn, opts.focusOn);
    recordTrail(this.trailOff, simOff, opts.focusOff);

    if (splitPx <= 0) {
      drawArenaScene(
        ctx, w, h, worldW, worldH,
        simOff, opts.leaderOff, opts.focusOff, opts.hoverOff ?? null,
        palette, transform, this.trailOff,
      );
    } else if (splitPx >= w) {
      drawArenaScene(
        ctx, w, h, worldW, worldH,
        simOn, opts.leaderOn, opts.focusOn, opts.hoverOn ?? null,
        palette, transform, this.trailOn,
      );
    } else {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.beginPath();
      ctx.rect(0, 0, splitPx, h);
      ctx.clip();
      drawArenaScene(
        ctx, w, h, worldW, worldH,
        simOn, opts.leaderOn, opts.focusOn, opts.hoverOn ?? null,
        palette, transform, this.trailOn,
      );
      ctx.restore();

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.beginPath();
      ctx.rect(splitPx, 0, w - splitPx, h);
      ctx.clip();
      drawArenaScene(
        ctx, w, h, worldW, worldH,
        simOff, opts.leaderOff, opts.focusOff, opts.hoverOff ?? null,
        palette, transform, this.trailOff,
      );
      ctx.restore();
    }

    this.drawCount += 1;
    this.canvas.dataset.draws = String(this.drawCount);
  }
}
