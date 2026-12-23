// Draws an arena onto a 2D canvas context. Read-only: it never touches the
// simulation's state, so watching a run cannot change how it turns out.
// Batched paths (no shadowBlur or per-frame gradients) keep frame time low
// even when two ponds draw into one split canvas at 4x CPU slowdown.

import { nearestIndex } from "../src/agent.js";
import { fitWorld } from "./logic.js";

/** @typedef {import("../src/simulation.js").Simulation} Simulation */
/** @typedef {import("../src/agent.js").Agent} Agent */

/**
 * @typedef {object} ArenaPalette
 * @property {string} bg
 * @property {string} grid
 * @property {string} border
 * @property {string} food
 * @property {string} foodHalo
 * @property {string} hazard
 * @property {string} hazardHalo
 * @property {string} hazardCore
 * @property {string} agent
 * @property {string} leader
 * @property {string} dead
 * @property {string} vision
 * @property {string} trail
 * @property {string} foodSight
 * @property {string} hazardSight
 * @property {string} hover
 */

/**
 * @typedef {object} TrailState
 * @property {[number, number][]} points
 * @property {number} owner
 * @property {number} generation
 */

/**
 * @typedef {object} WorldTransform
 * @property {number} scale
 * @property {number} offsetX
 * @property {number} offsetY
 */

/** @type {Readonly<ArenaPalette>} */
export const POND_PALETTE = Object.freeze({
  bg: "#04161A",
  grid: "#0C272D",
  border: "#1A3C42",
  food: "#C8F169",
  foodHalo: "rgba(200, 241, 105, 0.2)",
  hazard: "#FF7A66",
  hazardHalo: "rgba(255, 122, 102, 0.16)",
  hazardCore: "rgba(4, 22, 26, 0.45)",
  agent: "#E9F2EC",
  leader: "#C8F169",
  dead: "#2B464A",
  vision: "rgba(233, 242, 236, 0.24)",
  trail: "rgba(233, 242, 236, 0.28)",
  foodSight: "rgba(200, 241, 105, 0.72)",
  hazardSight: "rgba(255, 122, 102, 0.72)",
  hover: "rgba(233, 242, 236, 0.8)",
});

const TRAIL_LIMIT = 80;

/** @returns {TrailState} */
export function createTrailState() {
  return { points: [], owner: -1, generation: -1 };
}

/** @param {TrailState} trail */
export function clearTrail(trail) {
  trail.points.length = 0;
  trail.owner = -1;
  trail.generation = -1;
}

/**
 * Record the followed agent's current position into `trail` (idempotent per
 * position, O(1)). Called for both halves of SplitView even when one half is
 * clipped out at divider 0 or 100 so sliding the divider reveals its full trail.
 * @param {TrailState} trail
 * @param {Simulation} sim
 * @param {number} focus
 */
export function recordTrail(trail, sim, focus) {
  const focused = focus >= 0 ? sim.agents[focus] : undefined;
  if (!focused) return;
  if (trail.owner !== focus || trail.generation !== sim.generation) {
    trail.points.length = 0;
    trail.owner = focus;
    trail.generation = sim.generation;
  }
  const last = trail.points[trail.points.length - 1];
  if (!last || last[0] !== focused.x || last[1] !== focused.y) {
    trail.points.push([focused.x, focused.y]);
    if (trail.points.length > TRAIL_LIMIT) trail.points.shift();
  }
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {Agent} a
 * @param {string} color
 * @param {number} alpha
 * @param {number} r
 */
function drawAgent(ctx, a, color, alpha, r) {
  const { x, y, hx, hy } = a;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x + hx * r * 1.7, y + hy * r * 1.7);
  ctx.lineTo(x - hx * r + hy * r * 0.9, y - hy * r - hx * r * 0.9);
  ctx.lineTo(x - hx * r * 0.45, y - hy * r * 0.45);
  ctx.lineTo(x - hx * r - hy * r * 0.9, y - hy * r + hx * r * 0.9);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
}

/**
 * Draw one simulation into `ctx` using `palette` and `transform`.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} canvasW
 * @param {number} canvasH
 * @param {number} worldW
 * @param {number} worldH
 * @param {Simulation} sim
 * @param {number} leader
 * @param {number} focus
 * @param {number | null} hover
 * @param {Readonly<ArenaPalette>} palette
 * @param {WorldTransform} transform
 * @param {TrailState} trail
 */
