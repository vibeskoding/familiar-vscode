'use strict';
// The design tokens of the composer and its popovers (no `vscode` import): measured values of layout-contract.md LC-070 to LC-087, LC-090
// to LC-100 and LC-181, LC-182 as CSS custom properties under `--familiar-cmp-`, and every colour as a Visual Studio Code theme variable.
// `panel-tokens.js` merges them into the one `:root` block, so composer.css uses only names from this table.
const SIZES = Object.freeze({
  // Box (LC-071 to LC-074): text left padding 12, line pitch 21, footer 26 high. Radius 12, the bubble's own (UI overhaul), and 10 of air under the box.
  'cmp-radius': '12px',
  'cmp-pad-x': '12px',
  'cmp-outer-pad': '10px',
  // How much of the theme's input fill the box keeps over the panel fill: a surface to write on, not a grey slab.
  'cmp-fill-share': '55%',
  'cmp-text-top': '11px',
  'cmp-text-bottom': '5px',
  // Right inset of the footer: the same 5 as the left, top and bottom (docs/ui-standard.md: equal insets; it was 6, LC-081), so the add glyph centre stays 19 (LC-075).
  'cmp-footer-inset-x': 'var(--familiar-cmp-footer-pad)',
  // The gap from the clock to the mode glyph is 13 (LC-080, spec-diff G-17): the footer gap 8 plus 5. Hover is 10 % brighter (LC-083, our design).
  'cmp-clock-gap': '5px',
  'cmp-hover-brightness': '1.1',
  'cmp-action-glyph': '14px',
  'cmp-stop-glyph': '12px',
  'cmp-line': '21px',
  'cmp-code-line': '16px',
  'cmp-footer-height': '26px',
  'cmp-footer-gap': '8px',
  'cmp-footer-pad': '5px',
  'cmp-max-height': '40vh',
  // Buttons (LC-075 to LC-083): 26 square actions with the control radius 4 of docs/ui-standard.md (it was 6); glyphs 16; chips and the clock 12 px.
  'cmp-action-size': '26px',
  'cmp-action-radius': 'var(--familiar-ui-control-radius)',
  'cmp-icon': '16px',
  'cmp-small-size': 'var(--familiar-ui-small-size)',
  'cmp-notice-line': '16px',
  'cmp-btn-size': '24px',
  // Queued item above the box (LC-390 to LC-396, one capture each): a dashed 1 px box, radius 9, 36 high; the text 11.7 in, the actions area 71.7 (three 23.9 buttons)
  // that holds the word "Queued" at rest, 6.1 from the right edge; items stacked 8 apart (our design: the capture shows one item).
  'qi-height': '36px',
  'qi-radius': '9px',
  'qi-pad-left': '12px',
  'qi-pad-right': '6px',
  'qi-gap': '8px',
  'qi-text-gap': '12px',
  'qi-dash': '1px',
  'qi-btn': '24px',
  'qi-btn-radius': '6px',
  'qi-glyph': '14px',
  'qi-state-size': '12px',
  'qi-max-width': 'calc(100% - 32px)',
  'cmp-btn-radius': 'var(--familiar-ui-control-radius)',
  // Attachment chip (LC-085) and the size strip (LC-182). The chip is the standard chip (radius 4, padding 0 6, Small on 16, a 10 % tint) except its
  // height: 24, the icon button's, because it holds the 24 x 21 thumbnail and its own view and remove buttons (an 18 tag cannot).
  'cmp-chip-height': '24px',
  'cmp-chip-radius': 'var(--familiar-ui-control-radius)',
  // The chips row sits 12 from the top, as from the left and right (docs/ui-standard.md: equal insets; it was 10.5 and 6.5 under it, LC-085, LC-086);
  // the text's own 11 top padding is the room under the chips.
  'cmp-chips-top': 'var(--familiar-ui-space-l)',
  'cmp-chips-bottom': '0px',
  'cmp-thumb-width': '24px',
  'cmp-thumb-height': '21px',
  'cmp-thumb-radius': '3px',
  'cmp-chip-cross': '12px',
  'cmp-quote-gap': '6px',
  'cmp-strip-height': '20px',
  // Popovers (LC-090 to LC-098, LC-181): menu 612 wide at most, rows 28, filter 36, sections 26, radius 8.
  'cmp-pop-width': '612px',
  'cmp-pop-small': '260px',
  // The context popover: the figures and Compact now on one row, and the auto-compact window's five sizes and its field below them.
  'cmp-pop-ctx': '340px',
  'cmp-pop-gap': '6px',
  'cmp-pop-height': '447px',
  // The least room of a popover in a very short panel: the menu's filter, two rows and its version line.
  'cmp-pop-min': '120px',
  'cmp-pop-radius': 'var(--familiar-ui-radius)',
  'cmp-row-height': '32px',
  'cmp-filter-height': '36px',
  'cmp-section-height': '26px',
  'cmp-row-inset': '6px',
  // Rows within this distance of a list's scroll edge fade (LC-262): a focused row is scrolled clear of it.
  'cmp-edge-fade': '20px',
  'cmp-hint-column': '142.8px',
  'cmp-sep-before': '6px',
  'cmp-sep-after': '5px',
  'cmp-pop-mode': '300px',
  'cmp-pop-model': '405px',
  'cmp-pop-ttl': '340px',
  'cmp-row-height-tall': '44px',
  // The two-line model row (LC-360): 46 with a one-line hint, the title line 14 below the top.
  'cmp-row-height-model': '46px',
  'cmp-slider-first': '9px',
  'cmp-menu-lead': '6px',
  'cmp-slider-track': '4px',
  'cmp-switch-thumb-off': '10.6px',
  'cmp-switch-off-inset': '3.9px',
  'cmp-switch-on-inset': '1.7px',
  'cmp-section-gap': '2.4px',
  'cmp-slider-pitch': '14px',
  'cmp-switch-width': '32px',
  'cmp-switch-height': '18px',
  'cmp-switch-thumb': '14px',
  'cmp-switch-pad': '2px',
  'cmp-slider-width': '76px',
  'cmp-slider-height': '17.8px',
  'cmp-slider-thumb': '14px',
  'cmp-slider-dot': '3px',
  'cmp-bar-height': '4px',
  'cmp-dot': '6px',
  // Left footer (LC-075 to LC-079, LC-087): add and commands pitch 28 so their centres sit at 19 and 47; the agents mark is two animated dots; model and effort 5 apart.
  'cmp-icon-btn': '28px',
  'cmp-chip-pad': '4px',
  'cmp-agent-dot': '3.5px',
  'cmp-agents-pull': '3px',
  'cmp-agent-dot-gap': '1.5px',
  'cmp-agent-label-gap': '3px',
  'cmp-model-gap': '5px',
});

