'use strict';
// The design tokens of the Agents pane (no `vscode` import), merged into the one `:root` block by panel-tokens.js. Sizes follow layout
// contract LC-191 (rows 28 on a 28 pitch, indent 16, mark 8, tally 12, section header 26, call rows 24, buttons 24, prompt at most 120);
// the second line of a row (the last action, asked by the owner on 2026-12-22) and the output box are our own additions. The pane's frame,
// header and scrollbars are the Bookmarks pane's tokens. Every colour is an existing role of panel-tokens.js (no new colour here).
const SIZES = Object.freeze({
  'agt-row-height': '28px',
  'agt-row-two-height': '44px',
  'agt-indent': '16px',
  'agt-mark': '8px',
  'agt-small-size': '12px',
  'agt-section-height': '26px',
  'agt-call-pitch': '24px',
  'agt-button-height': '24px',
  'agt-button-gap': '8px',
  'agt-button-pad-x': '10px',
  'agt-button-radius': '4px',
  'agt-prompt-max': '120px',
  'agt-calls-max': '168px',
  'agt-output-max': '240px',
  'agt-row-pad': '7px',
  'agt-row-radius': '4px',
  'agt-sub-max': '320px',
  'agt-sub-indent': '20px',
  'agt-gap-small': '4px',
  // UNMEASURED motion (the reference's agent mark is not recorded): our own slow pulse; off under reduced motion.
  'agt-pulse': '1.6s',
  'agt-pulse-low': '0.55',
});

module.exports = { SIZES, COLOURS: Object.freeze({}) };
