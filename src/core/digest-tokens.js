'use strict';
// The design tokens of the decision digest: the footer chip, the dialog and the row shared with the inline card (no `vscode` import), merged
// into the one `:root` block by panel-tokens.js. Sizes follow section 5 and 8 of docs/chat-panel/design/decision-digest.md (buttons 26 high, a
// 7 px dot, a dialog 480 wide, pages of 12 options and 50 rows); the dialog frame reuses the Agents popup tokens. Every colour is an existing theme
// variable (no literal and no new FIXED value: the digest has no measured reference).
const SIZES = Object.freeze({
  'dgs-button-height': 'var(--familiar-ui-control-height)',
  'dgs-button-min': 'var(--familiar-ui-control-height)',
  'dgs-button-pad-x': 'var(--familiar-ui-button-pad-x)',
  'dgs-button-gap': '6px',
  'dgs-button-radius': 'var(--familiar-ui-control-radius)',
  'dgs-dot': '7px',
  'dgs-small-size': 'var(--familiar-ui-small-size)',
  'dgs-row-pad-y': '6px',
  'dgs-row-gap': '4px',
  'dgs-new-height': 'var(--familiar-ui-control-height)',
  'dgs-badge-size': '14px',
  'dgs-badge-inset': '1px',
  'dgs-badge-font': '10px',
  'dgs-act-pad': '4px',
  'dgs-line-clamp': '3',
  'dgs-act-icon': '14px',
});

const COLOURS = Object.freeze({
  'dgs-primary-bg': 'var(--vscode-button-background)',
  'dgs-primary-fg': 'var(--vscode-button-foreground)',
  'dgs-primary-hover': 'var(--vscode-button-hoverBackground)',
  'dgs-secondary-bg': 'var(--vscode-button-secondaryBackground)',
  'dgs-secondary-fg': 'var(--vscode-button-secondaryForeground)',
  'dgs-secondary-hover': 'var(--vscode-button-secondaryHoverBackground)',
  'dgs-outline': 'var(--vscode-button-border, var(--vscode-widget-border))',
  'dgs-contrast': 'var(--vscode-contrastActiveBorder, transparent)',
  'dgs-contrast-border': 'var(--vscode-contrastBorder, transparent)',
  'dgs-chip-bg': 'var(--vscode-badge-background)',
  'dgs-chip-fg': 'var(--vscode-badge-foreground)',
  'dgs-divider': 'var(--vscode-editorWidget-border)',
  'dgs-input-bg': 'var(--vscode-input-background)',
  'dgs-input-fg': 'var(--vscode-input-foreground)',
});

module.exports = { SIZES, COLOURS };
