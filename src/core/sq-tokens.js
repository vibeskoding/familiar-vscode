'use strict';
// The design tokens of the side question popup (no `vscode` import): lengths as CSS custom properties under `--familiar-sq-`, every colour
// as a Visual Studio Code theme variable, never a value. `panel-tokens.js` merges them into the one `:root` block. The popup is our own
// design (LC-160 to LC-168); no capture of the reference has one, so nothing here is measured.
const SIZES = Object.freeze({
  // LC-160: the smaller of 520 and the chat area minus 32; at most 70 % of its height; radius 8; 1 px border.
  'sq-width': '520px',
  'sq-margin': '32px',
  'sq-max-height': '70%',
  'sq-radius': 'var(--familiar-ui-radius)',
  'sq-border-width': '1px',
  // LC-161: title row 36 high, title 13 px weight 600 at 12; buttons 26 square, glyph 16, 4 apart, 6 from the edge.
  // The title row of the standard (docs/ui-standard.md section 3): 8 above and below a 24 close control, the title in the Title role.
  'sq-title-height': 'calc(2 * var(--familiar-ui-space-m) + var(--familiar-ui-icon-button))',
  'sq-title-size': 'var(--familiar-ui-title-size)',
  'sq-title-weight': 'var(--familiar-ui-title-weight)',
  'sq-title-pad': 'var(--familiar-ui-space-l)',
  'sq-button-size': 'var(--familiar-ui-icon-button)',
  'sq-button-gap': '4px',
  'sq-button-inset': 'var(--familiar-ui-space-m)',
  'sq-icon-size': 'var(--familiar-ui-icon)',
  // LC-162: body padding 12; question 13 px weight 600; answer 6 below it; 16 between exchanges; earlier ones at 60 % in 28 high buttons.
  'sq-body-pad': '12px',
  'sq-text-size': 'var(--familiar-font-size)',
  'sq-answer-gap': '6px',
  'sq-exchange-gap': '16px',
  'sq-earlier-opacity': '0.6',
  'sq-earlier-height': '28px',
  'sq-small-size': 'var(--familiar-ui-small-size)',
  'sq-older-gap': '8px',
  'sq-row-radius': 'var(--familiar-ui-control-radius)',
  // LC-163: the note row sits 8 below the answer.
  'sq-note-gap': '8px',
  // LC-164: field row 44 high with 8 padding; field 28 high; Ask 52 wide; 8 apart.
  'sq-field-row': '44px',
  'sq-field-pad': '8px',
  'sq-field-height': 'var(--familiar-ui-control-height)',
  'sq-ask-width': '52px',
  'sq-field-gap': '8px',
  // LC-165, LC-166: the asking mark and its text 8 apart; example buttons 28 high, 6 apart.
  'sq-asking-gap': '8px',
  'sq-example-height': '28px',
  'sq-example-gap': '6px',
  'sq-example-pad': '12px',
  // LC-167, LC-168: reason line and undo bar 28 high.
  'sq-line-height': '28px',
  'sq-undo-height': '28px',
  'sq-undo-inset': '12px',
  'sq-error-glyph': '14px',
  'sq-scrollbar-width': '5px',
  'sq-scrollbar-radius': '3px',
  // Above the pinned prompt bar and the Bookmarks pane (FC-CGP-05), below the composer's own menus.
  'sq-layer': '5',
  // Our own: the quoted selection above the field, at most three lines.
  'sq-context-lines': '3',
});

const COLOURS = Object.freeze({
  'sq-bg': 'var(--vscode-quickInput-background)',
  'sq-fg': 'var(--vscode-quickInput-foreground, var(--vscode-foreground))',
  'sq-border': 'var(--vscode-widget-border, var(--vscode-editorWidget-border))',
  'sq-shadow': 'var(--vscode-widget-shadow)',
  'sq-hover': 'var(--vscode-list-hoverBackground)',
  'sq-input-bg': 'var(--vscode-input-background)',
  'sq-input-border': 'var(--vscode-input-border, var(--vscode-widget-border))',
  'sq-input-fg': 'var(--vscode-input-foreground)',
  'sq-placeholder': 'var(--vscode-input-placeholderForeground)',
  'sq-button-bg': 'var(--vscode-button-background)',
  'sq-button-fg': 'var(--vscode-button-foreground)',
  'sq-button-hover': 'var(--vscode-button-hoverBackground)',
  'sq-undo-bg': 'var(--vscode-editorWidget-background)',
  'sq-link': 'var(--vscode-textLink-foreground)',
  'sq-error': 'var(--vscode-errorForeground)',
});

module.exports = { SIZES, COLOURS };
