'use strict';
// A scene as SVG text, shown in an <img> (a data: URL): nothing in it runs or loads; only data: images and the bundled fonts are used.
// Pure. O(elements + points + text), plus the hatch lines rough.js draws (bounded per shape and per scene, see rough.js).
const { readScene, finite } = require('./scene');
const rough = require('./rough');
const { familyOf } = require('./metrics');
const { escapeXml, colour, tag, round, DARK_FILTER } = require('../drawio/paint');
const { tooLarge } = require('../drawio/xml');

const PAPER = '#ffffff';
const INK = '#1e1e1e';
const PADDING = 16;
const FRAME_COLOUR = '#bbbbbb';
const FRAME_NAME_COLOUR = '#999999';
const FRAME_LABEL = 14;
/**
 * A rough outline grows with its size, and so does the markup around many short lines of text, so a small file can ask for hundreds of
 * megabytes. `chars` is what drawing may add to what the file itself holds (its pictures are written once, its text is its own), and
 * the whole drawing is never longer than the file plus `chars`; `ms` is how long it may take. Past any of these the source is shown.
 */
const BUDGET = Object.freeze({ chars: 24e6, ms: 5000 });
/** A picture is defined once at this size and scaled where it is used. */
const IMAGE_UNIT = 1000;
const RTL = /^[֐-ࣿ]/;

const hasPoints = (el) => (el.type === 'line' || el.type === 'arrow' || el.type === 'freedraw') && el.points.length > 0;

/** The rectangle of an element before rotation, in scene coordinates. */
function localBox(el) {
  if (!hasPoints(el)) return { x: Math.min(el.x, el.x + el.width), y: Math.min(el.y, el.y + el.height), width: Math.abs(el.width), height: Math.abs(el.height) };
  let [minX, minY, maxX, maxY] = [0, 0, 0, 0];
  for (const [x, y] of el.points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { x: el.x + minX, y: el.y + minY, width: maxX - minX, height: maxY - minY };
}

function corners(el) {
  const b = localBox(el);
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  const cos = Math.cos(el.angle);
  const sin = Math.sin(el.angle);
  return [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]
    .map(([x, y]) => [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos]);
}

function text(el, ctx) {
  const family = familyOf(el.fontFamily);
  ctx.families.add(family);
  const size = finite(el.fontSize, 20);
  const height = size * finite(el.lineHeight, family.lineHeight);
  const unit = size / family.em;
  const baseline = (height - unit * (family.ascender - family.descender)) / 2 + unit * family.ascender;
  const align = el.textAlign === 'center' || el.textAlign === 'right' ? el.textAlign : 'left';
  const x = { left: 0, center: el.width / 2, right: el.width }[align];
  const anchor = { left: 'start', center: 'middle', right: 'end' }[align];
  const lines = String(el.text || '').replace(/\r\n?/g, '\n').split('\n');
  const pieces = [];
  let added = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const piece = tag('text', {
      x: round(x), y: round(i * height + baseline), 'font-family': `${family.name}, ${family.fallback}`, 'font-size': size,
      fill: colour(el.strokeColor, INK), 'text-anchor': anchor, style: 'white-space: pre', direction: RTL.test(lines[i]) ? 'rtl' : undefined,
    }, escapeXml(lines[i]));
    // Stopped here, line by line: a million empty lines would otherwise be built before anything looked.
    added += piece.length - lines[i].length;
    if (added > ctx.spare) throw tooLarge();
    pieces.push(piece);
  }
  return pieces.join('');
}

/** The picture of `fileId` at `width` x `height`; its data URL is written into the drawing once, however often it is shown. */
function picture(ctx, fileId, width, height) {
  let id = ctx.images.get(fileId);
  if (!id) {
    id = `i${ctx.images.size}`;
    ctx.images.set(fileId, id);
    ctx.defs.push(tag('image', { id, href: ctx.files.get(fileId), width: IMAGE_UNIT, height: IMAGE_UNIT, preserveAspectRatio: 'none' }));
  }
  return tag('use', { href: `#${id}`, transform: `scale(${width / IMAGE_UNIT} ${height / IMAGE_UNIT})` });
}

