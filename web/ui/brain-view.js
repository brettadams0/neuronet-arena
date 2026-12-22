// Draws one agent's network with its live activations. Nodes are filled on a
// diverging scale (blue negative, slate zero, lime positive); each edge is
// drawn by the signal it is carrying right now — weight × source activation —
// so the paths that matter light up as the agent reacts.

import { INPUT_LABELS, OUTPUT_LABELS } from "../src/brain.js";

/** @typedef {import("../src/brain.js").Brain} Brain */

const POS = [200, 241, 105]; // #C8F169
const NEG = [127, 168, 255]; // #7FA8FF
const MID = [43, 70, 74];    // #2B464A

/**
 * @param {number} v value in [-1, 1]
 * @param {number} [alpha]
 */
function diverging(v, alpha = 1) {
  const t = Math.max(-1, Math.min(1, v));
  const end = t >= 0 ? POS : NEG;
  const k = Math.abs(t);
  const c = MID.map((m, i) => Math.round(m + (end[i] - m) * k));
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${alpha})`;
}

export class BrainView {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas unavailable");
    this.ctx = ctx;
    this.w = 560;
    this.h = 340;
    this.scale = 1;
    /** @type {(() => void) | null} */
    this.onresize = null;
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = this.canvas.clientWidth || this.w;
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssW * (this.h / this.w) * dpr));
    this.scale = w / this.w;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.onresize?.();
    }
  }

  /**
   * @param {Brain | null} brain
   * @param {readonly number[]} inputs
   */
  draw(brain, inputs) {
    const { ctx, w, h } = this;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!brain) return;

    const acts = brain.activations(inputs);
    const layers = brain.layers;
    const xs = [152, 314, 444];
    const top = 22;
    const bottom = h - 22;
    /** @type {[number, number][][]} */
    const pos = layers.map((n, l) =>
      Array.from({ length: n }, (_, i) => /** @type {[number, number]} */ ([
        xs[l],
        n === 1 ? h / 2 : top + ((bottom - top) * i) / (n - 1),
      ])),
    );
    pos[2] = pos[2].map((p, i) => [p[0], h / 2 + (i - 0.5) * 96]);

    // Edges, weakest first so strong signals draw on top.
    /** @type {[number, number, number, number, number][]} */
    const edges = [];
    let off = 0;
    for (let l = 0; l + 1 < layers.length; l++) {
      const nIn = layers[l];
      const nOut = layers[l + 1];
      for (let j = 0; j < nOut; j++) {
        for (let i = 0; i < nIn; i++) {
          const signal = brain.genome[off + j * nIn + i] * acts[l][i];
          edges.push([l, i, j, signal, Math.abs(signal)]);
        }
      }
      off += nOut * nIn + nOut;
    }
    edges.sort((a, b) => a[4] - b[4]);
    for (const [l, i, j, signal, mag] of edges) {
      const s = Math.min(1, mag / 1.5) ** 2;
      const [x1, y1] = pos[l][i];
      const [x2, y2] = pos[l + 1][j];
      ctx.strokeStyle = diverging(signal >= 0 ? 1 : -1, 0.06 + 0.86 * s);
      ctx.lineWidth = 0.75 + 2.75 * s;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.bezierCurveTo((x1 + x2) / 2, y1, (x1 + x2) / 2, y2, x2, y2);
      ctx.stroke();
    }

    // Nodes.
    for (let l = 0; l < layers.length; l++) {
      const r = l === 1 ? 7 : 8;
      for (let i = 0; i < layers[l]; i++) {
        const [x, y] = pos[l][i];
        ctx.fillStyle = diverging(acts[l][i]);
        ctx.strokeStyle = "#0B2328";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // Labels: 14px IBM Plex Mono, high-contrast muted/text colors.
    ctx.font = "14px 'IBM Plex Mono', ui-monospace, Consolas, monospace";
    ctx.textBaseline = "middle";
    ctx.textAlign = "right";
    ctx.fillStyle = "#9DB5B0";
    INPUT_LABELS.forEach((label, i) => ctx.fillText(label, xs[0] - 16, pos[0][i][1]));

    ctx.textAlign = "left";
    OUTPUT_LABELS.forEach((label, i) => {
      ctx.fillStyle = "#E9F2EC";
      ctx.fillText(label, xs[2] + 16, pos[2][i][1] - 9);
      ctx.fillStyle = "#9DB5B0";
      const v = acts[2][i];
      ctx.fillText((v >= 0 ? "+" : "") + v.toFixed(2), xs[2] + 16, pos[2][i][1] + 10);
    });
  }
}
