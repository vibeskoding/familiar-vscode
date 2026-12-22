'use strict';
// One page of a model as SVG text. The drawing is shown in an <img> (a data: URL), so nothing in it can run or load; images of the file
// are kept only when they are data: URLs. Dark pages use draw.io's own method, an inverted paper (colours stay the author's). Pure.
// O(cells + points + label length).
const { readModel, number } = require('./model');
const { shapeName, outline } = require('./shapes');
const { labelLines, textWidth, wrap } = require('./labels');
const { route, alongPath, pathData, arrow } = require('./edges');
const { escapeXml, colour, tag, round, DARK_FILTER } = require('./paint');
const { tooLarge } = require('./xml');

const PAPER = '#ffffff';
const INK = '#000000';
const FONT_SIZE = 12;
const LINE_HEIGHT = 1.2;
const PADDING = 4;
const MARGIN = 10;
const DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp|svg\+xml)(?:;base64)?,/i;
const FONT = 'Helvetica, Arial, sans-serif';
/**
 * A compressed page of a few KB can hold millions of label lines or cells. `chars` is what drawing may add to the cells' own labels and
 * pictures, `ms` how long it may take; past either the source is shown.
 */
const BUDGET = Object.freeze({ chars: 24e6, ms: 5000 });
/** The least markup one label line costs: its own `<tspan>`. */
const LINE_CHARS = 40;

/** The area the drawing covers, grown by what is drawn. */
function createBounds() {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const add = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    b.minX = Math.min(b.minX, x);
    b.minY = Math.min(b.minY, y);
    b.maxX = Math.max(b.maxX, x);
    b.maxY = Math.max(b.maxY, y);
  };
  return { b, add, addBox: (x, y, w, h) => { add(x, y); add(x + w, y + h); } };
}

const strokeAttributes = (style, stroke) => {
  const width = number(style.strokeWidth, 1);
  const dash = style.dashed === '1' ? (String(style.dashPattern || '3 3').match(/[\d.]+/g) || ['3', '3']).map((n) => round(n * width)).join(' ') : undefined;
  return { stroke, 'stroke-width': width, 'stroke-dasharray': dash, 'stroke-opacity': style.strokeOpacity === undefined ? undefined : number(style.strokeOpacity, 100) / 100 };
};

/** `<text>` of `lines`; `x`, `y` is the anchor of the block, `align` and `valign` say which side of it. */
function textBlock(lines, x, y, style, { align = 'center', valign = 'middle', background } = {}, bounds) {
  if (!lines.length) return '';
  if (lines.length * LINE_CHARS > BUDGET.chars) throw tooLarge();
  const size = number(style.fontSize, FONT_SIZE) || FONT_SIZE;
  const height = lines.length * size * LINE_HEIGHT;
  const width = lines.reduce((w, l) => Math.max(w, textWidth(l, size)), 0);
  const top = valign === 'top' ? y : valign === 'bottom' ? y - height : y - height / 2;
  const left = align === 'left' ? x : align === 'right' ? x - width : x - width / 2;
  bounds.addBox(left, top, width, height);
  const bits = number(style.fontStyle);
  const back = background ? tag('rect', { x: round(left - 1), y: round(top), width: round(width + 2), height: round(height), fill: background }) : '';
  const spans = lines.map((line, i) => tag('tspan', { x: round(x), y: round(top + size * 0.95 + i * size * LINE_HEIGHT) }, escapeXml(line))).join('');
  return back + tag('text', {
    'font-family': FONT, 'font-size': size, fill: colour(style.fontColor, INK), 'text-anchor': { left: 'start', right: 'end', center: 'middle' }[align] || 'middle',
    'font-weight': bits & 1 ? 'bold' : undefined, 'font-style': bits & 2 ? 'italic' : undefined, 'text-decoration': bits & 4 ? 'underline' : undefined,
  }, spans);
}

