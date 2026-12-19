// SVG instruments: the weight dial and the chart recorder strip.
const NS = 'http://www.w3.org/2000/svg';
export function svg(tag, attributes = {}, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

const CX = 195, CY = 222, RIM = 212, DEGREES_PER_KG = 6;

// The face turns under a fixed needle, so one dial covers any weight.
export class Dial {
  shown = null;
  goal = null;

  constructor(root) {
    this.face = svg('g');
    root.replaceChildren(
      svg('circle', { cx: CX, cy: CY, r: RIM, class: 'cream' }), this.face,
      svg('circle', { cx: CX, cy: CY, r: 150, class: 'engraved' }),
      svg('path', { d: `M${CX} 66 L${CX - 5} ${CY} L${CX + 5} ${CY} Z`, class: 'brass' }),
      svg('path', { d: `M${CX - 8} 0 H${CX + 8} L${CX} 17 Z`, class: 'brass' }),
      svg('circle', { cx: CX, cy: CY, r: 13, class: 'brass' }));
  }

  draw(kg) {
    this.shown = kg;
    const parts = [];
    const turn = (value) => `rotate(${(value - kg) * DEGREES_PER_KG} ${CX} ${CY})`;
    for (let tick = Math.max(0, Math.ceil(kg - 14)); tick <= kg + 14; tick++) {
      const major = tick % 5 === 0;
      parts.push(svg('line', { x1: CX, x2: CX, y1: 18, y2: major ? 36 : 29, class: major ? 'tick major' : 'tick', transform: turn(tick) }));
      if (major) parts.push(svg('text', { x: CX, y: 60, class: 'numeral', transform: turn(tick) }, String(tick)));
    }
    if (this.goal && Math.abs(this.goal - kg) <= 14) {
      parts.push(svg('path', { d: `M${CX - 7} 10 H${CX + 7} L${CX} 25 Z`, class: 'goal', transform: turn(this.goal) }));
    }
    this.face.replaceChildren(...parts);
  }

  to(kg) {
    cancelAnimationFrame(this.frame);
    if (this.shown === null || matchMedia('(prefers-reduced-motion: reduce)').matches) { this.draw(kg); return; }
    const from = this.shown;
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, Math.max(0, (now - start) / 450));
      this.draw(from + (kg - from) * (1 - (1 - t) ** 3));
      if (t < 1) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }
}

// A single series on recorder paper, with an optional shaded good area and goal
// line. Calls onPoint with the touched point, or with null when the touch ends.
export function drawChart(root, points, { name, format, area, goal }, onPoint) {
  const W = 350, H = 168, left = 44, right = 336, top = 14, bottom = 138;
  const values = points.map((point) => point.value);
  if (area) {
    // Always keep the nearest edge of the good area in view.
    const last = values.at(-1);
    values.push(Math.abs(last - area[0]) < Math.abs(last - area[1]) ? area[0] : area[1]);
  }
  if (goal) values.push(goal);
  let low = Math.min(...values), high = Math.max(...values);
  const step = [0.5, 1, 2, 5, 10, 20, 50].find((size) => (high - low) / size <= 4) ?? 100;
  low = Math.floor(low / step) * step; high = Math.ceil(high / step) * step;
  if (high - low < 2 * step) { low -= step; high += step; }
  const first = points[0].at, span = points.at(-1).at - first;
  const x = (at) => (span ? left + 8 + ((at - first) / span) * (right - left - 16) : (left + right) / 2);
  const y = (value) => bottom - ((value - low) / (high - low)) * (bottom - top);
  const parts = [svg('rect', { width: W, height: H, rx: 4, class: 'cream' })];
  if (area) {
    const [from, to] = [Math.max(low, area[0]), Math.min(high, area[1])];
    if (to > from) {
      parts.push(svg('rect', { x: left, width: right - left, y: y(to), height: y(from) - y(to), class: 'area' }));
      for (const edge of area) if (edge > low && edge < high) parts.push(svg('line', { x1: left, x2: right, y1: y(edge), y2: y(edge), class: 'area-edge' }));
    }
  }
  for (let column = left; column <= right; column += (right - left) / 12) {
    parts.push(svg('line', { x1: column, x2: column, y1: top, y2: bottom, class: 'grid' }));
  }
  for (let line = low; line <= high + 1e-9; line += step) {
    parts.push(svg('line', { x1: left, x2: right, y1: y(line), y2: y(line), class: 'grid' }));
    parts.push(svg('text', { x: left - 7, y: y(line) + 4, class: 'axis', 'text-anchor': 'end' }, step < 1 ? line.toFixed(1) : String(line)));
  }
  const date = (at) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  if (date(first) === date(points.at(-1).at)) {
    parts.push(svg('text', { x: (left + right) / 2, y: 158, class: 'axis', 'text-anchor': 'middle' }, date(first)));
  } else {
    parts.push(svg('text', { x: left, y: 158, class: 'axis' }, date(first)));
    parts.push(svg('text', { x: right, y: 158, class: 'axis', 'text-anchor': 'end' }, date(points.at(-1).at)));
  }
  parts.push(svg('polyline', { points: points.map((p) => `${x(p.at).toFixed(1)},${y(p.value).toFixed(1)}`).join(' '), class: 'trace' }));
  if (goal) {
    parts.push(svg('line', { x1: left, x2: right, y1: y(goal), y2: y(goal), class: 'goal-line' }));
    parts.push(svg('text', { x: right - 5, y: y(goal) + (y(goal) < top + 20 ? 15 : -5), class: 'axis', 'text-anchor': 'end' }, 'goal'));
  }
  const hair = svg('line', { y1: top, y2: bottom, class: 'hair' });
  const dot = svg('circle', { r: 5, class: 'brass outlined' });
  parts.push(hair, dot);
  root.replaceChildren(...parts);

  const show = (point, touched) => {
    for (const name of ['x1', 'x2']) hair.setAttribute(name, x(point.at));
    hair.style.visibility = touched ? 'visible' : 'hidden';
    dot.setAttribute('cx', x(point.at));
    dot.setAttribute('cy', y(point.value));
    onPoint(touched ? point : null);
  };
  const pick = (event) => {
    const box = root.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * W;
    show(points.reduce((best, point) => (Math.abs(x(point.at) - at) < Math.abs(x(best.at) - at) ? point : best)), true);
  };
  root.onpointerdown = pick;
  root.onpointermove = pick;
  root.onpointerleave = () => show(points.at(-1), false);
  root.setAttribute('aria-label', `${name} chart from ${format(points[0].value)} on ${date(first)} to ${format(points.at(-1).value)} on ${date(points.at(-1).at)}. The history list below has every reading.`);
  show(points.at(-1), false);
}
