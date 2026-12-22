'use strict';
// The outline of a vertex as an SVG path (general, basic, flowchart, UML and BPMN shapes of draw.io's libraries). A shape that is not
// drawn here (cloud-vendor icon sets and other stencil libraries, which draw.io does not license for redistribution) is a rectangle
// with its own colours and its library name as caption. Pure.
const { number } = require('./model');
const { round } = require('./paint');

const P = (points) => `M${points.map(([x, y]) => `${round(x)},${round(y)}`).join(' L')} Z`;
const rect = (x, y, w, h) => P([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);

function roundRect(x, y, w, h, r) {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  return `M${round(x + k)},${round(y)} H${round(x + w - k)} A${k},${k} 0 0 1 ${round(x + w)},${round(y + k)} V${round(y + h - k)} A${k},${k} 0 0 1 ${round(x + w - k)},${round(y + h)} H${round(x + k)} A${k},${k} 0 0 1 ${round(x)},${round(y + h - k)} V${round(y + k)} A${k},${k} 0 0 1 ${round(x + k)},${round(y)} Z`;
}

function ellipse(x, y, w, h) {
  const rx = w / 2;
  const ry = h / 2;
  return `M${round(x)},${round(y + ry)} A${round(rx)},${round(ry)} 0 1 1 ${round(x + w)},${round(y + ry)} A${round(rx)},${round(ry)} 0 1 1 ${round(x)},${round(y + ry)} Z`;
}

const polygon = (sides, x, y, w, h, start = -Math.PI / 2) => P(Array.from({ length: sides }, (_, i) => {
  const a = start + (i * 2 * Math.PI) / sides;
  return [x + w / 2 + (w / 2) * Math.cos(a), y + h / 2 + (h / 2) * Math.sin(a)];
}));

const star = (x, y, w, h) => P(Array.from({ length: 10 }, (_, i) => {
  const a = -Math.PI / 2 + (i * Math.PI) / 5;
  const r = i % 2 ? 0.42 : 1;
  return [x + w / 2 + (w / 2) * r * Math.cos(a), y + h / 2 + (h / 2) * r * Math.sin(a)];
}));

const inset = (style, fallback, limit) => Math.min(limit, number(style.size, fallback) * (style.fixedSize === '1' ? 1 : limit * 2));

function cylinder(x, y, w, h) {
  const r = Math.min(h / 4, 14);
  return {
    d: `M${round(x)},${round(y + r)} A${round(w / 2)},${r} 0 0 1 ${round(x + w)},${round(y + r)} V${round(y + h - r)} A${round(w / 2)},${r} 0 0 1 ${round(x)},${round(y + h - r)} Z`,
    lines: `M${round(x)},${round(y + r)} A${round(w / 2)},${r} 0 0 0 ${round(x + w)},${round(y + r)}`,
  };
}

const cloud = (x, y, w, h) => `M${x + 0.25 * w},${y + 0.25 * h} C${x + 0.05 * w},${y + 0.25 * h} ${x},${y + 0.5 * h} ${x + 0.16 * w},${y + 0.55 * h} C${x},${y + 0.66 * h} ${x + 0.18 * w},${y + 0.9 * h} ${x + 0.31 * w},${y + 0.8 * h} C${x + 0.4 * w},${y + h} ${x + 0.7 * w},${y + h} ${x + 0.8 * w},${y + 0.8 * h} C${x + w},${y + 0.8 * h} ${x + w},${y + 0.6 * h} ${x + 0.88 * w},${y + 0.5 * h} C${x + w},${y + 0.3 * h} ${x + 0.82 * w},${y + 0.1 * h} ${x + 0.63 * w},${y + 0.2 * h} C${x + 0.5 * w},${y + 0.05 * h} ${x + 0.3 * w},${y + 0.05 * h} ${x + 0.25 * w},${y + 0.25 * h} Z`;

const document_ = (x, y, w, h) => `M${round(x)},${round(y)} H${round(x + w)} V${round(y + h * 0.85)} C${round(x + w * 0.75)},${round(y + h * 0.65)} ${round(x + w * 0.5)},${round(y + h * 1.1)} ${round(x)},${round(y + h * 0.9)} Z`;

function actor(x, y, w, h) {
  const head = Math.min(w, h / 3);
  const cx = x + w / 2;
  return {
    d: ellipse(cx - head / 2, y, head, head),
    lines: `M${round(cx)},${round(y + head)} V${round(y + h * 0.66)} M${round(x)},${round(y + h * 0.45)} H${round(x + w)} M${round(cx)},${round(y + h * 0.66)} L${round(x)},${round(y + h)} M${round(cx)},${round(y + h * 0.66)} L${round(x + w)},${round(y + h)}`,
  };
}

function note(x, y, w, h, style) {
  const s = Math.min(number(style.size, 30), w / 2, h / 2);
  return { d: P([[x, y], [x + w - s, y], [x + w, y + s], [x + w, y + h], [x, y + h]]), lines: `M${round(x + w - s)},${round(y)} V${round(y + s)} H${round(x + w)}` };
}

function cube(x, y, w, h, style) {
  const s = Math.min(number(style.size, 20), w / 2, h / 2);
  return { d: P([[x, y], [x + w - s, y], [x + w, y + s], [x + w, y + h], [x + s, y + h], [x, y + h - s]]), lines: `M${round(x)},${round(y)} L${round(x + s)},${round(y + s)} H${round(x + w)} M${round(x + s)},${round(y + s)} V${round(y + h)}` };
}

function folder(x, y, w, h, style) {
  const tw = Math.min(number(style.tabWidth, 60), w);
  const th = Math.min(number(style.tabHeight, 20), h);
  return { d: P([[x, y], [x + tw, y], [x + tw, y + th], [x + w, y + th], [x + w, y + h], [x, y + h]]), lines: `M${round(x)},${round(y + th)} H${round(x + tw)}` };
}

function swimlane(x, y, w, h, style) {
  const size = Math.min(number(style.startSize, 23), style.horizontal === '0' ? w : h);
  const line = style.horizontal === '0' ? `M${round(x + size)},${round(y)} V${round(y + h)}` : `M${round(x)},${round(y + size)} H${round(x + w)}`;
  return { d: style.rounded === '1' ? roundRect(x, y, w, h, 8) : rect(x, y, w, h), lines: style.swimlaneLine === '0' ? '' : line, header: size };
}

function partial(x, y, w, h, style) {
  const side = (name, from, to) => (style[name] === '0' ? '' : `M${from} L${to} `);
  const c = [`${round(x)},${round(y)}`, `${round(x + w)},${round(y)}`, `${round(x + w)},${round(y + h)}`, `${round(x)},${round(y + h)}`];
  return { d: rect(x, y, w, h), lines: side('top', c[0], c[1]) + side('right', c[1], c[2]) + side('bottom', c[2], c[3]) + side('left', c[3], c[0]), noOutline: true };
}

const simple = (fn) => (x, y, w, h, style) => ({ d: fn(x, y, w, h, style) });

const triangle = (x, y, w, h, style) => {
  const by = {
    north: [[x, y + h], [x + w / 2, y], [x + w, y + h]], south: [[x, y], [x + w / 2, y + h], [x + w, y]],
    west: [[x + w, y], [x, y + h / 2], [x + w, y + h]],
  };
  return P(by[style.direction] || [[x, y], [x + w, y + h / 2], [x, y + h]]);
};

const stadium = (x, y, w, h) => roundRect(x, y, w, h, Math.min(w, h) / 2);
const hexagon = (x, y, w, h, style) => {
  const s = inset(style, 0.25, w / 2);
  return P([[x + s, y], [x + w - s, y], [x + w, y + h / 2], [x + w - s, y + h], [x + s, y + h], [x, y + h / 2]]);
};
const parallelogram = (x, y, w, h, style) => {
  const s = inset(style, 0.2, w / 2);
  return P([[x + s, y], [x + w, y], [x + w - s, y + h], [x, y + h]]);
};
const trapezoid = (x, y, w, h, style) => {
  const s = inset(style, 0.2, w / 2);
  return P([[x + s, y], [x + w - s, y], [x + w, y + h], [x, y + h]]);
};
const step = (x, y, w, h, style) => {
  const s = inset(style, 0.2, w / 2);
  return P([[x, y], [x + w - s, y], [x + w, y + h / 2], [x + w - s, y + h], [x, y + h], [x + s, y + h / 2]]);
};
const process_ = (x, y, w, h, style) => {
  const s = Math.min(number(style.size, 0.1) * w, w / 3);
  return { d: rect(x, y, w, h), lines: `M${round(x + s)},${round(y)} V${round(y + h)} M${round(x + w - s)},${round(y)} V${round(y + h)}` };
};
const internalStorage = (x, y, w, h) => ({ d: rect(x, y, w, h), lines: `M${round(x + 20)},${round(y)} V${round(y + h)} M${round(x)},${round(y + 20)} H${round(x + w)}` });
const cross = (x, y, w, h, diagonal) => (diagonal
  ? `M${round(x + w * 0.15)},${round(y + h * 0.15)} L${round(x + w * 0.85)},${round(y + h * 0.85)} M${round(x + w * 0.85)},${round(y + h * 0.15)} L${round(x + w * 0.15)},${round(y + h * 0.85)}`
  : `M${round(x + w / 2)},${round(y)} V${round(y + h)} M${round(x)},${round(y + h / 2)} H${round(x + w)}`);

const SHAPES = Object.freeze({
  rectangle: simple((x, y, w, h, s) => (s.rounded === '1' ? roundRect(x, y, w, h, s.absoluteArcSize === '1' ? number(s.arcSize, 20) / 2 : Math.min(w, h) * (number(s.arcSize, 15) / 100)) : rect(x, y, w, h))),
  ellipse: simple(ellipse),
  doubleEllipse: (x, y, w, h) => ({ d: ellipse(x, y, w, h), lines: ellipse(x + 4, y + 4, Math.max(0, w - 8), Math.max(0, h - 8)) }),
  rhombus: simple((x, y, w, h) => P([[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]])),
  triangle: simple(triangle), hexagon: simple(hexagon), parallelogram: simple(parallelogram), trapezoid: simple(trapezoid), step: simple(step),
  cylinder: (x, y, w, h) => cylinder(x, y, w, h), cloud: simple(cloud), document: simple(document_), actor, note, cube, folder, swimlane,
  process: process_, internalStorage, partialRectangle: partial,
  card: simple((x, y, w, h, s) => P([[x + number(s.size, 30), y], [x + w, y], [x + w, y + h], [x, y + h], [x, y + Math.min(number(s.size, 30), h)]])),
  callout: simple((x, y, w, h, s) => {
    const tail = Math.min(number(s.size, 30), h / 2);
    return P([[x, y], [x + w, y], [x + w, y + h - tail], [x + w * 0.5 + 20, y + h - tail], [x + w * 0.5, y + h], [x + w * 0.5, y + h - tail], [x, y + h - tail]]);
  }),
  delay: simple((x, y, w, h) => `M${round(x)},${round(y)} H${round(x + w / 2)} A${round(w / 2)},${round(h / 2)} 0 0 1 ${round(x + w / 2)},${round(y + h)} H${round(x)} Z`),
  manualInput: simple((x, y, w, h, s) => P([[x, y + Math.min(number(s.size, 30), h)], [x + w, y], [x + w, y + h], [x, y + h]])),
  offPageConnector: simple((x, y, w, h) => P([[x, y], [x + w, y], [x + w, y + h * 0.62], [x + w / 2, y + h], [x, y + h * 0.62]])),
  stadium: simple(stadium),
  sumEllipse: (x, y, w, h) => ({ d: ellipse(x, y, w, h), lines: cross(x, y, w, h, true) }),
  orEllipse: (x, y, w, h) => ({ d: ellipse(x, y, w, h), lines: cross(x, y, w, h, false) }),
  star: simple(star), pentagon: simple((x, y, w, h) => polygon(5, x, y, w, h)), octagon: simple((x, y, w, h) => polygon(8, x, y, w, h, Math.PI / 8)),
  cross: simple((x, y, w, h) => P([[x + w / 3, y], [x + (2 * w) / 3, y], [x + (2 * w) / 3, y + h / 3], [x + w, y + h / 3], [x + w, y + (2 * h) / 3], [x + (2 * w) / 3, y + (2 * h) / 3], [x + (2 * w) / 3, y + h], [x + w / 3, y + h], [x + w / 3, y + (2 * h) / 3], [x, y + (2 * h) / 3], [x, y + h / 3], [x + w / 3, y + h / 3]])),
  line: (x, y, w, h) => ({ d: rect(x, y, w, h), lines: `M${round(x)},${round(y + h / 2)} H${round(x + w)}`, noOutline: true, noFill: true }),
  umlLifeline: (x, y, w, h, s) => {
    const head = Math.min(number(s.size, 40), h);
    return { d: rect(x, y, w, head), lines: `M${round(x + w / 2)},${round(y + head)} V${round(y + h)}`, header: head, dashedLines: true };
  },
  component: (x, y, w, h) => ({ d: rect(x, y, w, h), lines: `${rect(x - 8, y + h * 0.2, 16, 10)} ${rect(x - 8, y + h * 0.55, 16, 10)}` }),
});

/** Names of draw.io styles and library shapes that are one of the above. */
const ALIASES = Object.freeze({
  rect: 'rectangle', label: 'rectangle', table: 'swimlane', tableRow: 'partialRectangle', cylinder3: 'cylinder', datastore: 'cylinder', database: 'cylinder', umlActor: 'actor', umlFrame: 'folder', package: 'folder',
  multiDocument: 'document', module: 'component', dataStorage: 'parallelogram', plus: 'orEllipse', singleArrow: 'step', predefinedProcess: 'process',
  'mxgraph.flowchart.terminator': 'stadium', 'mxgraph.flowchart.start_1': 'stadium', 'mxgraph.flowchart.start_2': 'ellipse', 'mxgraph.flowchart.decision': 'rhombus',
  'mxgraph.flowchart.process': 'rectangle', 'mxgraph.flowchart.data': 'parallelogram', 'mxgraph.flowchart.database': 'cylinder', 'mxgraph.flowchart.document': 'document',
  'mxgraph.flowchart.predefined_process': 'process', 'mxgraph.flowchart.manual_input': 'manualInput', 'mxgraph.flowchart.manual_operation': 'trapezoid', 'mxgraph.flowchart.preparation': 'hexagon',
  'mxgraph.flowchart.delay': 'delay', 'mxgraph.flowchart.off-page_reference': 'offPageConnector', 'mxgraph.flowchart.on-page_reference': 'ellipse', 'mxgraph.flowchart.internal_storage': 'internalStorage',
  'mxgraph.flowchart.summing_function': 'sumEllipse', 'mxgraph.flowchart.or': 'orEllipse', 'mxgraph.basic.star': 'star', 'mxgraph.basic.pentagon': 'pentagon', 'mxgraph.basic.octagon2': 'octagon',
  'mxgraph.basic.cross2': 'cross', 'mxgraph.basic.rect': 'rectangle', 'mxgraph.bpmn.task': 'rectangle', 'mxgraph.bpmn.event': 'ellipse', 'mxgraph.bpmn.gateway2': 'rhombus', 'mxgraph.bpmn.shape': 'ellipse',
});

const own = (table, key) => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined);

/** `{ name, known }` of a vertex: the shape of its `shape=` style, else its first style name. */
function shapeName({ style, names }) {
  const raw = style.shape || names.find((n) => own(SHAPES, n) || own(ALIASES, n)) || 'rectangle';
  const name = own(SHAPES, raw) ? raw : own(ALIASES, raw);
  return name ? { name, known: true } : { name: 'rectangle', known: false, raw };
}

/** `{ d, lines, header, noOutline, noFill, dashedLines }` of a shape in the rectangle `box`. */
const outline = (name, { x, y, width, height }, style) => SHAPES[name](x, y, width, height, style);

module.exports = { shapeName, outline, SHAPES };
