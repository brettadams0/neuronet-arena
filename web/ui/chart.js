// Two-line SVG chart: mean food per agent by generation for selection on (lime)
// and selection off (blue), labelled at the ends of the lines, with no legend
// or area fill. Keyboard and pointer inspection show exact generation values.

import { separateLabels, tipPlacement } from "./logic.js";

/**
 * @typedef {object} SplitPoint
 * @property {number} generation
 * @property {number} on
 * @property {number} off
 */

const NS = "http://www.w3.org/2000/svg";
const M = { left: 32, right: 84, top: 14, bottom: 26 };

/**
 * @param {string} tag
 * @param {Record<string, string | number>} [attrs]
 */
function el(tag, attrs = {}) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

/** @param {number} max */
function niceStep(max) {
  const raw = max / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * mag >= raw) return m * mag;
  return 10 * mag;
}

export class SplitChart {
  /** @param {HTMLElement} container */
  constructor(container) {
    this.container = container;
    /** @type {SplitPoint[]} */
    this.data = [];
    /** @type {number | null} */
    this.hover = null;

    this.svg = el("svg", { role: "img", tabindex: 0 });
    this.svg.setAttribute(
      "aria-label",
      "Mean food per agent by generation: selection on in lime, selection off in blue. Use arrow keys to read values.",
    );
    container.append(this.svg);

    this.tip = document.createElement("div");
    this.tip.className = "chart-tip";
    this.tip.hidden = true;
    container.append(this.tip);

    this.svg.addEventListener("pointermove", (e) => {
      if (!this.data.length) return;
      const rect = this.svg.getBoundingClientRect();
      this.hover = this.indexAt(e.clientX - rect.left);
      this.render();
    });
    this.svg.addEventListener("pointerleave", () => {
      if (this.hover === null) return;
      this.hover = null;
      this.render();
    });
    this.svg.addEventListener("keydown", (e) => {
      if (!this.data.length) return;
      const last = this.data.length - 1;
      if (e.key === "ArrowLeft") this.hover = Math.max(0, (this.hover ?? last + 1) - 1);
      else if (e.key === "ArrowRight") this.hover = Math.min(last, (this.hover ?? -1) + 1);
      else if (e.key === "Home") this.hover = 0;
      else if (e.key === "End") this.hover = last;
      else if (e.key === "Escape") this.hover = null;
      else return;
      e.preventDefault();
      this.render();
    });
    this.svg.addEventListener("blur", () => {
      if (this.hover === null) return;
      this.hover = null;
      this.render();
    });
    new ResizeObserver(() => this.render()).observe(container);
  }

  /** @param {SplitPoint[]} points */
  reset(points) {
    this.data = points.slice();
    this.hover = null;
    this.render();
  }

  /** @param {SplitPoint} point */
  push(point) {
    this.data.push(point);
    this.render();
  }

  get width() {
    return this.container.clientWidth || 268;
  }

  get height() {
    return this.container.clientHeight || 168;
  }

  /** @param {number} px */
  indexAt(px) {
    const n = this.data.length;
    if (n === 0) return null;
    if (n === 1) return 0;
    const pw = Math.max(1, this.width - M.left - M.right);
    const t = (px - M.left) / pw;
    return Math.max(0, Math.min(n - 1, Math.round(t * (n - 1))));
  }

