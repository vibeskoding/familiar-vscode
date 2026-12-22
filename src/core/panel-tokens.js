'use strict';
// The design tokens of the Familiar chat panel (no `vscode` import): the measured values of contract layout-contract.md 0.2 as CSS
// custom properties under `--familiar-`, and every colour as a Visual Studio Code theme variable (`--vscode-*`), never a value.
// The panel's stylesheet uses only these names; the host writes them into the page, so there is one source for each number.
// Contract rows are named in the comments (LC-nnn). Values marked "ours" are our design where the contract has no capture.

/** Lengths and other plain values. */
const SIZES = Object.freeze({
  'font-family': 'var(--vscode-font-family)',
  'font-size': 'var(--vscode-font-size)',
  'divider-width': '1px',
  'focus-width': '1px',
  // Dimmed by 40 % (LC-023, ours): opacity 0.6.
  'disabled-opacity': '0.6',
  // Transcript column (LC-002, LC-004): capped near 775, the area minus about 25 on each side below the cap.
  'column-max': '775px',
  'column-margin': '25px',
  // Header (LC-010 to LC-023, LC-025).
  'header-height': '36px',
  'header-title-size': '13px',
  'header-title-weight': '600',
  'header-pill-height': '22px',
  'header-pill-pad-x': '5px',
  'header-pill-radius': '4px',
  'header-pill-size': '12px',
  'header-figure-gap': '8px',
  'header-pill-gap': '6px',
  'header-button-size': '28px',
  'header-button-pitch': '30px',
  'header-button-radius': '5px',
  'header-icon-size': '16px',
  // Distance of the last glyph centre from the column edge (LC-012), and with the pane open from the panel edge (LC-025).
  'header-glyph-inset-column': '7px',
  'header-glyph-inset-wide': '28px',
  'header-title-inset-wide': '11px',
  // Bookmarks pane (LC-120, LC-121).
  'pane-width': '362px',
  'pane-header-height': '30px',
  'pane-icon-inset': '17px',
  'pane-title-gap': '6px',
  'pane-body-pad': '12px',
  // History popover (ours, re-check in E9): under the title row, as wide as the Bookmarks pane, never wider than the panel less the column margins.
  'history-width': '362px',
  'history-max-height': '320px',
  'history-row-height': '28px',
  'history-pad': '4px',
  'history-gap': '8px',
  'history-radius': '6px',
  'history-shadow': '0 2px 8px',
});

/** Colour roles (layout contract section 11): theme variables only. */
const COLOURS = Object.freeze({
  fg: 'var(--vscode-foreground)',
  muted: 'var(--vscode-descriptionForeground)',
  icon: 'var(--vscode-icon-foreground)',
  bg: 'var(--vscode-editor-background)',
  divider: 'var(--vscode-panel-border)',
  'pill-border': 'var(--vscode-editorWidget-border)',
  added: 'var(--vscode-gitDecoration-addedResourceForeground)',
  removed: 'var(--vscode-gitDecoration-deletedResourceForeground)',
  hover: 'var(--vscode-toolbar-hoverBackground)',
  pressed: 'var(--vscode-toolbar-activeBackground)',
  // Toggled-on glyph (LC-026): the accent colour; contract names no variable, a link colour keeps contrast in every theme.
  accent: 'var(--vscode-textLink-foreground)',
  focus: 'var(--vscode-focusBorder)',
  // History popover: the editor widget look, the list selection colours and the input colours of the theme.
  'widget-bg': 'var(--vscode-editorWidget-background)',
  'widget-fg': 'var(--vscode-editorWidget-foreground)',
  shadow: 'var(--vscode-widget-shadow)',
  'list-hover': 'var(--vscode-list-hoverBackground)',
  'list-active-bg': 'var(--vscode-list-activeSelectionBackground)',
  'list-active-fg': 'var(--vscode-list-activeSelectionForeground)',
  'input-bg': 'var(--vscode-input-background)',
  'input-fg': 'var(--vscode-input-foreground)',
  'input-border': 'var(--vscode-input-border)',
});

/** Panel width in CSS px below which the Bookmarks pane covers the chat area instead of sitting beside it (FC-BMK-11, ours). */
const PANE_OVERLAY_BELOW_PX = 640;

const PREFIX = '--familiar-';
const ALL = Object.freeze({ ...SIZES, ...COLOURS });
/** A literal colour (hex, a colour function) or the reference's terracotta; none may appear in a token, a stylesheet or markup. */
const COLOUR_LITERAL = /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\(/;

/** The full custom property name of token `name`. */
const prop = (name) => `${PREFIX}${name}`;

/** `:root { --familiar-...: ...; }`, one property per token, in a stable order. O(tokens). */
function toCss() {
  const lines = Object.entries(ALL).map(([name, value]) => `  ${prop(name)}: ${value};`);
  return `:root {\n${lines.join('\n')}\n}\n`;
}

/** The literal colours found in `source` (a stylesheet, markup or script text); empty when there is none. */
function literalColours(source) {
  return String(source).match(new RegExp(COLOUR_LITERAL, 'g')) || [];
}

module.exports = { SIZES, COLOURS, ALL, PANE_OVERLAY_BELOW_PX, PREFIX, prop, toCss, literalColours };
