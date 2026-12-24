'use strict';
// The Mermaid theme of a diagram, from one place: the design tokens (`--familiar-dg-*`, `core/diagram-tokens.js`; the dark kind's measured
// values are in `FIXED` of `core/panel-tokens.js`, the other kinds resolve theme variables). The library needs real colours (it mixes
// them), so the values are read from the computed style of the page, where the variables are already resolved for the current theme.
// `read(name)` is that lookup (a test seam); a token that resolves to nothing is left out and the library's own default stays.
const { readableOn } = require('./diagram-colour');

/** The Mermaid variable each token fills (the `base` theme is the one that accepts `themeVariables`). */
const COLOUR_VARIABLES = Object.freeze({
  background: 'dg-bg',
  edgeLabelBackground: 'dg-bg',
  primaryColor: 'dg-node-fill',
  secondaryColor: 'dg-node-fill',
  tertiaryColor: 'dg-node-fill',
  mainBkg: 'dg-node-fill',
  primaryBorderColor: 'dg-node-border',
  secondaryBorderColor: 'dg-node-border',
  tertiaryBorderColor: 'dg-node-border',
  nodeBorder: 'dg-node-border',
  primaryTextColor: 'dg-text',
  secondaryTextColor: 'dg-text',
  tertiaryTextColor: 'dg-text',
  textColor: 'dg-text',
  nodeTextColor: 'dg-text',
  titleColor: 'dg-text',
  lineColor: 'dg-line',
  arrowheadColor: 'dg-line',
  defaultLinkColor: 'dg-line',
  clusterBkg: 'dg-bg',
  clusterBorder: 'dg-line',
  actorBkg: 'dg-node-fill',
  actorBorder: 'dg-node-border',
  actorTextColor: 'dg-text',
  actorLineColor: 'dg-actor-line',
  signalColor: 'dg-signal',
  signalTextColor: 'dg-text',
  labelBoxBkgColor: 'dg-node-fill',
  labelBoxBorderColor: 'dg-node-border',
  labelTextColor: 'dg-text',
  noteBkgColor: 'dg-note-fill',
  noteBorderColor: 'dg-note-border',
  noteTextColor: 'dg-text',
  activationBkgColor: 'dg-node-fill',
  activationBorderColor: 'dg-node-border',
  sequenceNumberColor: 'dg-bg',
});
/** The chart roles (gantt) as `[Mermaid variable, token]`; text on a bar is chosen from the fill (see `chartVariables`). */
const GANTT_VARIABLES = Object.freeze([
  ['taskBkgColor', 'dg-bar-fill'], ['taskBorderColor', 'dg-bar-border'],
  ['activeTaskBkgColor', 'dg-bar-active-fill'], ['activeTaskBorderColor', 'dg-bar-border'],
  ['doneTaskBkgColor', 'dg-bar-done-fill'], ['doneTaskBorderColor', 'dg-bar-done-border'],
  ['critBkgColor', 'dg-crit-fill'], ['critBorderColor', 'dg-crit-border'],
  ['todayLineColor', 'dg-today'], ['gridColor', 'dg-grid'],
  ['sectionBkgColor', 'dg-section-fill'], ['altSectionBkgColor', 'dg-section-fill-alt'], ['sectionBkgColor2', 'dg-section-fill-alt'], ['excludeBkgColor', 'dg-section-fill'],
]);
/** How many series colours the tokens hold (`dg-s1` to `dg-s6`); a diagram with more slices, branches or sections repeats them in order. */
const SERIES = 6;

