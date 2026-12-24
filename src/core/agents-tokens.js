'use strict';
// The design tokens of the Agents popup (no `vscode` import), merged into the one `:root` block by panel-tokens.js. Measured values of contract
// layout section 19 (LC-320 to LC-336, owner captures S28 to S38, sampled 2026-12-22): a dialog 560 wide (the transcript view 1000), centred in the
// panel and at most 70 % of its height (owner, 2026-12-23), radius 7; title 16 / 600 on a 24 pitch; rows two lines on a 19.5 pitch, 51 apart; the tree
// line at 21.8, the dot centre at 39.7, the figures ending 43.6 from the right, the chevron centred 32.7 from it. The measured dark colours are
// FIXED values in panel-tokens.js; every colour role here keeps a theme variable as its fallback for the other theme kinds.
// The list is one line per row (owner, 2026-12-22), and a mark says the state by colour alone, with the owner-locked status colours of
// docs/status-icons.md (fixed per theme kind in panel-tokens.js; agents.test.js keeps them equal to the sidebar's).
const SIZES = Object.freeze({
  // Frame (LC-320, LC-322, LC-333). The shell (radius, insets, title row, text, buttons) follows the UI standard (docs/ui-standard.md, 2026-12-25)
  // and is written as its `ui-*` tokens; the list geometry below stays as measured.
  'agt-width': '560px',
  'agt-width-wide': '1000px',
  'agt-margin': '32px',
  'agt-max-height': '70%',
  'agt-radius': 'var(--familiar-ui-radius)',
  'agt-layer': '10',
  'agt-backdrop-alpha': '50%',
  'agt-shadow': '0 4px 12px',
  'agt-pad': 'var(--familiar-ui-space-l)',
  'agt-pad-end': 'var(--familiar-ui-space-l)',
  // Title row and header (LC-323, LC-324, LC-328).
  'agt-title-size': 'var(--familiar-ui-title-size)',
  'agt-title-weight': 'var(--familiar-ui-title-weight)',
  'agt-title-line': 'var(--familiar-tx-body-line)',
  'agt-title-line-wrap': 'var(--familiar-tx-body-line)',
  'agt-title-top': 'calc(var(--familiar-ui-space-m) + (var(--familiar-ui-icon-button) - var(--familiar-tx-body-line)) / 2)',
  'agt-text-size': 'var(--familiar-font-size)',
  'agt-main-size': '14px',
  'agt-small-size': 'var(--familiar-ui-small-size)',
  'agt-line': 'var(--familiar-tx-body-line)',
  'agt-head-gap': 'var(--familiar-ui-space-m)',
  'agt-divider-gap': 'var(--familiar-ui-space-l)',
  'agt-icon-hit': 'var(--familiar-ui-icon-button)',
  'agt-back-left': 'var(--familiar-ui-space-m)',
  'agt-title-left': '51.4px',
  'agt-close-right': 'var(--familiar-ui-space-m)',
  // List rows (LC-325 to LC-327).
  'agt-row-height': '28px',
  'agt-row-gap': '0px',
  // The title line's centre inside a row: the padding above it plus half a line (the dot and the tick end sit on it).
  'agt-title-centre': '14px',
  'agt-kind-icon': '13px',
  'agt-band-start': 'var(--familiar-ui-row-inset)',
  'agt-band-end': 'var(--familiar-ui-row-inset)',
  'agt-band-radius': '5px',
  'agt-mark': '6.7px',
  // The mark keeps its place from the dialog edge (39.5) whatever the row's inset.
  'agt-mark-pad': 'calc(var(--familiar-agt-mark-centre) - var(--familiar-agt-band-start) - var(--familiar-agt-mark) / 2)',
  'agt-mark-centre': '39.5px',
  'agt-dots-width': '11.7px',
  'agt-task-band-start': 'var(--familiar-ui-row-inset)',
  'agt-text-gap': '9.35px',
  'agt-fig-gap': '3.75px',
  'agt-chevron': '16px',
  'agt-chevron-pad': 'var(--familiar-ui-row-pad-x)',
  'agt-tree-left': '20px',
  'agt-tree-step': '16px',
  'agt-tick-width': '8.3px',
  'agt-task-mark-pad': 'calc(var(--familiar-ui-space-xl) - var(--familiar-agt-task-band-start))',
  'agt-section-inset-start': 'var(--familiar-ui-space-l)',
  'agt-section-inset-end': 'var(--familiar-ui-space-l)',
  'agt-main-mark-left': '13.9px',
  'agt-main-text-left': '32.2px',
  'agt-section-gap': '13.8px',
  'agt-section-pad-end': '15.6px',
  // Detail and transcript views (LC-329 to LC-332).
  'agt-link-size': '12px',
  'agt-report-line': '21.2px',
  'agt-report-lines': '5',
  'agt-fade': '15px',
  'agt-box-radius': 'var(--familiar-ui-radius)',
  'agt-box-pad': '10px',
  'agt-output-height': '384px',
  'agt-trace-prompt-lines': '3',
  'agt-trace-prompt-radius': 'var(--familiar-ui-radius)',
  'agt-button-height': 'var(--familiar-ui-control-height)',
  'agt-button-width': '117px',
  'agt-button-radius': 'var(--familiar-ui-control-radius)',
  'agt-scroll-width': '5px',
  'agt-gap-small': '4px',
  'agt-gap': '8px',
  // UNMEASURED motion (the reference's agent mark is not recorded): our own slow pulse; off under reduced motion.
  'agt-pulse': '1.6s',
  'agt-pulse-low': '0.55',
  // The inline transcript of an Agent row of the conversation (not the popup).
  'agt-sub-max': '320px',
  'agt-sub-indent': '20px',
  'agt-call-pitch': '24px',
  'agt-row-pad': '7px',
  'agt-dot': '3px',
  'agt-dot-gap': '1.35px',
});

const COLOURS = Object.freeze({
  'agt-surface': 'var(--vscode-quickInput-background)',
  'agt-border': 'var(--vscode-widget-border)',
  'agt-backdrop': 'var(--vscode-widget-shadow)',
  'agt-shadow-colour': 'var(--vscode-widget-shadow)',
  'agt-title-ink': 'var(--vscode-foreground)',
  'agt-text-ink': 'var(--vscode-foreground)',
  'agt-muted-ink': 'var(--vscode-descriptionForeground)',
  'agt-hover-ink': 'var(--vscode-foreground)',
  'agt-hover': 'var(--vscode-list-hoverBackground)',
  'agt-tree': 'var(--vscode-editorWidget-border)',
  'agt-divider': 'var(--vscode-panel-border)',
  'agt-idle': 'var(--vscode-charts-purple)',
  'agt-running': 'var(--vscode-charts-orange)',
  'agt-input': 'var(--vscode-charts-yellow)',
  'agt-done': 'var(--vscode-charts-green)',
  'agt-killed': 'var(--vscode-charts-red)',
  'agt-archived': 'var(--vscode-disabledForeground)',
  'agt-box-fill': 'var(--vscode-textCodeBlock-background)',
  'agt-box-border': 'var(--vscode-widget-border)',
  'agt-prompt-fill': 'var(--vscode-editorWidget-background)',
  'agt-button-border': 'var(--vscode-widget-border)',
  'agt-button-ink': 'var(--vscode-foreground)',
  'agt-underline': 'var(--vscode-descriptionForeground)',
  'agt-scroll-thumb': 'var(--vscode-scrollbarSlider-background)',
});

module.exports = { SIZES, COLOURS };
