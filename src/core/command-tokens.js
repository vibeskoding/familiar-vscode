'use strict';
// The design tokens of the command views (command-view.js; /mcp, /hooks, /config, /rewind and the others the panel draws itself), merged into the
// one `:root` block by panel-tokens.js (no `vscode` import). Ours (no reference capture; owner 2026-12-24: "they are still very flat"): the Agents
// popup's shell, a title row with a tinted icon tile, rows on one pitch with a leading icon, muted secondary text and status chips, small meters,
// a filter field for long lists. Every colour is a theme variable; a tint is a `color-mix` share of a role over the dialog surface.
const SIZES = Object.freeze({
  // The UI standard (docs/ui-standard.md, 2026-12-25): every value of the shell is a `ui-*` token. Title row: an optional 16 glyph in a 24 slot (no tinted
  // tile), 8 from the title, the command name as a small chip after it; 8 above and below, 12 at the sides.
  'cv-tile': 'var(--familiar-ui-icon-button)',
  'cv-tile-radius': 'var(--familiar-ui-control-radius)',
  'cv-tile-tint': '16%',
  'cv-title-gap': 'var(--familiar-ui-space-m)',
  'cv-head-pad-y': 'var(--familiar-ui-space-m)',
  'cv-head-pad-x': 'var(--familiar-ui-space-l)',
  // Body: the scroller keeps the scrollbar gutter on both edges, so rows highlight ui-row-inset in from both edges with or without a bar and their
  // text 12 in; one line 28, a secondary line adds its own 16.
  'cv-body-pad': 'var(--familiar-ui-space-s)',
  'cv-body-pad-x': 'calc(var(--familiar-ui-row-inset) - var(--familiar-scrollbar-width))',
  'cv-row-min': 'var(--familiar-ui-row-height)',
  'cv-row-pad-y': 'var(--familiar-ui-row-pad-y)',
  'cv-row-pad-x': 'var(--familiar-ui-row-pad-x)',
  'cv-row-gap': 'var(--familiar-ui-space-m)',
  'cv-row-radius': 'var(--familiar-ui-control-radius)',
  'cv-icon': 'var(--familiar-ui-icon)',
  'cv-label-size': 'var(--familiar-font-size)',
  'cv-label-line': 'var(--familiar-tx-body-line)',
  'cv-hint-size': 'var(--familiar-ui-small-size)',
  'cv-hint-line': 'var(--familiar-ui-small-line)',
  // Section headings: the Section role, 12 above, 4 below; the count after them is muted.
  'cv-heading-size': 'var(--familiar-ui-small-size)',
  'cv-heading-weight': 'var(--familiar-ui-title-weight)',
  'cv-heading-gap': 'var(--familiar-ui-space-l)',
  'cv-heading-gap-below': 'var(--familiar-ui-space-s)',
  // Chips: 18 high, Small text, 4 rounded; a status chip leads with a 6 dot.
  'cv-chip-height': 'var(--familiar-ui-chip-height)',
  'cv-chip-pad': 'var(--familiar-ui-chip-pad-x)',
  'cv-chip-radius': 'var(--familiar-ui-control-radius)',
  'cv-chip-size': 'var(--familiar-ui-small-size)',
  'cv-chip-gap': 'var(--familiar-ui-space-s)',
  'cv-chip-tint': '12%',
  'cv-dot': '6px',
  // A meter: 4 high under its row, rounded ends; it turns to the warning colour at 80 % (command-view.js).
  'cv-meter-height': '4px',
  'cv-meter-gap': '6px',
  'cv-meter-track-tint': '16%',
  // The number column of /rewind: wide enough for four digits in tabular figures; the rail sits ui-rail-gap from the numbers and from the text
  // (owner 2026-12-25: the text was too tight against it); the current point is an 8 dot on the rail, ringed in the surface.
  'cv-number-width': '30px',
  'cv-now-dot': '8px',
  'cv-dot-ring': '3px',
  // The filter field: an input of the standard, 26 high.
  'cv-search-height': 'var(--familiar-ui-control-height)',
  'cv-search-radius': 'var(--familiar-ui-control-radius)',
  // Empty, terminal-only and error states: a 32 tile centred above the text, 24 around it.
  'cv-empty-pad': '24px',
  'cv-empty-tile': '36px',
  'cv-empty-gap': '10px',
  // Loading: three placeholder rows; each bar is this share of the row.
  'cv-skeleton-line': '10px',
  'cv-skeleton-a': '62%',
  'cv-skeleton-b': '44%',
  'cv-skeleton-c': '71%',
  'cv-skeleton-tint': '10%',
  // The fade over the last visible row of a list that scrolls on.
  'cv-fade': '28px',
  // The rewind confirmation (rewind-dialog.js): the message as a card with a 3 rail at its start; each choice a row whose radio marks it.
  'cv-quote-rail': '3px',
  // Footer: 8 above the buttons, 12 at the sides and below.
  'cv-foot-pad': 'var(--familiar-ui-space-m)',
  // Choice groups (/autocompact sizes, /fast on and off): one segmented control of the standard.
  'cv-seg-height': 'var(--familiar-ui-control-height)',
  'cv-seg-radius': 'var(--familiar-ui-control-radius)',
});

/** Colour roles: theme variables only. */
const COLOURS = Object.freeze({
  'cv-ok': 'var(--vscode-charts-green, var(--vscode-testing-iconPassed))',
  'cv-warn': 'var(--vscode-editorWarning-foreground)',
  'cv-error': 'var(--vscode-errorForeground)',
  'cv-info': 'var(--vscode-textLink-foreground)',
  'cv-muted': 'var(--vscode-descriptionForeground)',
  // The tile hue of each view kind (command-view.js ICON_TONES): chart colours, no blue twice in a row.
  'cv-hue-purple': 'var(--vscode-charts-purple, var(--vscode-symbolIcon-methodForeground))',
  'cv-hue-orange': 'var(--vscode-charts-orange, var(--vscode-editorWarning-foreground))',
  'cv-hue-blue': 'var(--vscode-charts-blue, var(--vscode-textLink-foreground))',
  'cv-hue-green': 'var(--vscode-charts-green, var(--vscode-testing-iconPassed))',
  'cv-hue-yellow': 'var(--vscode-charts-yellow, var(--vscode-editorWarning-foreground))',
  'cv-hue-red': 'var(--vscode-charts-red, var(--vscode-errorForeground))',
  'cv-meter-fill': 'var(--vscode-progressBar-background)',
  'cv-row-hover': 'var(--vscode-list-hoverBackground)',
  'cv-search-bg': 'var(--vscode-input-background)',
  'cv-search-fg': 'var(--vscode-input-foreground)',
  'cv-search-border': 'var(--vscode-input-border, var(--vscode-widget-border))',
  'cv-placeholder': 'var(--vscode-input-placeholderForeground)',
  'cv-seg-on-bg': 'var(--vscode-button-background)',
  'cv-seg-on-fg': 'var(--vscode-button-foreground)',
});

module.exports = { SIZES, COLOURS };
