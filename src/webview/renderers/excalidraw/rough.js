'use strict';
// The hand-drawn strokes: rough.js with the options Excalidraw gives it (seeded, so a scene looks as it did in the editor), and the
// freehand outline from perfect-freehand. Returns SVG path elements.
// The bundled build: the `bin` one uses imports without extensions, which Node (the unit tests) cannot load.
const roughjs = require('roughjs/bundled/rough.cjs.js');
const { getStroke } = require('perfect-freehand');
const { colour, tag, round } = require('../drawio/paint');
const { finite } = require('./scene');

const generator = roughjs.generator();
const INK = '#1e1e1e';
const HOLLOW = '#ffffff';
const transparent = (c) => !c || c === 'transparent';
/**
 * Rough draws each hatch line, and walks the shape one pixel at a time (whatever the gap), looking at its corners as it goes. So one
 * shape gets at most MAX_HATCH_LINES, and a scene shares SCENE_HATCH_LINES lines and HATCH_WORK of pixels times corners; a shape past
 * that is filled solid.
 */
const MAX_HATCH_LINES = 2000;
const SCENE_HATCH_LINES = 60000;
const HATCH_WORK = 2e7;
const CORNERS = 4;
const MIN_HATCH_LINES = 8;
const FILLS = ['solid', 'hachure', 'cross-hatch', 'zigzag'];

function options(el) {
  const solid = el.strokeStyle !== 'dashed' && el.strokeStyle !== 'dotted';
  const width = Math.max(0, el.strokeWidth);
  const size = Math.max(Math.abs(el.width), Math.abs(el.height));
  const small = size < 50 || (size < 100 && el.type === 'ellipse');
  const dash = el.strokeStyle === 'dashed' ? [8, 8 + width] : [1.5, 6 + width];
  return {
    seed: el.seed,
    strokeLineDash: solid ? undefined : dash,
    disableMultiStroke: !solid,
    strokeWidth: solid ? width : width + 0.5,
    fillWeight: width / 2,
    hachureGap: Math.max(width * 4, el.extent / el.hatchLines, 1),
    roughness: small ? Math.min(el.roughness, 0.5) : el.roughness,
    stroke: colour(el.strokeColor, INK),
    preserveVertices: el.roughness < 2,
    fill: transparent(el.backgroundColor) ? undefined : colour(el.backgroundColor, undefined),
    fillStyle: FILLS.includes(el.fillStyle) ? el.fillStyle : 'hachure',
  };
}

