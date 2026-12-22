'use strict';
// Stand-ins of the theme variables of the four theme kinds, for the browser tests that draw with the page's own tokens. Dark and light
// are those of diagram-kinds.js; the high-contrast values are the registry defaults of Visual Studio Code's two contrast themes.
const { STAND_IN } = require('./diagram-kinds');

const HC_DARK = Object.freeze({
  'textCodeBlock-background': '#000000', 'editorWidget-border': '#6FC3DF', 'editorWidget-background': '#0C141F', foreground: '#FFFFFF', descriptionForeground: '#B3B3B3',
  'button-background': '#000000', 'button-foreground': '#FFFFFF', 'button-hoverBackground': '#000000', 'button-secondaryBackground': '#000000', focusBorder: '#F38518',
  errorForeground: '#F48771', 'inputValidation-errorBackground': '#000000', 'charts-blue': '#21A6FF', 'charts-purple': '#B180D7', 'charts-green': '#89D185',
  'charts-orange': '#D18616', 'charts-red': '#F48771', 'editor-background': '#000000',
});
const HC_LIGHT = Object.freeze({
  'textCodeBlock-background': '#F2F2F2', 'editorWidget-border': '#0F4A85', 'editorWidget-background': '#FFFFFF', foreground: '#292929', descriptionForeground: '#292929',
  'button-background': '#0F4A85', 'button-foreground': '#FFFFFF', 'button-hoverBackground': '#0F4A85', 'button-secondaryBackground': '#FFFFFF', focusBorder: '#006BBD',
  errorForeground: '#B5200D', 'inputValidation-errorBackground': '#FFFFFF', 'charts-blue': '#1A85FF', 'charts-purple': '#652D90', 'charts-green': '#374E06',
  'charts-orange': '#B85C00', 'charts-red': '#B5200D', 'editor-background': '#FFFFFF',
});

/** `{ name: { classes, variables } }`: the classes the host puts on the body, and the `--vscode-*` values without the prefix. */
const THEMES = Object.freeze({
  dark: { classes: ['vscode-dark'], variables: STAND_IN.dark },
  light: { classes: ['vscode-light'], variables: STAND_IN.light },
  hcDark: { classes: ['vscode-high-contrast'], variables: HC_DARK },
  hcLight: { classes: ['vscode-high-contrast', 'vscode-high-contrast-light'], variables: HC_LIGHT },
});

module.exports = { THEMES };
