'use strict';
// The route and the ends of an edge: fixed or floating connection points, waypoints, orthogonal legs, arrow heads. Pure.
const { number } = require('./model');
const { round } = require('./paint');
const { shapeName } = require('./shapes');

const centre = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

/** Where the line from the centre of `box` towards `to` crosses its border (ellipse, rhombus or rectangle). */
function perimeter(cell, to) {
  const b = cell.box;
  const c = centre(b);
  const dx = to.x - c.x;
  const dy = to.y - c.y;
  if (!dx && !dy) return c;
  const hw = b.width / 2 || 1;
  const hh = b.height / 2 || 1;
  const { name } = shapeName(cell);
  let k;
  if (name === 'ellipse' || name === 'doubleEllipse' || name === 'sumEllipse' || name === 'orEllipse') k = 1 / Math.hypot(dx / hw, dy / hh);
  else if (name === 'rhombus') k = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else k = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  return { x: c.x + dx * k, y: c.y + dy * k };
}

/** The connection point the style fixes (`exitX`, `exitY`, `exitDx`, `exitDy`; `entry...`), or undefined. */
function fixedPoint(style, prefix, cell) {
  if (!cell || !cell.box || style[`${prefix}X`] === undefined || style[`${prefix}Y`] === undefined) return undefined;
  const b = cell.box;
  return {
    x: b.x + number(style[`${prefix}X`]) * b.width + number(style[`${prefix}Dx`]),
    y: b.y + number(style[`${prefix}Y`]) * b.height + number(style[`${prefix}Dy`]),
  };
}

/** Whether the side of `box` nearest to `point` is a left or right one (the line leaves it horizontally). */
function leavesSideways(point, box) {
  const dx = Math.min(Math.abs(point.x - box.x), Math.abs(point.x - box.x - box.width)) / (box.width || 1);
  const dy = Math.min(Math.abs(point.y - box.y), Math.abs(point.y - box.y - box.height)) / (box.height || 1);
  return dx <= dy;
}

const ORTHOGONAL = /orthogonal|elbow|entityRelation|segment/;

/** The corner points between `a` and `b` so every leg is horizontal or vertical; `sideways` says how each end leaves its cell. */
function corners(a, b, fromSideways, toSideways) {
  if (Math.abs(a.x - b.x) < 1 || Math.abs(a.y - b.y) < 1) return [];
  if (fromSideways && toSideways) return [{ x: (a.x + b.x) / 2, y: a.y }, { x: (a.x + b.x) / 2, y: b.y }];
  if (!fromSideways && !toSideways) return [{ x: a.x, y: (a.y + b.y) / 2 }, { x: b.x, y: (a.y + b.y) / 2 }];
  return fromSideways ? [{ x: b.x, y: a.y }] : [{ x: a.x, y: b.y }];
}

function orthogonal(path, start, end, source, target) {
  const sideways = (point, cell, next) => (cell && cell.box ? leavesSideways(point, cell.box) : Math.abs(next.x - point.x) >= Math.abs(next.y - point.y));
  const out = [path[0]];
  for (let i = 1; i < path.length; i += 1) {
    const a = path[i - 1];
    const b = path[i];
    const from = i === 1 ? sideways(start, source, b) : Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
    const to = i === path.length - 1 ? sideways(end, target, a) : from;
    out.push(...corners(a, b, from, to), b);
  }
  return out;
}

/**
 * The points of an edge, from its source to its target. Without a fixed connection point the end floats to the border facing the next
 * point; for orthogonal styles the legs are horizontal and vertical. Undefined when an end has no position at all.
 */
function route(edge, byId, origin) {
  const g = edge.geometry || {};
  const shift = (p) => ({ x: p.x + origin.x, y: p.y + origin.y });
  const source = byId.get(edge.sourceId);
  const target = byId.get(edge.targetId);
  const isOrtho = ORTHOGONAL.test(edge.style.edgeStyle || '') || edge.names.some((n) => ORTHOGONAL.test(n));
  const waypoints = (g.waypoints || []).map(shift);
  const endOf = (cell, point) => (cell && cell.box ? centre(cell.box) : point && shift(point));
  const from = endOf(source, g.sourcePoint);
  const to = endOf(target, g.targetPoint);
  if (!from || !to) return undefined;
  const floating = (cell, fixed, towards, fallback) => fixed || (cell && cell.box ? perimeter(cell, towards) : fallback);
  const exit = fixedPoint(edge.style, 'exit', source);
  const entry = fixedPoint(edge.style, 'entry', target);
  // An orthogonal line leaves a floating end along the axis of its first bend, so aim the border at that bend and not at the far centre.
  const aim = (own, other, box) => {
    if (!isOrtho || waypoints.length || !box) return other;
    return Math.abs(other.x - own.x) >= Math.abs(other.y - own.y) ? { x: other.x, y: own.y } : { x: own.x, y: other.y };
  };
  const start = floating(source, exit, waypoints[0] || aim(from, to, source && source.box), from);
  const end = floating(target, entry, waypoints[waypoints.length - 1] || aim(to, from, target && target.box), to);
  const path = [start, ...waypoints, end];
  return isOrtho ? orthogonal(path, start, end, source, target) : path;
}

const measured = new WeakMap();