/** The longer side of what the shape covers: its points where it has them (width and height need not match them), else its box. */
function extentOf(el) {
  let [minX, minY, maxX, maxY] = [0, 0, Math.abs(el.width), Math.abs(el.height)];
  for (const [x, y] of el.points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return Math.max(maxX - minX, maxY - minY);
}

/** Share the scene's hatch lines out to its filled shapes (`el.hatchLines`, `el.extent`). O(elements + points). */
function planHatching(elements) {
  let lines = SCENE_HATCH_LINES;
  let work = HATCH_WORK;
  for (const el of elements) {
    el.extent = extentOf(el);
    el.hatchLines = MAX_HATCH_LINES;
    if (transparent(el.backgroundColor) || el.fillStyle === 'solid') continue;
    const passes = el.fillStyle === 'cross-hatch' ? 2 : 1;
    const cost = el.extent * Math.max(CORNERS, el.points.length) * passes;
    const wanted = Math.min(MAX_HATCH_LINES, Math.ceil(el.extent / Math.max(el.strokeWidth * 4, 1)));
    if (cost > work || lines < Math.min(wanted, MIN_HATCH_LINES)) el.fillStyle = 'solid';
    else {
      el.hatchLines = Math.max(1, Math.min(wanted, lines));
      lines -= el.hatchLines * passes;
      work -= cost;
    }
  }
}

/** The SVG of a rough drawable. */
const PATH_COMMAND = Object.freeze({ move: 'M', bcurveTo: 'C', lineTo: 'L' });
const two = (v) => Math.round(v * 100) / 100;

/** `generator.opsToPath(set, 2)` rounding by arithmetic instead of through a string per number, which was a third of a large scene's time. O(ops). */
function pathData(set) {
  let d = '';
  for (const { op, data } of set.ops) {
    if (op === 'bcurveTo') d += `C${two(data[0])} ${two(data[1])}, ${two(data[2])} ${two(data[3])}, ${two(data[4])} ${two(data[5])} `;
    else d += `${PATH_COMMAND[op]}${two(data[0])} ${two(data[1])} `;
  }
  return d.trim();
}

function toSvg(drawable) {
  const o = drawable.options;
  return drawable.sets.map((set) => {
    const d = pathData(set);
    if (set.type === 'fillPath') return tag('path', { d, fill: o.fill, stroke: 'none', 'fill-rule': 'evenodd' });
    if (set.type === 'fillSketch') return tag('path', { d, fill: 'none', stroke: o.fill, 'stroke-width': o.fillWeight });
    return tag('path', { d, fill: 'none', stroke: o.stroke, 'stroke-width': o.strokeWidth, 'stroke-dasharray': o.strokeLineDash && o.strokeLineDash.join(' ') });
  }).join('');
}

/** The corner radius of a side of length `side` (adaptive 32 px, or a quarter for the older proportional kind). */
function radius(el, side) {
  if (!el.roundness) return 0;
  if (el.roundness.type === 3) {
    const fixed = finite(el.roundness.value, 32);
    return side <= fixed / 0.25 ? side * 0.25 : fixed;
  }
  return side * 0.25;
}

function rectangle(el) {
  const { width: w, height: h } = el;
  if (!el.roundness) return toSvg(generator.rectangle(0, 0, w, h, options(el)));
  const r = radius(el, Math.min(Math.abs(w), Math.abs(h)));
  const d = `M ${r} 0 L ${w - r} 0 Q ${w} 0, ${w} ${r} L ${w} ${h - r} Q ${w} ${h}, ${w - r} ${h} L ${r} ${h} Q 0 ${h}, 0 ${h - r} L 0 ${r} Q 0 0, ${r} 0`;
  return toSvg(generator.path(d, { ...options(el), preserveVertices: true }));
}

function diamond(el) {
  const { width: w, height: h } = el;
  const [top, right, bottom, left] = [[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]];
  if (!el.roundness) return toSvg(generator.polygon([top, right, bottom, left], options(el)));
  const v = radius(el, Math.abs(top[0] - left[0]));
  const r = radius(el, Math.abs(right[1] - top[1]));
  const corner = ([x, y]) => `${x} ${y}, ${x} ${y}`;
  const d = [
    `M ${top[0] + v} ${top[1] + r}`,
    `L ${right[0] - v} ${right[1] - r} C ${corner(right)}, ${right[0] - v} ${right[1] + r}`,
    `L ${bottom[0] + v} ${bottom[1] - r} C ${corner(bottom)}, ${bottom[0] - v} ${bottom[1] - r}`,
    `L ${left[0] + v} ${left[1] + r} C ${corner(left)}, ${left[0] + v} ${left[1] - r}`,
    `L ${top[0] - v} ${top[1] + r} C ${corner(top)}, ${top[0] + v} ${top[1] + r}`,
  ].join(' ');
  return toSvg(generator.path(d, { ...options(el), preserveVertices: true }));
}

const ellipse = (el) => toSvg(generator.ellipse(el.width / 2, el.height / 2, el.width, el.height, { ...options(el), curveFitting: 1 }));

/** A line whose ends meet is a closed shape (and can be filled). */
const closes = (pts) => pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= 8;

/** A line or the shaft of an arrow. */
function linear(el) {
  const pts = el.points.length ? el.points : [[0, 0], [el.width, el.height]];
  const opts = options(el);
  if (el.type === 'arrow' || !closes(pts)) opts.fill = undefined;
  if (el.roundness && !el.elbowed) return toSvg(generator.curve(pts, opts));
  return toSvg(opts.fill ? generator.polygon(pts, opts) : generator.linearPath(pts, opts));
}

const HEADS = Object.freeze({
  arrow: { size: 25, angle: 20 }, bar: { size: 15, angle: 90 }, dot: { size: 15 }, circle: { size: 15 }, circle_outline: { size: 15 },
  triangle: { size: 15, angle: 25 }, triangle_outline: { size: 15, angle: 25 }, diamond: { size: 12, angle: 25 }, diamond_outline: { size: 12, angle: 25 },
  crowfoot_one: { size: 25, angle: 20 }, crowfoot_many: { size: 25, angle: 20 }, crowfoot_one_or_many: { size: 25, angle: 20 },
});

/** The arrow head `type` at `tip`, the line arriving from `from`. */
function arrowhead(el, type, tip, from) {
  const head = Object.prototype.hasOwnProperty.call(HEADS, type) ? HEADS[type] : undefined;
  const length = Math.hypot(tip[0] - from[0], tip[1] - from[1]);
  if (!head || !length) return '';
  const size = Math.min(head.size, length * (type === 'arrow' || type.startsWith('crowfoot') ? 1 : 0.5));
  const ux = (tip[0] - from[0]) / length;
  const uy = (tip[1] - from[1]) / length;
  const back = [tip[0] - ux * size, tip[1] - uy * size];
  const turn = (p, deg) => {
    const a = (deg * Math.PI) / 180;
    const dx = p[0] - tip[0];
    const dy = p[1] - tip[1];
    return [tip[0] + dx * Math.cos(a) - dy * Math.sin(a), tip[1] + dx * Math.sin(a) + dy * Math.cos(a)];
  };
  const opts = { ...options({ ...el, type: 'line', strokeStyle: 'solid', backgroundColor: 'transparent' }), roughness: Math.min(1, el.roughness) };
  const filled = { ...opts, fill: opts.stroke, fillStyle: 'solid' };
  const hollow = { ...opts, fill: HOLLOW, fillStyle: 'solid' };
  const line = (a, b) => toSvg(generator.line(a[0], a[1], b[0], b[1], opts));
  if (type === 'bar') return line(turn(back, 90), turn(back, -90));
  if (type === 'dot' || type === 'circle' || type === 'circle_outline') {
    const d = size * 0.8;
    return toSvg(generator.circle(tip[0] - (ux * d) / 2, tip[1] - (uy * d) / 2, d, type === 'circle_outline' ? hollow : filled));
  }
  const wings = [turn(back, head.angle), turn(back, -head.angle)];
  if (type === 'arrow') return line(wings[0], tip) + line(wings[1], tip);
  if (type.startsWith('crowfoot')) {
    const ahead = [tip[0] + ux * size, tip[1] + uy * size];
    const many = line(back, turn(ahead, head.angle)) + line(back, turn(ahead, -head.angle));
    const one = line(wings[0], wings[1]);
    if (type === 'crowfoot_one') return one;
    return type === 'crowfoot_many' ? many : many + one;
  }
  const style = type.endsWith('_outline') ? hollow : filled;
  if (type.startsWith('triangle')) return toSvg(generator.polygon([tip, wings[0], wings[1]], style));
  const far = [tip[0] - ux * size * 2, tip[1] - uy * size * 2];
  return toSvg(generator.polygon([tip, wings[0], far, wings[1]], style));
}

function arrow(el) {
  const pts = el.points.length > 1 ? el.points : [[0, 0], [el.width, el.height]];
  const end = el.endArrowhead === undefined ? 'arrow' : el.endArrowhead;
  const start = el.startArrowhead ? arrowhead(el, el.startArrowhead, pts[0], pts[1]) : '';
  return linear({ ...el, points: pts }) + start + (end ? arrowhead(el, end, pts[pts.length - 1], pts[pts.length - 2]) : '');
}

/** The outline of a freehand stroke as a smooth closed path. */
function freedraw(el) {
  const pts = el.points.length ? el.points : [[0, 0]];
  const simulate = el.simulatePressure !== false;
  const pressures = Array.isArray(el.pressures) ? el.pressures : [];
  const input = simulate ? pts : pts.map(([x, y], i) => [x, y, finite(pressures[i], 0.5)]);
  const stroke = getStroke(input, {
    size: Math.max(0, el.strokeWidth) * 4.25, thinning: 0.6, smoothing: 0.5, streamline: 0.5, simulatePressure: simulate, last: true, easing: (t) => Math.sin((t * Math.PI) / 2),
  });
  const at = (p) => `${round(p[0])},${round(p[1])}`;
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const d = stroke.length ? `M${at(stroke[0])} Q${stroke.map((p, i) => `${at(p)} ${at(mid(p, stroke[(i + 1) % stroke.length]))}`).join(' ')} Z` : '';
  const background = closes(pts) && !transparent(el.backgroundColor) ? toSvg(generator.polygon(pts, { ...options(el), stroke: 'none' })) : '';
  return background + tag('path', { d, fill: colour(el.strokeColor, INK), stroke: 'none' });
}

module.exports = { rectangle, diamond, ellipse, linear, arrow, freedraw, radius, planHatching };
