'use strict';
// The theme of the diagram types that keep fixed colours of their own unless each is told otherwise (black text on a dark box, white
// swimlanes under light text). Added to the options of diagram-theme.js: the same tokens, nothing else.

const { readableOn, contrast } = require('../../diagram-colour');

/** Bright roles for marks that must stand out on the box in every theme kind (the series fills of a dark theme are too dim for text). */
const ACCENTS = Object.freeze(['dg-bar-border', 'dg-today', 'dg-axis-text', 'dg-section-text']);
/** The venn palette of the library has eight entries. */
const VENN_SETS = 8;
/** A colour as the style text may hold it (no quote, brace or semicolon). */
const CSS_COLOUR = /^[#\w(),.\s%-]+$/;

/** The one of the two text tokens that reads on the accent. */
const onAccent = (get) => readableOn(get('dg-bar-border'), get('dg-text-light'), get('dg-text-dark'));

const defined = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value));

function themeVariables(get) {
  const [text, line, fill, section, border, bg] = ['dg-text', 'dg-line', 'dg-node-fill', 'dg-section-fill', 'dg-node-border', 'dg-bg'].map(get);
  const venn = Object.fromEntries(Array.from({ length: VENN_SETS }, (_, i) => [`venn${i + 1}`, get(ACCENTS[i % ACCENTS.length])]));
  return {
    ...defined({
      ...venn,
      vennTitleTextColor: text,
      vennSetTextColor: text,
      // Railroad terminals.
      secondBkg: fill,
      archEdgeColor: line,
      archEdgeArrowColor: line,
      archGroupBorderColor: border,
      emSwimlaneBackgroundOdd: section,
      emSwimlaneBackgroundStroke: border,
      quadrantPointTextFill: get('dg-text-light'),
      // The digits of a numbered message, on its accent circle.
      sequenceNumberColor: onAccent(get),
    }),
    // The page's policy refuses the library's style element while it measures, so a label is measured in the page's text size: a
    // smaller one is never cut off.
    treeView: defined({ labelColor: text, lineColor: line, labelFontSize: get('dg-axis-size') }),
    radar: defined({ axisColor: line, graticuleColor: get('dg-grid') }),
    cynefin: defined({ complexBg: fill, complicatedBg: section, chaoticBg: section, clearBg: fill, confusionBg: bg, boundaryColor: line, arrowColor: line, textColor: text, labelColor: text }),
    wardley: defined({ backgroundColor: bg, axisColor: line, axisTextColor: text, gridColor: get('dg-grid'), componentFill: fill, componentStroke: text, componentLabelColor: text, linkStroke: line, annotationStroke: line, annotationTextColor: text, annotationFill: fill }),
  };
}

/**
 * The finish of a sequence diagram: numbers on an accent circle small enough to stay off the labels, frames with a thin solid border
 * and a tinted tag, notes and activations tinted with the accent.
 */
function sequenceCss(accent, number) {
  if (!accent) return [];
  return [
    `[id$="-sequencenumber"] circle { fill: ${accent} !important; stroke: none; }`,
    'line[marker-start$="-sequencenumber)"] { stroke-width: 1.5px; }',
    number ? `.sequenceNumber { fill: ${number}; font-size: 11px; font-weight: 700; }` : '',
    '.loopLine { stroke-width: 1px; stroke-dasharray: none; }',
    `.labelBox { fill: ${accent}; fill-opacity: 0.18; stroke: ${accent}; stroke-width: 1px; }`,
    `.note { fill: ${accent}; fill-opacity: 0.14; stroke: ${accent}; stroke-width: 1px; }`,
    `.activation0, .activation1, .activation2 { fill: ${accent}; fill-opacity: 0.35; stroke: ${accent}; }`,
  ];
}

/** The series tokens (diagram-theme.js repeats them in order) and how many journey sections and tasks are told their label colour. */
const SERIES = Object.freeze([1, 2, 3, 4, 5, 6].map((i) => `dg-s${i}`));
const JOURNEY_TYPES = 8;
/** The fills of a pie slice and of a quadrant are the first of the series. */
const QUADRANTS = 4;
const TINT = 0.3;
/** A treemap lays a leaf over its section, so each of the two gets half. */
const TREEMAP_TINT = 0.15;

