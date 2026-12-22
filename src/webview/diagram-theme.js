'use strict';
// The Mermaid theme of a diagram, from one place: the design tokens (`--familiar-dg-*`, `core/diagram-tokens.js`; the dark kind's measured
// values are in `FIXED` of `core/panel-tokens.js`, the other kinds resolve theme variables). The library needs real colours (it mixes
// them), so the values are read from the computed style of the page, where the variables are already resolved for the current theme.
// `read(name)` is that lookup (a test seam); a token that resolves to nothing is left out and the library's own default stays.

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
  const value = (read('chat-font-family') || '').trim();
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
  return variables;
}

/** The style text added to every drawing: rounded nodes and the measured border and line widths (tokens, not numbers). */
function themeCss(read) {
  const radius = pixels(read('dg-node-radius'));
  const border = pixels(read('dg-node-border-width'));
  const line = pixels(read('dg-line-width'));
  const rules = [];
  if (radius !== undefined) rules.push(`.node rect, .node .label-container, .actor, .labelBox, .note { rx: ${radius}px; ry: ${radius}px; }`);
  if (border !== undefined) rules.push(`.node rect, .node polygon, .node circle, .node ellipse, .node path, .actor { stroke-width: ${border}px; }`);
  if (line !== undefined) rules.push(`.edgePath .path, .flowchart-link, .messageLine0, .messageLine1, .actor-line { stroke-width: ${line}px; }`);
  const bg = (read('dg-bg') || '').trim();
  // The label of an edge sits on the box fill and masks the line under it (the library draws it half transparent).
  if (bg && /^[#\w(),.\s%-]+$/.test(bg)) rules.push(`.edgeLabel rect, .labelBkg { fill: ${bg}; opacity: 1; } .edgeLabel { background-color: ${bg}; }`);
  rules.push('.node, .node rect, .node polygon, .actor, .label-container { filter: none !important; }');
  return rules.join(' ');
}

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
  const sequence = { mirrorActors: false, width: 1 };
  if (Number.isFinite(margin) && margin >= 0) Object.assign(sequence, { diagramMarginX: margin, diagramMarginY: px('dg-sequence-pad-y') ?? margin });
  if (px('dg-message-gap')) sequence.messageMargin = px('dg-message-gap');
  if (px('dg-actor-height')) sequence.height = px('dg-actor-height');
  if (px('dg-actor-pad')) sequence.wrapPadding = px('dg-actor-pad');
  return { flowchart, sequence };
}

/** The reader of the page's tokens: `read('dg-line')` is the computed value of `--familiar-dg-line` on `body`. */
const tokenReader = (body, win = window) => (name) => win.getComputedStyle(body).getPropertyValue(`--familiar-${name}`);

module.exports = { themeVariables, themeCss, diagramLayout, fontFamily, tokenReader, COLOUR_VARIABLES };
