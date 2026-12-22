'use strict';
// The design tokens of the decision digest: the footer chip, the dialog and the row shared with the inline card (no `vscode` import), merged
// into the one `:root` block by panel-tokens.js. Sizes follow section 5 and 8 of docs/chat-panel/design/decision-digest.md (buttons 26 high, a
// 7 px dot, a dialog 480 wide, pages of 12 options and 50 rows); the dialog frame reuses the Agents popup tokens. Every colour is an existing theme
// variable (no literal and no new FIXED value: the digest has no measured reference).
const SIZES = Object.freeze({
  'dgs-button-height': '26px',
  'dgs-button-min': '26px',
  'dgs-button-pad-x': '10px',
  'dgs-button-gap': '6px',
  'dgs-button-radius': '4px',
  'dgs-chip-height': '26px',
  'dgs-chip-min': '28px',
  'dgs-chip-gap': '5px',
  'dgs-dot': '7px',
  'dgs-small-size': '12px',
  'dgs-id-size': '12px',
  'dgs-row-pad-y': '8px',
  'dgs-row-gap': '4px',
  'dgs-section-height': '26px',
  'dgs-new-height': '28px',
  'dgs-line-clamp': '6',
  'dgs-fade-ms': '120ms',
  'dgs-collapse-ms': '80ms',
});

const COLOURS = Object.freeze({
  'dgs-dot': 'var(--vscode-editorWarning-foreground)',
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
});

module.exports = { SIZES, COLOURS };
