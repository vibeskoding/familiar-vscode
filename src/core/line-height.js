'use strict';
// The line height of the chat transcript (setting `familiar.chatLineHeight`, no `vscode` import): one multiple of the 14 px body size from which
// every text line pitch and every vertical gap of the transcript follows, so their ratios stay as designed (owner, 2026-12-25). Font sizes never
// change; a row that is a click target is never shorter than `target-min`. The values at the default are the token table's own (panel-tokens.js),
// so the default emits nothing. Time and space O(scaled tokens).
const tokens = require('./panel-tokens');

const DEFAULT = 1.4;
const MIN = 1.2;
const MAX = 1.8;
/** The body size the multiple applies to (the token table's, LC-TYPE-04). */
const BODY_PX = Number.parseFloat(tokens.SIZES['font-size']);

/** Text line pitches: whole pixels, so a clamp of N lines cuts on a line boundary. `tx-code-line` is the one mono line of every code surface (docs/ui-standard.md). */
const LINES = Object.freeze(['tx-body-line', 'tx-quote-line', 'tx-code-line', 'tx-note-line', 'tx-path-line']);
/** Vertical gaps and paddings of the transcript, scaled with the lines. */
const GAPS = Object.freeze(['tx-para-gap', 'tx-leadin-gap', 'tx-heading-gap', 'tx-after-heading', 'tx-list-gap', 'tx-reply-gap', 'tx-group-gap', 'tx-turn-gap',
  'tx-turn-end-gap', 'tx-user-gap', 'tx-user-row', 'tx-quote-gap', 'tx-quote-pad-y', 'tx-table-after-gap', 'tx-cell-pad-y', 'tx-th-pad-y', 'tx-bubble-pad-y',
  'tx-fence-pad-y', 'tx-block-pad-y', 'tx-block-gap', 'tx-action-gap', 'tx-pinned-top']);
/** Rows that are click targets: scaled, but never under the target size. */
const ROWS = Object.freeze(['tx-group-height', 'tx-row-pitch', 'tx-agent-pitch']);
/** The unitless line height of headings follows the multiple itself. */
const HEADING_LINE = 'tx-heading-line';

/** `value` when it is a number in [MIN, MAX], else the default (a missing, non-number or out-of-range setting). */
function normalize(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= MIN && value <= MAX ? value : DEFAULT;
}

const px = (name) => Number.parseFloat(tokens.SIZES[name]);
const tenth = (value) => Math.round(value * 10) / 10;

/**
 * `{ token name: CSS value }` for line height `multiple` (normalized first): the tokens whose value differs from the table, so the default gives `{}`.
 * The body line is the body size times the multiple in whole pixels (20 at 1.4); everything else scales by the multiple over the default.
 */
function lineTokens(multiple) {
  const m = normalize(multiple);
  if (m === DEFAULT) return {};
  const k = m / DEFAULT;
  const target = px('target-min');
  const out = { 'tx-body-line': `${Math.round(BODY_PX * m)}px`, [HEADING_LINE]: String(tenth(m)) };
  for (const name of LINES) if (name !== 'tx-body-line') out[name] = `${Math.round(px(name) * k)}px`;
  for (const name of GAPS) out[name] = `${tenth(px(name) * k)}px`;
  for (const name of ROWS) out[name] = `${Math.max(target, Math.round(px(name) * k))}px`;
  // The room around a quiet row's text follows the row, in whole pixels (the table's 5 in 24).
  out['tx-quiet-room'] = `${Math.floor((Number.parseFloat(out['tx-row-pitch']) - px('tx-quiet-size')) / 2)}px`;
  return out;
}

/** `:root { ... }` with the tokens of `multiple`, for the page's head; empty at the default. */
function lineHeightCss(multiple) {
  const entries = Object.entries(lineTokens(multiple));
  return entries.length ? `:root {\n${entries.map(([name, value]) => `  ${tokens.prop(name)}: ${value};`).join('\n')}\n}\n` : '';
}

/** Every token name the setting may change (the page clears them all before it applies a new value). */
const SCALED = Object.freeze([...LINES, ...GAPS, ...ROWS, HEADING_LINE, 'tx-quiet-room']);

module.exports = { DEFAULT, MIN, MAX, SCALED, normalize, lineTokens, lineHeightCss };
