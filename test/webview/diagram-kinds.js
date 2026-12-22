'use strict';
// The token values a page of each colour theme kind resolves for the diagram theme, built from the real token tables: the measured values of FIXED
// where the kind has them, else the theme variable of the token's fallback, resolved through a stand-in of the theme's own values. The stand-ins are
// the default themes' colours (2026 Dark and Light Modern; the hard-coded pairs below are those themes' values and are labelled in each row); they let
// the tests check colour arithmetic without a running editor.
const tokens = require('../../src/core/panel-tokens');

const STAND_IN = Object.freeze({
  dark: Object.freeze({
    'textCodeBlock-background': '#1C1D1E', 'editorWidget-border': '#323334', 'editorWidget-background': '#202122', foreground: '#CCCCCC', descriptionForeground: '#989899',
    'button-background': '#0078D4', 'button-foreground': '#FFFFFF', 'button-hoverBackground': '#026EC1', 'button-secondaryBackground': '#313131', focusBorder: '#0078D4',
    errorForeground: '#F85149', 'inputValidation-errorBackground': '#5A1D1D', 'charts-blue': '#57A3F8', 'charts-purple': '#B180D7', 'charts-green': '#89D185',
    'charts-orange': '#D18616', 'charts-red': '#F14C4C', 'editor-background': '#1F1F1F',
  }),
  light: Object.freeze({
    'textCodeBlock-background': '#F1F1F1', 'editorWidget-border': '#C8C8C8', 'editorWidget-background': '#F8F8F8', foreground: '#3B3B3B', descriptionForeground: '#717171',
    'button-background': '#005FB8', 'button-foreground': '#FFFFFF', 'button-hoverBackground': '#0258A8', 'button-secondaryBackground': '#E5E5E5', focusBorder: '#005FB8',
    errorForeground: '#B01011', 'inputValidation-errorBackground': '#F2DEDE', 'charts-blue': '#1A85FF', 'charts-purple': '#652D90', 'charts-green': '#388A34',
    'charts-orange': '#B85C00', 'charts-red': '#E51400', 'editor-background': '#FFFFFF',
  }),
});
const SELECTOR = Object.freeze({ dark: 'body.vscode-dark:not(.vscode-high-contrast)', light: 'body.vscode-light:not(.vscode-high-contrast-light)' });

/** `read(name)` of a theme kind (`dark` or `light`): the computed value of `--familiar-<name>`. */
function readerFor(kind) {
  const fixed = tokens.FIXED[SELECTOR[kind]] || {};
  const vars = STAND_IN[kind];
  return (name) => {
    if (name in fixed) return fixed[name];
    const value = tokens.ALL[name];
    if (typeof value !== 'string') return '';
    const m = /^var\(--vscode-([A-Za-z0-9-]+)\)$/.exec(value);
    return m ? vars[m[1]] || '' : value;
  };
}

module.exports = { readerFor, STAND_IN };