function image(el, ctx) {
  const box = { width: Math.abs(el.width), height: Math.abs(el.height) };
  if (!ctx.files.has(el.fileId)) return tag('rect', { ...box, fill: 'none', stroke: FRAME_COLOUR, 'stroke-dasharray': '4 4' });
  const [sx, sy] = Array.isArray(el.scale) ? el.scale : [1, 1];
  const flip = sx < 0 || sy < 0 ? `translate(${sx < 0 ? box.width : 0} ${sy < 0 ? box.height : 0}) scale(${sx < 0 ? -1 : 1} ${sy < 0 ? -1 : 1})` : undefined;
  const crop = el.crop && finite(el.crop.width) > 0 && finite(el.crop.height) > 0 ? el.crop : undefined;
  let shown;
  if (crop) {
    const whole = picture(ctx, el.fileId, finite(crop.naturalWidth, crop.width), finite(crop.naturalHeight, crop.height));
    shown = tag('svg', { ...box, viewBox: `${finite(crop.x)} ${finite(crop.y)} ${finite(crop.width)} ${finite(crop.height)}`, preserveAspectRatio: 'none' }, whole);
  } else shown = picture(ctx, el.fileId, box.width, box.height);
  const r = rough.radius(el, Math.min(box.width, box.height));
  if (r) {
    const id = `c${ctx.defs.length}`;
    ctx.defs.push(tag('clipPath', { id }, tag('rect', { ...box, rx: r })));
    shown = tag('g', { 'clip-path': `url(#${id})` }, shown);
  }
  // A photograph keeps its own colours on a dark page: it is inverted back.
  return tag('g', { transform: flip, filter: ctx.dark ? 'url(#dark)' : undefined }, shown);
}

const frameLike = (el) => el.type === 'frame' || el.type === 'magicframe';

function frame(el) {
  const name = el.name || (el.type === 'frame' ? 'Frame' : 'AI Frame');
  return tag('rect', { width: el.width, height: el.height, rx: 8, fill: 'none', stroke: FRAME_COLOUR, 'stroke-width': 2 })
    + tag('text', { y: -6, 'font-family': 'Assistant, sans-serif', 'font-size': FRAME_LABEL, fill: FRAME_NAME_COLOUR }, escapeXml(name));
}

/** How each element type is drawn, at its own origin. An embed shows a web page: it is never loaded, only its box is drawn. */
const DRAW = Object.freeze({
  rectangle: rough.rectangle, diamond: rough.diamond, ellipse: rough.ellipse, line: rough.linear, arrow: rough.arrow, freedraw: rough.freedraw,
  text, image, frame, magicframe: frame, embeddable: rough.rectangle, iframe: rough.rectangle,
});

/** The arrow's shaft is hidden behind its label, as in the editor. */
function labelMask(el, label, box, defs) {
  const id = `m${defs.length}`;
  const outer = { x: box.x - el.x - 50, y: box.y - el.y - 50, width: box.width + 100, height: box.height + 100 };
  const hole = { x: label.x - el.x - 4, y: label.y - el.y - 2, width: label.width + 8, height: label.height + 4 };
  defs.push(tag('mask', { id, maskUnits: 'userSpaceOnUse', ...outer }, tag('rect', { ...outer, fill: '#fff' }) + tag('rect', { ...hole, fill: '#000' })));
  return `url(#${id})`;
}