export function drawArenaScene(
  ctx,
  canvasW,
  canvasH,
  worldW,
  worldH,
  sim,
  leader,
  focus,
  hover,
  palette,
  transform,
  trail,
) {
  const { scale, offsetX, offsetY } = transform;
  const cfg = sim.cfg;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, canvasW, canvasH);

  ctx.setTransform(scale, 0, 0, scale, offsetX, offsetY);

  // Grid inside the world bounds.
  ctx.strokeStyle = palette.grid;
  ctx.lineWidth = 1 / scale;
  ctx.beginPath();
  for (let x = 60; x < worldW; x += 60) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, worldH);
  }
  for (let y = 60; y < worldH; y += 60) {
    ctx.moveTo(0, y);
    ctx.lineTo(worldW, y);
  }
  ctx.stroke();

  // Subtle world boundary when the canvas is wider or taller than 16:10.
  if (offsetX > 1 || offsetY > 1) {
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 1 / scale;
    ctx.strokeRect(0, 0, worldW, worldH);
  }

  const world = sim.world;
  if (!world) return;

  // Hazards: batched outer danger zone, core, and center cutout.
  const hLen = world.hazardX.length;
  if (hLen > 0) {
    const rHalo = cfg.hazard_radius * 2.1;
    const rCore = cfg.hazard_radius;
    const rInner = cfg.hazard_radius * 0.44;

    ctx.fillStyle = palette.hazardHalo;
    ctx.beginPath();
    for (let i = 0; i < hLen; i++) {
      const x = world.hazardX[i];
      const y = world.hazardY[i];
      ctx.moveTo(x + rHalo, y);
      ctx.arc(x, y, rHalo, 0, Math.PI * 2);
    }
    ctx.fill();

    ctx.fillStyle = palette.hazard;
    ctx.beginPath();
    for (let i = 0; i < hLen; i++) {
      const x = world.hazardX[i];
      const y = world.hazardY[i];
      ctx.moveTo(x + rCore, y);
      ctx.arc(x, y, rCore, 0, Math.PI * 2);
    }
    ctx.fill();

    ctx.fillStyle = palette.hazardCore;
    ctx.beginPath();
    for (let i = 0; i < hLen; i++) {
      const x = world.hazardX[i];
      const y = world.hazardY[i];
      ctx.moveTo(x + rInner, y);
      ctx.arc(x, y, rInner, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  // Food: batched soft halo and bright lime core.
  const fLen = world.foodX.length;
  if (fLen > 0) {
    const fHalo = cfg.food_radius * 2.1;
    const fCore = cfg.food_radius;

    ctx.fillStyle = palette.foodHalo;
    ctx.beginPath();
    for (let i = 0; i < fLen; i++) {
      const x = world.foodX[i];
      const y = world.foodY[i];
      ctx.moveTo(x + fHalo, y);
      ctx.arc(x, y, fHalo, 0, Math.PI * 2);
    }
    ctx.fill();

    ctx.fillStyle = palette.food;
    ctx.beginPath();
    for (let i = 0; i < fLen; i++) {
      const x = world.foodX[i];
      const y = world.foodY[i];
      ctx.moveTo(x + fCore, y);
      ctx.arc(x, y, fCore, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  // Trail, vision radius, and sight lines for the followed agent.
  const focused = focus >= 0 ? sim.agents[focus] : undefined;
  if (focused) {
    recordTrail(trail, sim, focus);
    if (trail.points.length > 1) {
      ctx.strokeStyle = palette.trail;
      ctx.lineWidth = 1.75 / scale;
      ctx.beginPath();
      ctx.moveTo(trail.points[0][0], trail.points[0][1]);
      for (let i = 1; i < trail.points.length; i++) {
        ctx.lineTo(trail.points[i][0], trail.points[i][1]);
      }
      ctx.stroke();
    }
    if (focused.alive) {
      ctx.strokeStyle = palette.vision;
      ctx.lineWidth = 1 / scale;
      ctx.beginPath();
      ctx.arc(focused.x, focused.y, cfg.vision, 0, Math.PI * 2);
      ctx.stroke();

      const f = nearestIndex(world.foodX, world.foodY, focused.x, focused.y, cfg.vision);
      if (f >= 0) {
        ctx.strokeStyle = palette.foodSight;
        ctx.lineWidth = 1.25 / scale;
        ctx.beginPath();
        ctx.moveTo(focused.x, focused.y);
        ctx.lineTo(world.foodX[f], world.foodY[f]);
        ctx.stroke();
      }
      const h = nearestIndex(world.hazardX, world.hazardY, focused.x, focused.y, cfg.vision);
      if (h >= 0) {
        ctx.strokeStyle = palette.hazardSight;
        ctx.lineWidth = 1.25 / scale;
        ctx.beginPath();
        ctx.moveTo(focused.x, focused.y);
        ctx.lineTo(world.hazardX[h], world.hazardY[h]);
        ctx.stroke();
      }
    }
  }

  // Dead agents in one batched path.
  ctx.fillStyle = palette.dead;
  ctx.beginPath();
  for (let i = 0; i < sim.agents.length; i++) {
    const a = sim.agents[i];
    if (a.alive) continue;
    ctx.moveTo(a.x + 2.5, a.y);
    ctx.arc(a.x, a.y, 2.5, 0, Math.PI * 2);
  }
  ctx.fill();

  // Living agents.
  for (let i = 0; i < sim.agents.length; i++) {
    const a = sim.agents[i];
    if (!a.alive || i === leader || i === focus) continue;
    drawAgent(ctx, a, palette.agent, 0.4 + 0.6 * (a.energy / cfg.max_energy), cfg.agent_radius);
  }

  // Focused agent and leader last so they are never hidden under the crowd.
  if (focused && focused.alive && focus !== leader) {
    drawAgent(ctx, focused, palette.agent, 1, cfg.agent_radius * 1.2);
    ctx.strokeStyle = palette.agent;
    ctx.lineWidth = 1.5 / scale;
    ctx.beginPath();
    ctx.arc(focused.x, focused.y, cfg.agent_radius * 2.2, 0, Math.PI * 2);
    ctx.stroke();
  }
  const lead = leader >= 0 ? sim.agents[leader] : undefined;
  if (lead && lead.alive) {
    drawAgent(ctx, lead, palette.leader, 1, cfg.agent_radius * 1.25);
  }

  // Hover pick ring.
  const hovered = hover === null ? undefined : sim.agents[hover];
  if (hovered && hover !== focus) {
    ctx.strokeStyle = palette.hover;
    ctx.lineWidth = 1.5 / scale;
    ctx.beginPath();
    ctx.arc(hovered.x, hovered.y, cfg.agent_radius * 2.6, 0, Math.PI * 2);
    ctx.stroke();
  }
}

export class ArenaView {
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
    this.trail = createTrailState();
    /** @type {WorldTransform} */
    this.transform = { scale: 1, offsetX: 0, offsetY: 0 };
    this.drawCount = 0;
    /** @type {(() => void) | null} called after a resize clears the canvas */
    this.onresize = null;
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = this.canvas.clientWidth || this.worldW;
    const cssH = this.canvas.clientHeight || Math.round((cssW * this.worldH) / this.worldW);
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    this.transform = fitWorld(w, h, this.worldW, this.worldH);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.onresize?.();
    }
  }

  /**
   * World coordinates of a pointer event.
   * @param {MouseEvent} event
   * @returns {[number, number]}
   */
  toWorld(event) {
    const rect = this.canvas.getBoundingClientRect();
    const dprX = rect.width ? this.canvas.width / rect.width : 1;
    const dprY = rect.height ? this.canvas.height / rect.height : 1;
    const px = (event.clientX - rect.left) * dprX;
    const py = (event.clientY - rect.top) * dprY;
    return [
      (px - this.transform.offsetX) / this.transform.scale,
      (py - this.transform.offsetY) / this.transform.scale,
    ];
  }

  clearTrail() {
    clearTrail(this.trail);
  }

  /**
   * @param {Simulation} sim
   * @param {number} leader   index of the current leader
   * @param {number} focus    index of the agent being inspected
   * @param {number | null} [hover] index of the agent under the pointer
   */
  draw(sim, leader, focus, hover = null) {
    drawArenaScene(
      this.ctx,
      this.canvas.width,
      this.canvas.height,
      this.worldW,
      this.worldH,
      sim,
      leader,
      focus,
      hover,
      this.palette,
      this.transform,
      this.trail,
    );
    this.drawCount += 1;
    this.canvas.dataset.draws = String(this.drawCount);
  }
}