/** A font list as the computed style writes it: words, spaces, commas, quotes, dots and hyphens only (it goes into the drawing's own style text). */
const FONT_LIST = /^[\w\s,"'.-]+$/;
const FALLBACK_FONT = 'sans-serif';

/** The `<name>` length token as a number of pixels, or undefined. */
const pixels = (value) => {
  const n = parseFloat(value);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/** The font list of the chat text, or the generic sans family when the page gave none or one that holds anything else. */
function fontFamily(read) {
  const value = (read('font-sans') || '').trim();
  return value && FONT_LIST.test(value) ? value : FALLBACK_FONT;
}

/** `themeVariables` for `mermaid.initialize`: `dark` is the page's dark kind (the library lightens or darkens derived colours by it). O(variables). */
function themeVariables(read, dark) {
  // The reference draws flat nodes: the library's default drop shadow is switched off.
  const variables = { darkMode: Boolean(dark), fontFamily: fontFamily(read), dropShadow: 'none' };
  for (const [variable, token] of Object.entries(COLOUR_VARIABLES)) {
    const value = (read(token) || '').trim();
    if (value) variables[variable] = value;
  }
  const size = pixels(read('dg-font-size'));
  if (size) variables.fontSize = `${size}px`;
  return { ...variables, ...chartVariables(read) };
}

/**
 * The variables of the chart types (gantt, pie, journey, timeline and kanban sections, git graph, quadrant, xy chart, state, class and ER rows):
 * the one palette of the tokens. Text on a bar, slice or section is `dg-text-light` or `dg-text-dark`, whichever reads better on that fill. O(variables).
 */
function chartVariables(read) {
  const get = (name) => (read(name) || '').trim();
  const series = Array.from({ length: SERIES }, (_, i) => get(`dg-s${i + 1}`));
  const light = get('dg-text-light');
  const dark = get('dg-text-dark');
  const onFill = (fill) => readableOn(fill, light, dark);
  const v = {};
  const set = (name, value) => { if (value) v[name] = value; };
  for (const [name, token] of GANTT_VARIABLES) set(name, get(token));
  set('taskTextColor', onFill(get('dg-bar-fill')));
  set('taskTextLightColor', onFill(get('dg-bar-fill')));
  set('taskTextDarkColor', onFill(get('dg-section-fill')));
  set('taskTextOutsideColor', get('dg-text'));
  set('taskTextClickableColor', get('dg-text'));
  set('sectionTextColor', get('dg-section-text'));
  set('ganttTitleColor', get('dg-text'));
  set('doneTaskTextColor', onFill(get('dg-bar-done-fill')));
  set('critTextColor', onFill(get('dg-crit-fill')));
  set('activeTaskTextColor', onFill(get('dg-bar-active-fill')));
  set('axisTextColor', get('dg-axis-text'));
  const at = (i) => series[i % SERIES];
  const each = (count, fn) => { for (let i = 0; i < count; i += 1) fn(i, at(i)); };
  each(12, (i, fill) => { set(`pie${i + 1}`, fill); set(`cScale${i}`, fill); set(`cScaleLabel${i}`, onFill(fill)); set(`cScalePeer${i}`, fill); });
  set('pieStrokeColor', get('dg-bg'));
  set('pieOuterStrokeColor', get('dg-line'));
  set('pieTitleTextColor', get('dg-text'));
  set('pieLegendTextColor', get('dg-text'));
  set('pieSectionTextColor', series.every((fill) => onFill(fill) === light) ? light : dark);
  set('pieOpacity', '1');
  const text = pixels(read('dg-font-size'));
  if (text) for (const name of ['pieTitleTextSize', 'pieSectionTextSize', 'pieLegendTextSize']) set(name, `${text}px`);
  each(8, (i, fill) => { set(`git${i}`, fill); set(`gitBranchLabel${i}`, onFill(fill)); set(`fillType${i}`, fill); });
  // Timeline sections draw a line under each head in the inverse colour; a journey draws its actors and faces: the accent and neutral roles, never the library's green and cream.
  each(12, (i) => set(`cScaleInv${i}`, get('dg-bar-border')));
  ['dg-bar-border', 'dg-today', 'dg-axis-text', 'dg-line', 'dg-section-text', 'dg-bar-done-border'].forEach((token, i) => set(`actor${i}`, get(token)));
  set('faceColor', get('dg-text'));
  v.packet = Object.fromEntries(Object.entries({ labelColor: get('dg-text'), titleColor: get('dg-text'), blockStrokeColor: get('dg-node-border'), blockFillColor: get('dg-node-fill'), startByteColor: get('dg-axis-text'), endByteColor: get('dg-axis-text') }).filter(([, value]) => value));
  set('commitLabelColor', get('dg-text'));
  set('commitLabelBackground', get('dg-bg'));
  set('tagLabelColor', get('dg-text'));
  set('tagLabelBackground', get('dg-node-fill'));
  set('tagLabelBorder', get('dg-node-border'));
  each(4, (i, fill) => { set(`quadrant${i + 1}Fill`, fill); set(`quadrant${i + 1}TextFill`, onFill(fill)); });
  set('quadrantPointFill', get('dg-bar-border'));
  set('quadrantPointTextFill', get('dg-text'));
  set('quadrantXAxisTextFill', get('dg-axis-text'));
  set('quadrantYAxisTextFill', get('dg-axis-text'));
  set('quadrantTitleFill', get('dg-text'));
  set('quadrantInternalBorderStrokeFill', get('dg-grid'));
  set('quadrantExternalBorderStrokeFill', get('dg-node-border'));
  set('stateBkg', get('dg-node-fill'));
  set('stateLabelColor', get('dg-text'));
  set('transitionColor', get('dg-line'));
  set('transitionLabelColor', get('dg-text'));
  set('specialStateColor', get('dg-line'));
  set('innerEndBackground', get('dg-line'));
  set('compositeBackground', get('dg-bg'));
  set('compositeTitleBackground', get('dg-node-fill'));
  set('compositeBorder', get('dg-node-border'));
  set('altBackground', get('dg-bg'));
  set('classText', get('dg-text'));
  set('attributeBackgroundColorOdd', get('dg-node-fill'));
  set('attributeBackgroundColorEven', get('dg-bg'));
  set('requirementBackground', get('dg-node-fill'));
  set('requirementBorderColor', get('dg-node-border'));
  set('requirementTextColor', get('dg-text'));
  set('relationColor', get('dg-line'));
  set('relationLabelColor', get('dg-text'));
  set('relationLabelBackground', get('dg-bg'));
  const xy = {
    backgroundColor: get('dg-bg'), titleColor: get('dg-text'), xAxisLabelColor: get('dg-axis-text'), xAxisTitleColor: get('dg-text'), xAxisTickColor: get('dg-axis-text'),
    xAxisLineColor: get('dg-axis-text'), yAxisLabelColor: get('dg-axis-text'), yAxisTitleColor: get('dg-text'), yAxisTickColor: get('dg-axis-text'), yAxisLineColor: get('dg-axis-text'),
    // Bars and lines on the box need an edge against it: the accent and the neutral light roles, not the dark series fills.
    plotColorPalette: ['dg-bar-border', 'dg-today', 'dg-axis-text', 'dg-section-text', 'dg-bar-done-border'].map(get).filter(Boolean).join(','),
  };
  if (get('dg-bg')) v.xyChart = Object.fromEntries(Object.entries(xy).filter(([, value]) => value));
  return v;
}

/** The style text added to every drawing: rounded nodes and the measured border and line widths (tokens, not numbers). */
function themeCss(read) {
  const radius = pixels(read('dg-node-radius'));
  const border = pixels(read('dg-node-border-width'));
  const line = pixels(read('dg-line-width'));
  const rules = [];
  if (radius !== undefined) rules.push(`.node rect, .actor, .labelBox, .note { rx: ${radius}px; ry: ${radius}px; }`);
  if (border !== undefined) rules.push(`.node rect, .node polygon, .node circle, .node ellipse, .node path, .actor { stroke-width: ${border}px; }`);
  if (line !== undefined) rules.push(`.edgePath .path, .flowchart-link, .messageLine0, .messageLine1, .actor-line { stroke-width: ${line}px; }`);
  const bar = pixels(read('dg-bar-border-width'));
  const today = pixels(read('dg-today-width'));
  const barRadius = pixels(read('dg-bar-radius'));
  const bars = '.task, .task0, .task1, .task2, .task3, .taskText0, .active0, .active1, .active2, .active3, .done0, .done1, .done2, .done3, .crit0, .crit1, .crit2, .crit3, .activeCrit0, .activeCrit1, .activeCrit2, .activeCrit3, .doneCrit0, .doneCrit1, .doneCrit2, .doneCrit3';
  if (bar !== undefined) rules.push(`rect:is(${bars}) { stroke-width: ${bar}px; }`);
  if (barRadius !== undefined) rules.push(`rect:is(${bars}) { rx: ${barRadius}px; ry: ${barRadius}px; }`);
  if (today !== undefined) rules.push(`.today { stroke-width: ${today}px; }`);
  // The grid lines and axis text of a gantt chart carry their own paint attributes: the style text sets them from the tokens.
  const colour = (name) => { const value = (read(name) || '').trim(); return /^[#\w(),.\s%-]+$/.test(value) ? value : ''; };
  const [grid, axis, section] = [colour('dg-grid'), colour('dg-axis-text'), colour('dg-section-text')];
  if (grid) rules.push(`.grid .tick line { stroke: ${grid}; opacity: 1; }`);
  const axisSize = pixels(read('dg-axis-size'));
  if (axis) rules.push(`.grid .tick text { fill: ${axis}; ${axisSize ? `font-size: ${axisSize}px; ` : ''}}`);
  if (section) rules.push('.sectionTitle, .sectionTitle0, .sectionTitle1, .sectionTitle2, .sectionTitle3 { fill: ' + section + '; }');
  // The library colours the text inside a bar by its class from two variables only; each state of a bar gets the text that reads on its own fill.
  const light = colour('dg-text-light');
  const dark = colour('dg-text-dark');
  const onFill = (token) => readableOn(colour(token), light, dark);
  const insideText = (names, token) => (colour(token) && light ? `${names.map((n) => `text.${n}`).join(', ')} { fill: ${onFill(token)} !important; }` : '');
  const nums = (name) => [0, 1, 2, 3].map((i) => `${name}${i}`);
  for (const rule of [
    insideText(['taskText', ...nums('taskText')], 'dg-bar-fill'),
    insideText(nums('activeText'), 'dg-bar-active-fill'),
    insideText(nums('doneText'), 'dg-bar-done-fill'),
    insideText([...nums('critText'), ...nums('activeCritText'), ...nums('doneCritText')], 'dg-crit-fill'),
  ]) if (rule) rules.push(rule);
  // The actor dots of a journey carry a black outline attribute.
  const lineColour = colour('dg-line');
  if (lineColour) rules.push(`circle[class^="actor-"] { stroke: ${lineColour}; }`);
  const bg = (read('dg-bg') || '').trim();
  // The label of an edge sits on the box fill and masks the line under it (the library draws it half transparent).
  if (bg && /^[#\w(),.\s%-]+$/.test(bg)) rules.push(`.edgeLabel rect, .labelBkg { fill: ${bg}; opacity: 1; } .edgeLabel { background-color: ${bg}; }`);
  // The library fills the 'zero' mark of an ER relationship white.
  if (bg && /^[#\w(),.\s%-]+$/.test(bg)) rules.push(`.marker circle, marker circle { fill: ${bg} !important; }`);
  rules.push('.node, .node rect, .node polygon, .actor, .label-container { filter: none !important; }');
  return rules.join(' ');
}

/** The sequence settings each token fills. */
const SEQUENCE_SPACING = Object.freeze([['actorMargin', 'dg-actor-gap'], ['noteMargin', 'dg-note-gap'], ['boxMargin', 'dg-frame-gap'], ['activationWidth', 'dg-activation-width']]);

/** Spacing of the drawing from the tokens (nodes 36 high, 28 side by side, 37 apart, actor boxes 36 high and fitted to their text, no repeated actors at the bottom). */
function diagramLayout(read) {
  const px = (name) => pixels(read(name));
  const flowchart = {};
  if (px('dg-node-pad')) flowchart.padding = px('dg-node-pad');
  // The library keeps every node at least `minNodeWidth` wide (its default is 120): 0 lets a node fit its text.
  const min = parseFloat(read('dg-node-min'));
  if (Number.isFinite(min) && min >= 0) flowchart.minNodeWidth = min;
  if (px('dg-node-gap')) flowchart.nodeSpacing = px('dg-node-gap');
  if (px('dg-rank-gap')) flowchart.rankSpacing = px('dg-rank-gap');
  // The box has its own padding (30 above, 21 below): the drawing adds none of its own (a sequence diagram keeps a little above and below, or its last arrowhead is cut).
  const margin = parseFloat(read('dg-diagram-pad'));
  if (Number.isFinite(margin) && margin >= 0) flowchart.diagramPadding = margin;
  const gantt = {};
  if (px('dg-gantt-bar-height')) gantt.barHeight = px('dg-gantt-bar-height');
  if (px('dg-gantt-bar-gap')) gantt.barGap = px('dg-gantt-bar-gap');
  if (px('dg-font-size')) Object.assign(gantt, { fontSize: px('dg-font-size'), sectionFontSize: px('dg-font-size') });
  if (px('dg-gantt-left')) gantt.leftPadding = px('dg-gantt-left');
  if (px('dg-gantt-right')) gantt.rightPadding = px('dg-gantt-right');
  const sequence = { mirrorActors: false, width: 1 };
  if (Number.isFinite(margin) && margin >= 0) Object.assign(sequence, { diagramMarginX: px('dg-sequence-pad-x') ?? margin, diagramMarginY: px('dg-sequence-pad-y') ?? margin });
  if (px('dg-message-gap')) sequence.messageMargin = px('dg-message-gap');
  if (px('dg-actor-height')) sequence.height = px('dg-actor-height');
  if (px('dg-actor-pad')) sequence.wrapPadding = px('dg-actor-pad');
  for (const [key, token] of SEQUENCE_SPACING) if (px(token)) sequence[key] = px(token);
  // The library writes messages in 16 px and names in 14 px unless told: every label is the drawing's one size.
  if (px('dg-font-size')) for (const key of ['actorFontSize', 'messageFontSize', 'noteFontSize']) sequence[key] = px('dg-font-size');
  return { flowchart, sequence, gantt };
}

/**
 * Everything the page hands the library but the `secure` list (`width` is the inner width of the box in px, for the charts that take one): the safe settings (strict, classic look, no HTML labels, no size limits), the theme
 * variables, the style text and the layout, all from the tokens. One function, so the page and the tests draw with the same options.
 */
function libraryOptions(read, dark, width) {
  const variables = themeVariables(read, dark);
  const layout = diagramLayout(read);
  // A gantt chart is drawn as wide as the box it sits in, so that it shows at scale 1 (bars, text and axis at their configured sizes) instead of being shrunk to fit.
  const side = pixels(read('dg-gantt-side')) || 0;
  if (Number.isFinite(width) && width > 2 * side) Object.assign(layout.gantt, { useWidth: Math.round((width - 2 * side) * 10) / 10, useMaxWidth: false });
  // Top level too: without it the library gives a sequence diagram's messages, names and notes its own 16 px.
  const fontSize = pixels(read('dg-font-size'));
  return {
    ...(fontSize ? { fontSize } : {}),
    startOnLoad: false, securityLevel: 'strict', look: 'classic', htmlLabels: false, flowchart: { htmlLabels: false, ...layout.flowchart }, sequence: layout.sequence, gantt: layout.gantt,
    theme: 'base', themeVariables: variables, themeCSS: themeCss(read), fontFamily: variables.fontFamily, maxTextSize: Number.MAX_SAFE_INTEGER, maxEdges: Number.MAX_SAFE_INTEGER,
  };
}

/** The reader of the page's tokens: `read('dg-line')` is the computed value of `--familiar-dg-line` on `body`. */
const tokenReader = (body, win = window) => (name) => win.getComputedStyle(body).getPropertyValue(`--familiar-${name}`);

module.exports = { libraryOptions, themeVariables, chartVariables, themeCss, diagramLayout, fontFamily, tokenReader, COLOUR_VARIABLES };
