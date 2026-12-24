'use strict';
// The design tokens of the command views (command-view.js; /mcp, /hooks, /config, /rewind and the others the panel draws itself), merged into the
// one `:root` block by panel-tokens.js (no `vscode` import). Ours (no reference capture; owner 2026-12-24: "they are still very flat"): the Agents
// popup's shell, a title row with a tinted icon tile, rows on one pitch with a leading icon, muted secondary text and status chips, small meters,
// a filter field for long lists. Every colour is a theme variable; a tint is a `color-mix` share of a role over the dialog surface.
const SIZES = Object.freeze({
  // Title row: a 28 tile with a 16 glyph, 10 from the title; the command name as a small chip after the title.
  'cv-tile': '28px',
  'cv-tile-radius': '7px',
  'cv-tile-tint': '16%',
  'cv-title-gap': '10px',
  'cv-head-pad-y': '12px',
  'cv-head-pad-x': '14px',
  // Body: rows on one pitch (36 for a one-line row, the secondary line adds its own 16), 8 apart from the dialog edge.
  'cv-body-pad': '8px',
  'cv-row-min': '36px',
  'cv-row-pad-y': '6px',
  'cv-row-pad-x': '8px',
  'cv-row-gap': '10px',
  'cv-row-radius': '6px',
  'cv-icon': '16px',
  'cv-label-size': '13px',
  'cv-label-line': '18px',
  'cv-hint-size': '12px',
  'cv-hint-line': '16px',
  // Section headings: 12 px semibold, 12 above, 4 below; the count after them is muted.
  'cv-heading-size': '12px',
  'cv-heading-weight': '600',
  'cv-heading-gap': '12px',
  'cv-heading-gap-below': '4px',
  // Chips: 18 high, 11 px text, 4 rounded; a status chip leads with a 6 dot.
  'cv-chip-height': '18px',
  'cv-chip-pad': '6px',
  'cv-chip-radius': '4px',
  'cv-chip-size': '11px',
  'cv-chip-gap': '4px',
  'cv-chip-tint': '12%',
  'cv-dot': '6px',
  // A meter: 4 high under its row, rounded ends; it turns to the warning colour at 80 % (command-view.js).
  'cv-meter-height': '4px',
  'cv-meter-gap': '6px',
  'cv-meter-track-tint': '16%',
  // The number column of /rewind: wide enough for four digits in tabular figures; the current point is an 8 dot on the rail, ringed in the surface.
  'cv-number-width': '30px',
  'cv-now-dot': '8px',
  'cv-dot-ring': '3px',
  // The filter field: 30 high, the row's inset.
  'cv-search-height': '30px',
  'cv-search-radius': '6px',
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
  // The rewind confirmation (rewind-dialog.js): the message as a card with a 3 rail at its start; each choice a bordered row, the chosen one tinted.
  'cv-quote-rail': '3px',
  'cv-choice-tint': '10%',
  // Footer: 10 above and below the buttons, a divider over it.
  'cv-foot-pad': '10px',
  // Choice groups (/autocompact sizes, /fast on and off): one segmented bar, 28 high.
  'cv-seg-height': '28px',
  'cv-seg-radius': '6px',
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