/**
 * Text on the series fills. Where each fill has a text of its own (journey boxes) it gets the one that reads; where the library has one
 * text colour for several fills (pie, quadrant) and no colour reads on all of them, the fills are tinted and the text stays the text
 * colour. A treemap and a kanban board write over tints too: their shades of the fills are the library's own.
 */
function fillCss(safe) {
  const [text, light, dark] = ['dg-text', 'dg-text-light', 'dg-text-dark'].map(safe);
  const series = SERIES.map(safe);
  if (!text || !light) return [];
  const rules = [
    `rect.treemapSection, rect.treemapSectionHeader, rect.treemapLeaf { fill-opacity: ${TREEMAP_TINT} !important; }`,
    `.treemapLabel, .treemapValue, .treemapSectionLabel, .treemapSectionValue { fill: ${text} !important; }`,
    `.cluster[class*="section-"] > rect { fill-opacity: ${TINT}; }`,
    `.cluster[class*="section-"] text { fill: ${text} !important; }`,
  ];
  for (let i = 0; i < JOURNEY_TYPES; i += 1) {
    const fill = series[i % series.length];
    if (fill) rules.push(`.section-type-${i} div.label, .task-type-${i} ~ switch div.label { color: ${readableOn(fill, light, dark)}; }`);
  }
  const reads = (colour, count) => series.slice(0, count).every((fill) => !fill || contrast(fill, colour) >= 4.5);
  if (!reads(light, series.length) && !reads(dark, series.length)) rules.push(`.pieCircle { fill-opacity: ${TINT}; }`, `text.slice { fill: ${text} !important; }`);
  if (!reads(light, QUADRANTS)) rules.push(`.quadrant rect { fill-opacity: ${TINT}; }`, `.quadrant text, .data-point text { fill: ${text} !important; }`);
  return rules;
}

/**
 * What the library leaves out or draws badly on the box: flows of a Sankey chart blended into a dark fill, the oval of a use case
 * without a border and its name off centre.
 */
function layoutCss(safe) {
  const [fill, border] = [safe('dg-node-fill'), safe('dg-node-border')];
  return [
    '.link { mix-blend-mode: normal !important; }',
    fill && border ? `.usecase-element ellipse { fill: ${fill}; stroke: ${border}; }` : '',
    '.usecase-element .label text { text-anchor: middle; }',
  ];
}

/** What no variable reaches: the relations of a C4 diagram are written in a fixed dark colour. */
function themeCss(get) {
  const safe = (name) => (CSS_COLOUR.test(get(name)) ? get(name) : '');
  const [text, line] = [safe('dg-text'), safe('dg-line')];
  const number = onAccent(get);
  const rules = sequenceCss(safe('dg-bar-border'), CSS_COLOUR.test(number) ? number : '');
  if (text) rules.push(`text[fill="#444444"] { fill: ${text}; }`);
  rules.push(...fillCss(safe), '.grid .tick { opacity: 1; }', ...layoutCss(safe));
  if (line) rules.push(`line[stroke="#444444"], path[stroke="#444444"] { stroke: ${line}; }`);
  return rules.filter(Boolean).join(' ');
}

/** The anchor names of a Wardley map are black and its drawing takes no style text: the colour is set in the SVG text itself. O(length). */
function recolourAnchors(svg, read) {
  const text = (read('dg-text') || '').trim();
  return CSS_COLOUR.test(text) ? svg.replace(/(class="wardley-node-label" fill=")#000"/g, `$1${text}"`) : svg;
}

/** The arrows of a fishbone's causes end over the first letters of its head, and the drawing takes no style text: the name moves right. O(length). */
const clearFishboneHead = (svg) => svg.replace(/(class="ishikawa-head-label"[^>]*?transform="translate\()6,/, '$120,');

/** `options` (diagram-theme.js `libraryOptions`) with the colours above; `read(name)` is the token reader. O(tokens). */
function extendOptions(options, read) {
  const get = (name) => (read(name) || '').trim();
  return {
    ...options,
    themeVariables: { ...options.themeVariables, ...themeVariables(get) },
    themeCSS: `${options.themeCSS} ${themeCss(get)}`,
  };
}

module.exports = { extendOptions, recolourAnchors, clearFishboneHead };
