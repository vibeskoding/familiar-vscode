'use strict';
// The design tokens of the card region (no `vscode` import): lengths as CSS custom properties under `--familiar-crd-`, and every colour as a
// Visual Studio Code theme variable, never a value. `panel-tokens.js` merges them into the one `:root` block, so cards.css uses only
// names from this table. Values marked "ours" are our design (FC-CRD-07: the other cards follow the permission card at the same size).
const SIZES = Object.freeze({
  // The block of verbatim input scrolls inside 160 high and is never cut (FC-CRD-10).
  'crd-input-height': '160px',
  'crd-preview-height': '120px',
  // The region above the composer takes at most this much of the panel; longer lists scroll (ours).
  'crd-region-max-height': '45vh',
  'crd-radius': '8px',
  'crd-pad': '12px',
  'crd-gap': '8px',
  'crd-option-height': '28px',
  'crd-small-size': '12px',
  'crd-chip-pad': '4px',
  'crd-dot-size': '8px',
  'crd-icon-size': '16px',
  'crd-border-width': '1px',
  'crd-mono-family': 'var(--vscode-editor-font-family)',
});

const COLOURS = Object.freeze({
  'crd-bg': 'var(--vscode-editorWidget-background)',
  'crd-border': 'var(--vscode-editorWidget-border)',
  'crd-warn': 'var(--vscode-editorWarning-foreground)',
  'crd-danger': 'var(--vscode-errorForeground)',
  'crd-code-bg': 'var(--vscode-textCodeBlock-background)',
  'crd-chip-bg': 'var(--vscode-badge-background)',
  'crd-chip-fg': 'var(--vscode-badge-foreground)',
  'crd-option-hover': 'var(--vscode-list-hoverBackground)',
  'crd-option-border': 'var(--vscode-button-secondaryBackground)',
  'crd-primary-bg': 'var(--vscode-button-background)',
  'crd-primary-fg': 'var(--vscode-button-foreground)',
  'crd-primary-hover': 'var(--vscode-button-hoverBackground)',
  'crd-input-bg': 'var(--vscode-input-background)',
  'crd-input-fg': 'var(--vscode-input-foreground)',
  'crd-input-border': 'var(--vscode-input-border, var(--vscode-editorWidget-border))',
  'crd-added': 'var(--vscode-gitDecoration-addedResourceForeground)',
  'crd-removed': 'var(--vscode-gitDecoration-deletedResourceForeground)',
});

module.exports = { SIZES, COLOURS };
