'use strict';
// The design tokens of the composer and its popovers (no `vscode` import): measured values of layout-contract.md LC-070 to LC-087, LC-090
// to LC-100 and LC-181, LC-182 as CSS custom properties under `--familiar-cmp-`, and every colour as a Visual Studio Code theme variable.
// `panel-tokens.js` merges them into the one `:root` block, so composer.css uses only names from this table.
const SIZES = Object.freeze({
  // Box (LC-071 to LC-074): radius 7 to 8, text left padding 12, line pitch 21, footer 26 high.
  'cmp-radius': '8px',
  'cmp-pad-x': '12px',
  'cmp-text-top': '11px',
  'cmp-text-bottom': '5px',
  // Right inset of the footer 6 (LC-081); the left stays 5 so the add glyph centre is 19 (LC-075).
  'cmp-footer-inset-x': '6px',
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
  // Buttons (LC-075 to LC-083): 26 square actions with radius 6; glyphs 16; chips and the clock 12 px.
  'cmp-action-size': '26px',
  'cmp-action-radius': '6px',
  'cmp-icon': '16px',
  'cmp-small-size': '12px',
  'cmp-btn-size': '24px',
  'cmp-btn-radius': '4px',
  // Attachment chip (LC-085) and the size strip (LC-182).
  'cmp-chip-height': '24px',
  'cmp-chip-radius': '5px',
  'cmp-strip-height': '20px',
  // Popovers (LC-090 to LC-098, LC-181): menu 612 wide at most, rows 28, filter 36, sections 26, radius 8.
  'cmp-pop-width': '612px',
  'cmp-pop-small': '260px',
  'cmp-pop-gap': '6px',
  'cmp-pop-height': '447px',
  'cmp-pop-radius': '8px',
  'cmp-row-height': '28px',
  'cmp-filter-height': '36px',
  'cmp-section-height': '26px',
  'cmp-row-inset': '6px',
  'cmp-hint-column': '143px',
  'cmp-value-inset': '19px',
  'cmp-sep-before': '6px',
  'cmp-sep-after': '5px',
  'cmp-pop-mode': '420px',
  'cmp-pop-model': '340px',
  'cmp-row-height-tall': '44px',
  'cmp-switch-width': '32px',
  'cmp-switch-height': '18px',
  'cmp-switch-thumb': '14px',
  'cmp-switch-pad': '2px',
  'cmp-scrollbar': '5px',
  'cmp-slider-width': '77px',
  'cmp-slider-height': '18px',
  'cmp-slider-thumb': '16px',
  'cmp-slider-dot': '4px',
  // The open motion is unmeasured (panel-spec-diff, 2026-12-22): an interim value of ours, no parity claimed.
  'cmp-pop-motion': '120ms',
  'cmp-pop-rise': '4px',
  'cmp-bar-height': '4px',
  'cmp-dot': '6px',
  // Left footer (LC-075 to LC-079, LC-087): add and commands pitch 28 so their centres sit at 19 and 47; the agents mark is two animated dots; model and effort 5 apart.
  'cmp-icon-btn': '28px',
  'cmp-chip-pad': '4px',
  'cmp-agent-dot': '3px',
  'cmp-agent-dot-gap': '1.5px',
  // UNMEASURED (spec-diff v0, 2026-12-22): the pulse period, easing and offset are our own values until a recording of the reference arrives; no parity is claimed.
  'cmp-agent-pulse': '1.2s',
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
  'cmp-pop-bg': 'var(--vscode-quickInput-background)',
  'cmp-pop-border': 'var(--vscode-widget-border)',
  'cmp-pop-shadow': 'var(--vscode-widget-shadow)',
  'cmp-scrollbar-thumb': 'var(--vscode-scrollbarSlider-background)',
  'cmp-row-hover': 'var(--vscode-list-hoverBackground)',
  'cmp-row-active': 'var(--vscode-list-activeSelectionBackground)',
  'cmp-focus': 'var(--vscode-focusBorder, currentColor)',
  'cmp-row-active-fg': 'var(--vscode-list-activeSelectionForeground)',
  'cmp-button-bg': 'var(--vscode-button-background)',
  'cmp-button-fg': 'var(--vscode-button-foreground)',
  'cmp-button-hover': 'var(--vscode-button-hoverBackground)',
  'cmp-activity': 'var(--vscode-progressBar-background)',
  'cmp-info': 'var(--vscode-notificationsInfoIcon-foreground)',
  'cmp-chip-bg': 'var(--vscode-editorWidget-background)',
  'cmp-badge-bg': 'var(--vscode-badge-background)',
  'cmp-badge-fg': 'var(--vscode-badge-foreground)',
  'cmp-separator': 'var(--vscode-menu-separatorBackground, var(--vscode-widget-border))',
});

/**
 * Fixed colours per theme kind, for the roles where no theme variable is within a colour difference (CIEDE2000) of 3 of the measured value
 * (colour-samples.md, SR-11 to SR-15, theme 2026 Dark). They replace the variable of the same name in COLOURS only under a dark theme
 * (not high contrast); every other theme keeps the variable. The only place in the panel where a colour is a literal.
 */
const FIXED_DARK = Object.freeze({
  'cmp-bypass-border': '#F75C66',
  'cmp-bypass-ink': '#FFB1B0',
  'cmp-bypass-fill': '#40282A',
  'cmp-bypass-arrow': '#B64951',
  'cmp-clock-ink': '#989899',
  'cmp-placeholder': '#989899',
});

module.exports = { SIZES, COLOURS, FIXED_DARK };
