'use strict';
// The design tokens of a Mermaid diagram in a reply and of the separate diagram panel (no `vscode` import): lengths as CSS custom
// properties under `--familiar-dg-` (the box and the drawing) and `--familiar-dgv-` (the panel), every colour as a Visual Studio Code
// theme variable, never a value. `panel-tokens.js` merges them into the one `:root` block, and its FIXED table holds the measured dark
// values of the `dg-` colours. The box and the drawing are measured from the reference (contract rows LC-279 to LC-284, dark, CSS px, +/- 1);
// the separate panel is our own design (the reference shows only the glyph that opens it): "ours" below.
const SIZES = Object.freeze({
  // Box: a code box of the UI standard (docs/ui-standard.md section 7, 2026-12-25): its radius, and a header row with the actions at the right
  // instead of an action band inside a 30 px top padding; the glyphs are the standard's 16. The drawing is centred at its own size, never stretched.
  'dg-border-width': '1px',
  'dg-radius': 'var(--familiar-ui-radius)',
  'dg-action-gap': '2px',
  'dg-icon-size': 'var(--familiar-ui-icon)',
  // The drawing: UI sans, a step under the chat's 14 px body text (owner, 2026-12-23), nodes with radius 4 and 1 px borders, 1 px edges.
  'dg-font-size': '13px',
  'dg-node-radius': '4px',
  'dg-node-border-width': '1px',
  // Layout (LC-281): the reference pads text 20.6 sideways and 8 above and below, nodes 36 high, 28 side by side, 36.7 apart, actor boxes 64 x 36 fitted to the text.
  // The library pads a node by 2 x this sideways and 1 x above and below: 10 gives 36 high and text + 40 wide (79 for "Attach"); its minimum node width (120) is switched off.
  'dg-node-pad': '10px',
  'dg-node-min': '0px',
  'dg-actor-pad': '12px',
  'dg-diagram-pad': '0px',
  // Room for the number circle of the last message and for the stroke of the outer boxes.
  'dg-sequence-pad-y': '12px',
  'dg-sequence-pad-x': '2px',
  // A sequence diagram, tight (owner, 2026-12-23): the gap between messages, between actor boxes, round a note and a frame.
  'dg-message-gap': '30px',
  'dg-actor-gap': '32px',
  'dg-note-gap': '8px',
  'dg-frame-gap': '8px',
  'dg-activation-width': '8px',
  'dg-node-gap': '28px',
  'dg-rank-gap': '37px',
  'dg-actor-height': '32px',
  'dg-line-width': '1.5px',
  // Charts (spec-diff3, LC-370 to LC-379): gantt bars with a 2 px bright border, a 2 px today line and a radius of 2.
  'dg-bar-border-width': '2px',
  'dg-today-width': '2px',
  'dg-bar-radius': '2px',
  // Gantt (LC-370 to LC-379): bars 21 high on a pitch of 26, text 14 (axis 12).
  'dg-gantt-bar-height': '21px',
  'dg-gantt-bar-gap': '5px',
  'dg-axis-size': '12px',
  // The chart sits 30 inside the box on each side (bands 30.0 from the left, 30.4 from the right); in its own coordinates the earliest bar starts at 69 and the plot ends 10.6 before the right edge.
  'dg-gantt-side': '30px',
  'dg-gantt-left': '69px',
  'dg-gantt-right': '10.6px',
  // The one line above a box that holds the source or an error: the box's own side padding (ours).
  'dg-side-pad': '12px',
  // The height of an HTML page shown in a reply; the page scrolls inside it.
  'dg-frame-height': '320px',
  // ---- The separate panel (ours) ----
  'dgv-bar-gap': '4px',
  'dgv-bar-pad': '6px',
  // The buttons of the preview, image viewer and plan review tabs are the UI standard's (docs/ui-standard.md section 4).
  'dgv-button-height': 'var(--familiar-ui-control-height)',
  'dgv-button-pad': 'var(--familiar-ui-button-pad-x)',
  'dgv-button-radius': 'var(--familiar-ui-control-radius)',
  'dgv-level-width': '52px',
  'dgv-stage-pad': '16px',
  'dgv-source-pad': '16px',
});

/** Colour roles: theme variables only; the dark kind's measured values are in FIXED (panel-tokens.js), these are the fallbacks of every other kind. */
const COLOURS = Object.freeze({
  // The box: a step lighter than the panel in the reference's dark theme.
  'dg-bg': 'var(--vscode-textCodeBlock-background)',
  'dg-border': 'var(--vscode-editorWidget-border)',
  // The drawing: node fill and border, text, edges and arrowheads, the lifelines of a sequence diagram, notes and groups (ours: not in the capture).
  'dg-node-fill': 'var(--vscode-editorWidget-background)',
  // The description colour, not the widget border: in light and contrast themes the border vanished into the box.
  'dg-node-border': 'var(--vscode-descriptionForeground)',
  'dg-text': 'var(--vscode-foreground)',
  'dg-line': 'var(--vscode-descriptionForeground)',
  'dg-actor-line': 'var(--vscode-descriptionForeground)',
  'dg-note-fill': 'var(--vscode-editorWidget-background)',
  'dg-note-border': 'var(--vscode-editorWidget-border)',
  // The "Show source" link and the action glyphs.
  'dg-action': 'var(--vscode-descriptionForeground)',
  'dg-underline': 'var(--vscode-descriptionForeground)',
  // Message lines of a sequence diagram (the reference draws them in the text colour, not the edge grey).
  'dg-signal': 'var(--vscode-foreground)',
  // ---- Charts (gantt, pie, journey, timeline, git graph, quadrant, xy chart): one palette, a steel-blue family with a bright blue emphasis, neutral
  // greys for grid and axes, and the existing red role for today and critical items. In a dark theme the measured values are in FIXED; elsewhere the
  // fallbacks are theme variables. The text on a fill is chosen at render time from `dg-text-light` and `dg-text-dark` (diagram-colour.js).
  'dg-bar-fill': 'var(--vscode-button-background)',
  'dg-bar-border': 'var(--vscode-focusBorder)',
  'dg-bar-active-fill': 'var(--vscode-button-hoverBackground)',
  'dg-bar-done-fill': 'var(--vscode-button-secondaryBackground)',
  'dg-bar-done-border': 'var(--vscode-editorWidget-border)',
  'dg-crit-fill': 'var(--vscode-inputValidation-errorBackground)',
  'dg-crit-border': 'var(--vscode-errorForeground)',
  'dg-today': 'var(--vscode-errorForeground)',
  'dg-grid': 'var(--vscode-editorWidget-border)',
  'dg-section-fill': 'var(--vscode-editorWidget-background)',
  'dg-section-fill-alt': 'var(--vscode-textCodeBlock-background)',
  'dg-axis-text': 'var(--vscode-descriptionForeground)',
  'dg-section-text': 'var(--vscode-foreground)',
  'dg-text-light': 'var(--vscode-button-foreground)',
  'dg-text-dark': 'var(--vscode-foreground)',
  // Not the button fill: it is black in the dark contrast theme, on a black box.
  'dg-s1': 'var(--vscode-focusBorder)',
  'dg-s2': 'var(--vscode-charts-blue)',
  'dg-s3': 'var(--vscode-charts-purple)',
  'dg-s4': 'var(--vscode-charts-green)',
  'dg-s5': 'var(--vscode-charts-orange)',
  'dg-s6': 'var(--vscode-charts-red)',
});

module.exports = { SIZES, COLOURS };
