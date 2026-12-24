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
  // The least room the card region keeps while it holds a card: its header line and the four choices of a permission card (4 x 25 + the header line + a gap; the rest of
  // the card scrolls, the choices stay in view), so Allow, Deny and the others are never out of reach.
  'crd-min-height': '130px',
  // What the request's own scroll area keeps when the choices need the room: three lines.
  'crd-scroll-min': '48px',
  // LC-065: one pixel accent border (radius 12, the composer's, UI overhaul); LC-066: rows 25 high, selected row radius 5; LC-175: bar 32 high, radius 8; LC-177: collapsed line 28 high.
  'crd-radius': '12px',
  // Controls of the UI standard (docs/ui-standard.md section 4): 26 high on a 4 radius. The card keeps the composer's 12 corner it stands on.
  'crd-option-radius': 'var(--familiar-ui-control-radius)',
  'crd-bar-radius': 'var(--familiar-ui-radius)',
  'crd-bar-height': '32px',
  'crd-button-height': '24px',
  'crd-line-height': '28px',
  'crd-head-glyph-size': '16px',
  'crd-state-glyph-size': '14px',
  'crd-small-glyph-size': '12px',
  'crd-pad': '12px',
  'crd-gap': '8px',
  // LC-245: the waiting strip is 16 to 18 high, a 12 glyph 6 before its text, its bottom edge 6 above the composer box, its glyph 12 inside the box's left edge.
  'crd-notice-gap': '6px',
  'crd-log-count-size': '9px',
  'crd-log-count-line': '11px',
  'crd-log-count-pad': '2px',
  'crd-notice-line': '16px',
  'crd-option-height': 'var(--familiar-ui-control-height)',
  'crd-small-size': 'var(--familiar-ui-small-size)',
  'crd-chip-pad': '4px',
  'crd-dot-size': '8px',
  'crd-icon-size': 'var(--familiar-ui-icon)',
  'crd-border-width': '1px',
  // Scrollbars of the card region and its code blocks (LC-006): 5 wide, a rounded thumb, no arrows and no track.
  'crd-scrollbar-width': '5px',
  'crd-scrollbar-radius': '3px',
  'crd-fold-glyph-size': '12px',
});

const COLOURS = Object.freeze({
  'crd-bg': 'var(--vscode-editorWidget-background)',
  'crd-border': 'var(--vscode-focusBorder)',
  'crd-bar-border': 'var(--vscode-editorWidget-border)',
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
  'crd-added-bg': 'var(--vscode-diffEditor-insertedLineBackground)',
  'crd-removed-bg': 'var(--vscode-diffEditor-removedLineBackground)',
  'crd-scrollbar-thumb': 'var(--vscode-scrollbarSlider-background)',
  'crd-scrollbar-thumb-hover': 'var(--vscode-scrollbarSlider-hoverBackground)',
  'crd-removed': 'var(--vscode-gitDecoration-deletedResourceForeground)',
});

module.exports = { SIZES, COLOURS };