  render() {
    const { svg, width: w, height: h } = this;
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.replaceChildren();
    const data = this.data;
    const pw = Math.max(40, w - M.left - M.right);
    const ph = Math.max(40, h - M.top - M.bottom);

    if (data.length === 0) {
      svg.append(el("line", { x1: M.left, x2: M.left + pw, y1: M.top + ph, y2: M.top + ph, class: "chart-grid" }));
      const line1 = el("text", { x: M.left, y: M.top + ph / 2 - 10, class: "chart-empty" });
      line1.textContent = "Plots mean food / agent";
      const line2 = el("text", { x: M.left, y: M.top + ph / 2 + 12, class: "chart-empty" });
      line2.textContent = "on (lime) vs off (blue)";
      svg.append(line1, line2);
      this.tip.hidden = true;
      return;
    }

    const peak = Math.max(4, ...data.map((d) => Math.max(d.on, d.off)));
    const step = niceStep(peak);
    const yMax = Math.ceil(peak / step) * step;
    const n = data.length;
    /** @param {number} i */
    const sx = (i) => (n === 1 ? M.left + pw * 0.15 : M.left + (pw * i) / (n - 1));
    /** @param {number} v */
    const sy = (v) => M.top + ph * (1 - v / yMax);

    // Horizontal gridlines and y-axis labels.
    for (let v = 0; v <= yMax + 1e-9; v += step) {
      const y = sy(v);
      svg.append(el("line", { x1: M.left, x2: M.left + pw, y1: y, y2: y, class: "chart-grid" }));
      const label = el("text", { x: M.left - 6, y: y + 4.5, "text-anchor": "end", class: "chart-axis" });
      label.textContent = String(Math.round(v));
      svg.append(label);
    }

    // X-axis endpoints.
    const first = el("text", { x: M.left, y: h - 6, class: "chart-axis" });
    first.textContent = `g${data[0].generation}`;
    svg.append(first);
    if (n > 1) {
      const lastLabel = el("text", { x: M.left + pw, y: h - 6, "text-anchor": "end", class: "chart-axis" });
      lastLabel.textContent = `g${data[n - 1].generation}`;
      svg.append(lastLabel);
    }

    // Two lines, no fill: selection off first, selection on over it.
    if (n > 1) {
      const ptsOff = data.map((d, i) => `${sx(i).toFixed(1)},${sy(d.off).toFixed(1)}`).join(" ");
      const ptsOn = data.map((d, i) => `${sx(i).toFixed(1)},${sy(d.on).toFixed(1)}`).join(" ");
      svg.append(el("polyline", { points: ptsOff, fill: "none", class: "line-off" }));
      svg.append(el("polyline", { points: ptsOn, fill: "none", class: "line-on" }));
    }

    // End dots and direct end labels.
    const last = data[n - 1];
    const endX = sx(n - 1);
    const yOnRaw = sy(last.on);
    const yOffRaw = sy(last.off);
    svg.append(el("circle", { cx: endX, cy: yOffRaw, r: 3.5, class: "dot-off" }));
    svg.append(el("circle", { cx: endX, cy: yOnRaw, r: 3.5, class: "dot-on" }));

    const [yOnLbl, yOffLbl] = separateLabels(yOnRaw, yOffRaw, 18, M.top + 8, M.top + ph - 4);
    const lblOn = el("text", { x: endX + 7, y: yOnLbl + 4.5, class: "end-label-on" });
    lblOn.textContent = `On ${last.on.toFixed(2)}`;
    const lblOff = el("text", { x: endX + 7, y: yOffLbl + 4.5, class: "end-label-off" });
    lblOff.textContent = `Off ${last.off.toFixed(2)}`;
    svg.append(lblOn, lblOff);

    if (this.hover === null) {
      this.tip.hidden = true;
      return;
    }

    const d = data[this.hover];
    const x = sx(this.hover);
    svg.append(el("line", { x1: x, x2: x, y1: M.top, y2: M.top + ph, class: "chart-crosshair" }));
    svg.append(el("circle", { cx: x, cy: sy(d.off), r: 4.5, class: "dot-off" }));
    svg.append(el("circle", { cx: x, cy: sy(d.on), r: 4.5, class: "dot-on" }));

    const tip = this.tip;
    tip.replaceChildren();
    const head = document.createElement("div");
    head.className = "tip-gen";
    head.textContent = `Gen ${d.generation}`;
    tip.append(head);

    for (const [label, value, cls] of /** @type {const} */ ([
      ["On", d.on.toFixed(2), "tip-on"],
      ["Off", d.off.toFixed(2), "tip-off"],
    ])) {
      const row = document.createElement("div");
      row.className = `tip-row ${cls}`;
      const name = document.createElement("span");
      name.textContent = label;
      const val = document.createElement("b");
      val.textContent = value;
      row.append(name, val);
      tip.append(row);
    }

    tip.hidden = false;
    const top = Math.min(sy(d.on), sy(d.off));
    const bottom = Math.max(sy(d.on), sy(d.off));
    const place = tipPlacement(top, bottom, tip.offsetHeight, h);
    const left = x > w / 2;
    tip.classList.toggle("side-left", place.side && left);
    tip.classList.toggle("side-right", place.side && !left);
    tip.style.left = `${place.side ? x + (left ? -10 : 10) : Math.max(54, Math.min(w - 54, x))}px`;
    tip.style.top = `${place.y}px`;
  }
}