const COLOURS = Object.freeze({
  'cmp-input-bg': 'var(--vscode-input-background)',
  'cmp-border': 'var(--vscode-input-border, var(--vscode-widget-border))',
  'cmp-danger': 'var(--vscode-inputValidation-errorBorder, var(--vscode-errorForeground))',
  'cmp-error': 'var(--vscode-errorForeground)',
  // Bypass and clock roles (colour samples SR-11 to SR-15, 2026-12-22): the variable is the nearest one, used in every theme that has no fixed value below.
  'cmp-bypass-border': 'var(--vscode-inputValidation-errorBorder)',
  'cmp-bypass-ink': 'var(--vscode-errorForeground)',
  'cmp-bypass-fill': 'var(--vscode-inputValidation-errorBackground)',
  'cmp-bypass-arrow': 'var(--vscode-errorForeground)',
  'cmp-clock-ink': 'var(--vscode-descriptionForeground)',
  'cmp-warning': 'var(--vscode-charts-orange)',
  'cmp-placeholder': 'var(--vscode-input-placeholderForeground)',
  'qi-dash-colour': 'var(--vscode-editorWidget-border, var(--vscode-widget-border))',
  'qi-hover': 'var(--vscode-toolbar-hoverBackground)',
  'cmp-stop-fill': 'var(--vscode-errorForeground)',
  'cmp-stop-ink': 'var(--vscode-editor-background)',
  'cmp-pop-bg': 'var(--vscode-quickInput-background)',
  'cmp-pop-border': 'var(--vscode-editorWidget-border, var(--vscode-widget-border))',
  'cmp-pop-shadow': 'var(--vscode-widget-shadow)',
  'cmp-scrollbar-thumb': 'var(--vscode-scrollbarSlider-background)',
  'cmp-row-hover': 'var(--vscode-list-hoverBackground)',
  'cmp-row-active': 'var(--vscode-list-activeSelectionBackground)',
  'cmp-focus': 'var(--vscode-focusBorder, currentColor)',
  'cmp-row-active-fg': 'var(--vscode-list-activeSelectionForeground)',
  'cmp-activity': 'var(--vscode-progressBar-background)',
  // The context pie: the idle purple of docs/status-icons.md (FIXED in every theme kind); this variable is the fallback.
  'cmp-pie': 'var(--vscode-charts-purple)',
  // The busy ring while a compaction runs: the running orange of the session list's status icon (tools/status-icons/generate.js PALETTE), FIXED in
  // every theme kind as the pie is; this variable is the fallback.
  'cmp-busy': 'var(--vscode-charts-orange)',
  'cmp-info': 'var(--vscode-notificationsInfoIcon-foreground)',
  'cmp-drop-border': 'var(--vscode-focusBorder)',
  'cmp-drop-bg': 'var(--vscode-list-dropBackground)',
  'cmp-badge-bg': 'var(--vscode-badge-background)',
  'cmp-badge-fg': 'var(--vscode-badge-foreground)',
  'cmp-switch-on': 'var(--vscode-button-background)',
  'cmp-switch-off': 'var(--vscode-editor-background)',
  'cmp-switch-knob-off': 'var(--vscode-descriptionForeground)',
  'cmp-slider-fill': 'var(--vscode-button-background)',
  'cmp-slider-rest': 'var(--vscode-widget-border)',
  'cmp-dot-fill': 'var(--vscode-button-foreground)',
  'cmp-dot-rest': 'var(--vscode-descriptionForeground)',
  'cmp-title-checked': 'var(--vscode-foreground)',
  'cmp-level-ink': 'var(--vscode-descriptionForeground)',
  'cmp-separator': 'var(--vscode-menu-separatorBackground, var(--vscode-widget-border))',
});

module.exports = { SIZES, COLOURS };
