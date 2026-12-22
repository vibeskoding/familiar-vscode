'use strict';
// The design tokens of the session-level states (no `vscode` import): the new-session welcome, the starting and loading lines, the read-only
// line, the deleted-session state and the version-drift marks. Lengths are CSS custom properties under `--familiar-ses-`; every colour is a
// Visual Studio Code theme variable, never a value. `panel-tokens.js` merges this table into the one `:root` block. Rows named LC-nnn are
// in layout-contract.md; the others are our design (the contract has no capture of these states).
const SIZES = Object.freeze({
  // Welcome (FC "Empty (new session)", ours): the art is 48 across, the heading 13 px weight 600 and the line 13 px, both muted.
  'ses-art-size': '48px',
  'ses-art-stroke': '1.5',
  'ses-text-gap': '4px',
  'ses-art-gap': '12px',
  'ses-link-gap': '10px',
  'ses-text-size': '13px',
  'ses-small-size': '12px',
  // The loading glyph (icon-map: status line while loading, 12 px) and its turn; it keeps turning under reduced motion (icon-map).
  'ses-spinner-size': '12px',
  'ses-spinner-gap': '8px',
  'ses-spinner-turn': '0.9s',
  // LC-189 deleted session and the read-only line (same slot and box, LC-190): 56 high, 1 px border, 12 inset; button 24 high; the
  // centred form has a 24 glyph, the sentence 8 below and the button 12 below.
  'ses-slot-height': '56px',
  'ses-slot-pad': '12px',
  'ses-slot-radius': '8px',
  'ses-slot-gap': '12px',
  'ses-button-height': '24px',
  'ses-button-pad': '10px',
  'ses-button-radius': '4px',
  'ses-glyph-size': '24px',
  'ses-glyph-gap': '8px',
  'ses-button-gap': '12px',
  // LC-193 version drift: the dot is 6 across, 2 inset from the upper right of its button; the opened text is indented 28.
  'ses-drift-dot': '6px',
  'ses-drift-inset': '2px',
  'ses-drift-indent': '28px',
});

const COLOURS = Object.freeze({
  'ses-muted': 'var(--vscode-descriptionForeground)',
  'ses-border': 'var(--vscode-editorWidget-border, var(--vscode-widget-border))',
  'ses-fg': 'var(--vscode-foreground)',
  'ses-link': 'var(--vscode-textLink-foreground)',
  'ses-focus': 'var(--vscode-focusBorder)',
  // LC-193: the drift dot and the Support row's glyph.
  'ses-info': 'var(--vscode-notificationsInfoIcon-foreground)',
  'ses-button-hover': 'var(--vscode-toolbar-hoverBackground)',
});

module.exports = { SIZES, COLOURS };
