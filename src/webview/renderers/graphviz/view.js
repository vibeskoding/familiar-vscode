'use strict';
// Drawing one DOT source to an SVG data URL, in the colours of the diagram tokens. The theme is given as default attributes (a graph's
// own colours win), then the drawing is adjusted where the content's colours and the theme's meet: a node without a fill gets the node
// fill, and text on a fill the content chose is made readable.
const { tokenReader } = require('../../diagram-theme');
const { parseColour, readableOn } = require('../../diagram-colour');
const { createCache, svgUrl } = require('../mermaid/view');

/** Graphviz measures text with its own metrics of this family, so the drawing names it too. */
const FONT = 'Helvetica,Arial,sans-serif';
/** Graphviz works in points: the token sizes are CSS px. */
const POINTS_PER_PX = 0.75;
const SHAPES = ':scope > ellipse, :scope > polygon, :scope > path, :scope > a > ellipse, :scope > a > polygon, :scope > a > path, :scope > g > a > polygon';
const TEXTS = ':scope > text, :scope > a > text, :scope > g > a > text';

const hex = (rgb) => `#${rgb.map((n) => n.toString(16).padStart(2, '0')).join('')}`;

/** The `[r, g, b]` of any CSS colour, names included (Graphviz writes `lightblue` as it is), or undefined. */
function createColourReader(doc = document) {
  const context = doc.createElement('canvas').getContext('2d');
  return (value) => {
    if (!value || value === 'none' || value === 'transparent' || value.startsWith('url(')) return undefined;
    context.fillStyle = '#010203';
    context.fillStyle = value;
    const normal = context.fillStyle;
    return normal === '#010203' ? undefined : parseColour(normal);
  };
}

/** The token colours as `#rrggbb` (the only form besides names the engine reads); an unreadable one is left out. */
function palette(read, colourOf) {
  const get = (name) => {
    const rgb = colourOf((read(name) || '').trim());
    return rgb && hex(rgb);
  };
  return {
    text: get('dg-text'), light: get('dg-text-light'), dark: get('dg-text-dark'), fill: get('dg-node-fill'), border: get('dg-node-border'), line: get('dg-line'),
    size: parseFloat(read('dg-font-size')) || 13,
  };
}

const defined = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));

/** The default attributes of the graph, its nodes and its edges; the source's own attributes override them. */
function renderOptions(colours) {
  const font = { fontname: FONT, fontcolor: colours.text, fontsize: Math.round(colours.size * POINTS_PER_PX * 10) / 10 };
  return {
    format: 'svg',
    engine: 'dot',
    graphAttributes: defined({ ...font, bgcolor: 'transparent', color: colours.border }),
    nodeAttributes: defined({ ...font, color: colours.border }),
    edgeAttributes: defined({ ...font, color: colours.line }),
  };
}

/** Fill the unfilled nodes and keep text readable on the fills the content chose. O(elements of the drawing). */
function adjust(svg, colours, colourOf) {
  for (const group of svg.querySelectorAll('g.node, g.cluster')) {
    const shapes = [...group.querySelectorAll(SHAPES)];
    let filled = shapes.find((shape) => colourOf(shape.getAttribute('fill')));
    if (!filled && colours.fill && group.classList.contains('node')) {
      const closed = shapes.find((shape) => shape.getAttribute('fill') === 'none');
      if (closed) closed.setAttribute('fill', colours.fill);
    }
    if (!filled || !colours.light || !colours.dark) continue;
    const readable = readableOn(hex(colourOf(filled.getAttribute('fill'))), colours.light, colours.dark);
    for (const text of group.querySelectorAll(TEXTS)) {
      if (text.getAttribute('fill') === colours.text) text.setAttribute('fill', readable);
    }
  }
}

/** The first error of a failed render, in the engine's words. */
const failure = (result) => new Error((result.errors.find((e) => e.level === 'error') || result.errors[0] || {}).message || 'the graph could not be drawn');

/**
 * `draw(source)`: resolves the data URL, rejects with the engine's error. `load()` brings the library in. An engine that crashed (a
 * trap or a stack overflow leaves its memory unusable) is replaced for the next graph.
 */
function createDrawer({ load, body = document.body }) {
  const cache = createCache();
  let engine;
  let colourOf;
  const start = async () => {
    await load();
    if (!globalThis.Viz) throw new Error('graph library missing');
    return globalThis.Viz.instance();
  };
  return async (source) => {
    colourOf = colourOf || createColourReader(body.ownerDocument);
    const colours = palette(tokenReader(body), colourOf);
    const key = `${JSON.stringify(colours)}\n${source}`;
    const cached = cache.get(key);
    if (cached) return cached;
    let result;
    try {
      engine = engine || start();
      result = (await engine).render(source, renderOptions(colours));
    } catch (error) {
      engine = undefined;
      throw error;
    }
    if (result.status !== 'success') throw failure(result);
    const parsed = new DOMParser().parseFromString(result.output, 'image/svg+xml');
    const svg = parsed.documentElement;
    if (svg.localName !== 'svg') throw new Error('the graph could not be drawn');
    adjust(svg, colours, colourOf);
    const url = svgUrl(new XMLSerializer().serializeToString(svg));
    cache.set(key, url);
    return url;
  };
}

module.exports = { createDrawer, createColourReader, palette, renderOptions, adjust };