/** Where a vertex's label goes: inside the shape, or outside it (`labelPosition`, `verticalLabelPosition`). */
function vertexLabel(cell, lines, shape, bounds) {
  const { style, box } = cell;
  const outside = { x: style.labelPosition, y: style.verticalLabelPosition };
  let area = box;
  if (shape.header !== undefined && style.horizontal !== '0') area = { ...box, height: shape.header };
  if (outside.y === 'bottom') area = { ...box, y: box.y + box.height, height: 0 };
  if (outside.y === 'top') area = { ...box, height: 0 };
  if (outside.x === 'left') area = { ...area, width: 0 };
  if (outside.x === 'right') area = { ...area, x: area.x + area.width, width: 0 };
  let align = style.align || 'center';
  if (outside.x === 'left') align = 'right';
  if (outside.x === 'right') align = 'left';
  let valign = style.verticalAlign || 'middle';
  if (outside.y === 'bottom') valign = 'top';
  if (outside.y === 'top') valign = 'bottom';
  const size = number(style.fontSize, FONT_SIZE) || FONT_SIZE;
  const left = number(style.spacingLeft) + number(style.spacing, 2);
  const right = number(style.spacingRight) + number(style.spacing, 2);
  const text = style.whiteSpace === 'wrap' && area.width > 0 ? wrap(lines, area.width - left - right - PADDING, size) : lines;
  const x = align === 'left' ? area.x + left : align === 'right' ? area.x + area.width - right : area.x + area.width / 2;
  const top = area.y + number(style.spacingTop) + number(style.spacing, 2);
  const bottom = area.y + area.height - number(style.spacingBottom) - number(style.spacing, 2);
  const y = valign === 'top' ? top : valign === 'bottom' ? bottom : (top + bottom) / 2;
  const turned = shape.header !== undefined && style.horizontal === '0';
  if (turned) {
    const cx = box.x + shape.header / 2;
    const cy = box.y + box.height / 2;
    return tag('g', { transform: `rotate(-90 ${round(cx)} ${round(cy)})` }, textBlock(lines, cx, cy, style, {}, createBounds()));
  }
  return textBlock(text, x, y, style, { align, valign, background: colour(style.labelBackgroundColor, undefined) }, bounds);
}

function imageOf(cell) {
  const raw = cell.style.image;
  if (!raw || !DATA_IMAGE.test(raw)) return '';
  // Inside a style the ";base64" part of a data URL is left out (";" separates the style's entries).
  const href = /;base64,/i.test(raw) || /^data:image\/svg\+xml,%/i.test(raw) ? raw : raw.replace(',', ';base64,');
  const { x, y, width, height } = cell.box;
  return tag('image', { x, y, width, height, href, preserveAspectRatio: cell.style.imageAspect === '0' ? 'none' : 'xMidYMid meet' });
}

const NO_FILL_NAMES = ['text', 'group', 'edgeLabel'];

function drawVertex(cell, defs, bounds) {
  const { style, names, box } = cell;
  const { name, known, raw } = shapeName(cell);
  const bare = names.some((n) => NO_FILL_NAMES.includes(n)) || style.shape === 'image' || names.includes('image');
  const shape = outline(name, box, style);
  let fill = colour(style.fillColor, bare ? 'none' : PAPER);
  const stroke = colour(style.strokeColor, bare ? 'none' : INK);
  if (style.gradientColor && fill !== 'none' && colour(style.gradientColor, 'none') !== 'none') {
    const id = `g${defs.length}`;
    defs.push(tag('linearGradient', { id, x1: 0, y1: 0, x2: style.gradientDirection === 'east' ? 1 : 0, y2: style.gradientDirection === 'east' ? 0 : 1 },
      tag('stop', { offset: 0, 'stop-color': fill }) + tag('stop', { offset: 1, 'stop-color': colour(style.gradientColor, fill) })));
    fill = `url(#${id})`;
  }
  if (shape.noFill) fill = 'none';
  bounds.addBox(box.x, box.y, box.width, box.height);
  const paint = { ...strokeAttributes(style, stroke), fill, 'fill-opacity': style.fillOpacity === undefined ? undefined : number(style.fillOpacity, 100) / 100 };
  let body = tag('path', { d: shape.d, ...paint, stroke: shape.noOutline ? 'none' : stroke });
  if (shape.lines) {
    body += tag('path', { d: shape.lines, ...strokeAttributes(style, stroke), 'stroke-dasharray': shape.dashedLines ? '3 3' : paint['stroke-dasharray'], fill: 'none' });
  }
  body += imageOf(cell);
  let lines = labelLines(cell.value, style.html === '1');
  // A stencil that is not bundled says which one it was, so the reader knows what stands there.
  if (!known && !lines.length) lines = [String(style.resIcon || style.grIcon || raw).split('.').pop().replace(/_/g, ' ')];
  body += vertexLabel(cell, lines, shape, bounds);
  const turns = [];
  if (number(style.rotation)) turns.push(`rotate(${number(style.rotation)} ${round(box.x + box.width / 2)} ${round(box.y + box.height / 2)})`);
  const opacity = style.opacity === undefined ? undefined : number(style.opacity, 100) / 100;
  return turns.length || opacity !== undefined ? tag('g', { transform: turns.join(' '), opacity }, body) : body;
}