function placed(el, ctx) {
  const box = localBox(el);
  let body = DRAW[el.type](el, ctx);
  const label = el.type === 'arrow' && ctx.labels.get(el.id);
  if (label) body = tag('g', { mask: labelMask(el, label, box, ctx.defs) }, body);
  const turn = el.angle ? ` rotate(${round((el.angle * 180) / Math.PI)} ${round(box.x + box.width / 2 - el.x)} ${round(box.y + box.height / 2 - el.y)})` : '';
  const element = tag('g', { transform: `translate(${round(el.x)} ${round(el.y)})${turn}`, opacity: el.opacity === 100 ? undefined : el.opacity / 100 }, body);
  const clip = ctx.frames.get(el.frameId);
  return clip ? tag('g', { 'clip-path': `url(#${clip})` }, element) : element;
}

/** The @font-face rules of the families in use, one per bundled file, limited to the characters it holds. */
const fontFaces = (families, fonts) => [...families].flatMap((family) => fonts.filter((f) => f.family === family.file)
  .map((f) => `@font-face{font-family:"${family.name}";src:url(${f.url}) format("woff2")${f.range ? `;unicode-range:${f.range}` : ''}}`)).join('');

/** The elements in paint order, within BUDGET. `limit` is the longest the drawn elements may be together. O(output). */
function body(elements, ctx, limit) {
  const deadline = Date.now() + BUDGET.ms;
  const parts = [];
  let added = 0;
  let total = 0;
  for (const el of elements) {
    ctx.spare = BUDGET.chars - added;
    const part = placed(el, ctx);
    total += part.length;
    added += part.length - (el.type === 'text' ? String(el.text || '').length : 0);
    if (added > BUDGET.chars || total > limit || Date.now() > deadline) throw tooLarge();
    parts.push(part);
  }
  return parts.join('');
}

function extent(elements) {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const el of elements) {
    for (const [x, y] of corners(el)) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, frameLike(el) ? y - FRAME_LABEL - 6 : y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return elements.length ? [minX, minY, maxX, maxY] : [0, 0, 0, 0];
}

/** Ids of frames and labels, collected before drawing. */
function prepare(elements, ctx) {
  for (const el of elements) {
    if (el.type === 'text' && el.containerId) ctx.labels.set(el.containerId, el);
    if (!frameLike(el)) continue;
    const id = `f${ctx.defs.length}`;
    ctx.defs.push(tag('clipPath', { id }, tag('rect', { x: el.x, y: el.y, width: Math.abs(el.width), height: Math.abs(el.height) })));
    ctx.frames.set(el.id, id);
  }
}

/**
 * `{ svg, width, height }` of the scene `source`. `dark` inverts the paper as the editor's dark theme does; `fonts` is the list of
 * bundled font files (`{ family, url, range }`, see fonts/index.js) to embed.
 */
function drawScene(source, { dark = false, fonts = [] } = {}) {
  const { elements, background, files } = readScene(source);
  const ctx = { files, dark, defs: [], families: new Set(), frames: new Map(), labels: new Map(), images: new Map(), spare: BUDGET.chars };
  prepare(elements, ctx);
  rough.planHatching(elements);
  const [minX, minY, maxX, maxY] = extent(elements);
  const x = Math.floor(minX - PADDING);
  const y = Math.floor(minY - PADDING);
  const width = Math.ceil(maxX + PADDING) - x;
  const height = Math.ceil(maxY + PADDING) - y;
  const content = tag('rect', { x, y, width, height, fill: colour(background, PAPER) }) + body(elements, ctx, source.length + BUDGET.chars);
  if (dark) ctx.defs.push(DARK_FILTER);
  const faces = fontFaces(ctx.families, fonts);
  const style = faces ? `<style>${faces}</style>` : '';
  const shown = dark ? tag('g', { filter: 'url(#dark)' }, content) : content;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${width} ${height}" width="${width}" height="${height}">${style}<defs>${ctx.defs.join('')}</defs>${shown}</svg>`;
  // Everything counted, the definitions too; the embedded fonts are the page's own.
  if (svg.length > source.length + BUDGET.chars + style.length) throw tooLarge();
  return { svg, width, height };
}

module.exports = { drawScene, BUDGET };