/** The length of the polyline up to each of its points, computed once per path (an edge can hold many labels). */
function lengthsOf(points) {
  if (!measured.has(points)) {
    const upTo = [0];
    for (let i = 1; i < points.length; i += 1) upTo.push(upTo[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
    measured.set(points, upTo);
  }
  return measured.get(points);
}

/** The point at fraction `at` (0 to 1) of the polyline's length and the direction of that leg. O(log points) after the first call. */
function alongPath(points, at) {
  if (points.length < 2) return { ...points[0], angle: 0 };
  const upTo = lengthsOf(points);
  const goal = upTo[upTo.length - 1] * Math.min(1, Math.max(0, at));
  let low = 1;
  let high = points.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (upTo[middle] < goal) low = middle + 1;
    else high = middle;
  }
  const a = points[low - 1];
  const b = points[low];
  const leg = upTo[low] - upTo[low - 1];
  const k = leg ? (goal - upTo[low - 1]) / leg : 0;
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, angle: Math.atan2(b.y - a.y, b.x - a.x) };
}

/** The path of a polyline: straight, with rounded corners, or a smooth curve through the middles. */
function pathData(points, { rounded, curved }) {
  const at = (p) => `${round(p.x)},${round(p.y)}`;
  if (points.length < 3 || (!rounded && !curved)) return `M${points.map(at).join(' L')}`;
  let d = `M${at(points[0])}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]];
    if (curved) {
      const next = i === points.length - 2 ? c : { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2 };
      d += ` Q${at(b)} ${at(next)}`;
      continue;
    }
    const towards = (p, q, r) => {
      const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const k = Math.min(r, len / 2) / len;
      return { x: q.x + (p.x - q.x) * k, y: q.y + (p.y - q.y) * k };
    };
    d += ` L${at(towards(a, b, 10))} Q${at(b)} ${at(towards(c, b, 10))}`;
  }
  return curved ? d : `${d} L${at(points[points.length - 1])}`;
}

/** An arrow head of `type` whose tip is `tip`, pointing along `angle`: `{ d, filled, back }` (`back`: how much the line is shortened). */
function arrow(type, tip, angle, size, filled) {
  const at = (dist, side) => `${round(tip.x - dist * Math.cos(angle) + side * Math.sin(angle))},${round(tip.y - dist * Math.sin(angle) - side * Math.cos(angle))}`;
  const s = size + 2;
  const bar = (dist) => `M${at(dist, s / 2)} L${at(dist, -s / 2)}`;
  const circle = (dist) => {
    const r = s / 2;
    return `M${at(dist - r, 0)} A${r},${r} 0 1 1 ${at(dist + r, 0)} A${r},${r} 0 1 1 ${at(dist - r, 0)} Z`;
  };
  const crow = `M${at(s, 0)} L${at(0, s / 2)} M${at(s, 0)} L${at(0, -s / 2)} M${at(s, 0)} L${at(0, 0)}`;
  const heads = {
    classic: () => ({ d: `M${at(0, 0)} L${at(s, s / 2)} L${at(s * 0.7, 0)} L${at(s, -s / 2)} Z`, filled, back: s * 0.7 }),
    classicThin: () => ({ d: `M${at(0, 0)} L${at(s, s / 3)} L${at(s * 0.7, 0)} L${at(s, -s / 3)} Z`, filled, back: s * 0.7 }),
    block: () => ({ d: `M${at(0, 0)} L${at(s, s / 2)} L${at(s, -s / 2)} Z`, filled, back: s }),
    blockThin: () => ({ d: `M${at(0, 0)} L${at(s, s / 3)} L${at(s, -s / 3)} Z`, filled, back: s }),
    open: () => ({ d: `M${at(s, s / 2)} L${at(0, 0)} L${at(s, -s / 2)}`, filled: false, open: true, back: 0 }),
    openThin: () => ({ d: `M${at(s, s / 3)} L${at(0, 0)} L${at(s, -s / 3)}`, filled: false, open: true, back: 0 }),
    oval: () => ({ d: circle(s / 2), filled, back: s / 2 }),
    diamond: () => ({ d: `M${at(0, 0)} L${at(s, s / 2)} L${at(2 * s, 0)} L${at(s, -s / 2)} Z`, filled, back: 2 * s }),
    diamondThin: () => ({ d: `M${at(0, 0)} L${at(s, s / 3)} L${at(2 * s, 0)} L${at(s, -s / 3)} Z`, filled, back: 2 * s }),
    ERone: () => ({ d: bar(s), open: true, back: 0 }),
    ERmandOne: () => ({ d: `${bar(s * 0.6)} ${bar(s * 1.2)}`, open: true, back: 0 }),
    ERmany: () => ({ d: crow, open: true, back: 0 }),
    ERoneToMany: () => ({ d: `${crow} ${bar(s * 1.4)}`, open: true, back: 0 }),
    ERzeroToOne: () => ({ d: `${bar(s * 0.6)} ${circle(s * 1.6)}`, open: true, back: 0 }),
    ERzeroToMany: () => ({ d: `${crow} ${circle(s * 1.6)}`, open: true, back: 0 }),
    cross: () => ({ d: `M${at(s, s / 2)} L${at(0, -s / 2)} M${at(s, -s / 2)} L${at(0, s / 2)}`, open: true, back: 0 }),
    dash: () => ({ d: `M${at(s / 2, s / 2)} L${at(s / 2, -s / 2)}`, open: true, back: 0 }),
  };
  return Object.prototype.hasOwnProperty.call(heads, type) ? heads[type]() : undefined;
}

module.exports = { route, alongPath, pathData, arrow, perimeter };