function drawEdge(cell, byId, origin, bounds) {
  const points = route(cell, byId, origin);
  if (!points) return { svg: '', points: undefined };
  const { style } = cell;
  const stroke = colour(style.strokeColor, INK);
  const width = number(style.strokeWidth, 1);
  points.forEach((p) => bounds.add(p.x, p.y));
  const line = points.map((p) => ({ ...p }));
  let heads = '';
  const ends = [
    { type: style.startArrow || 'none', fill: style.startFill, size: number(style.startSize, 6), tip: 0, next: 1 },
    { type: style.endArrow || (cell.names.includes('line') ? 'none' : 'classic'), fill: style.endFill, size: number(style.endSize, 6), tip: line.length - 1, next: line.length - 2 },
  ];
  for (const end of ends) {
    const tip = points[end.tip];
    const before = points[end.next];
    const angle = Math.atan2(tip.y - before.y, tip.x - before.x);
    const head = arrow(end.type, tip, angle, end.size + width - 1, end.fill !== '0');
    if (!head) continue;
    const length = Math.hypot(tip.x - before.x, tip.y - before.y);
    const back = Math.min(head.back, length / 2);
    line[end.tip] = { x: tip.x - back * Math.cos(angle), y: tip.y - back * Math.sin(angle) };
    heads += tag('path', { d: head.d, stroke, 'stroke-width': width, fill: head.open ? 'none' : head.filled ? stroke : PAPER, 'stroke-linejoin': 'round' });
  }
  const path = tag('path', { d: pathData(line, { rounded: style.rounded === '1', curved: style.curved === '1' }), ...strokeAttributes(style, stroke), fill: 'none' });
  return { svg: path + heads, points };
}

/** A label on an edge: its own value at the middle, or a child cell placed along it (`x` from -1 to 1, `y` across). */
function edgeLabel(cell, points, geometry, bounds) {
  const lines = labelLines(cell.value, cell.style.html === '1');
  if (!lines.length) return '';
  const at = alongPath(points, (geometry.x + 1) / 2);
  const offset = geometry.offset || { x: 0, y: 0 };
  const x = at.x - geometry.y * Math.sin(at.angle) + offset.x;
  const y = at.y + geometry.y * Math.cos(at.angle) + offset.y;
  return textBlock(lines, x, y, cell.style, { align: cell.style.align || 'center', background: colour(cell.style.labelBackgroundColor, PAPER) }, bounds);
}

/** `{ svg, width, height }` of the page `model` (an `mxGraphModel` element); `dark` inverts the drawing, as draw.io's dark pages do. */
function drawPage(model, { dark = false } = {}) {
  const { cells, byId, background } = readModel(model);
  const bounds = createBounds();
  const defs = [];
  const routes = new Map();
  const parts = [];
  const deadline = Date.now() + BUDGET.ms;
  let added = 0;
  let counted = 0;
  for (const { cell, origin } of cells) {
    const parent = cell.parent;
    if (cell.edge) {
      const drawn = drawEdge(cell, byId, origin, bounds);
      routes.set(cell, drawn.points);
      parts.push(drawn.svg);
      if (drawn.points) parts.push(edgeLabel(cell, drawn.points, { x: (cell.geometry || {}).x || 0, y: (cell.geometry || {}).y || 0, offset: (cell.geometry || {}).offset }, bounds));
    } else if (parent && parent.edge && cell.geometry && cell.geometry.relative) {
      const points = routes.get(parent);
      if (points) parts.push(edgeLabel(cell, points, cell.geometry, bounds));
    } else if (cell.box) {
      parts.push(drawVertex(cell, defs, bounds));
    }
    for (; counted < parts.length; counted += 1) added += parts[counted].length;
    added -= cell.value.length + (cell.style.image || '').length;
    if (added > BUDGET.chars || Date.now() > deadline) throw tooLarge();
  }
  const { minX, minY, maxX, maxY } = bounds.b.minX === Infinity ? { minX: 0, minY: 0, maxX: 0, maxY: 0 } : bounds.b;
  const x = Math.floor(minX - MARGIN);
  const y = Math.floor(minY - MARGIN);
  const width = Math.ceil(maxX + MARGIN) - x;
  const height = Math.ceil(maxY + MARGIN) - y;
  const paper = tag('rect', { x, y, width, height, fill: colour(background, PAPER) });
  const content = paper + parts.join('');
  const filtered = dark ? tag('g', { filter: 'url(#dark)' }, content) : content;
  if (dark) defs.push(DARK_FILTER);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${width} ${height}" width="${width}" height="${height}">${defs.length ? `<defs>${defs.join('')}</defs>` : ''}${filtered}</svg>`;
  return { svg, width, height };
}

module.exports = { drawPage, BUDGET };
