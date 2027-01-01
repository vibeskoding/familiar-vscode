'use strict';
// The strings of the rendering shell and of every format (each format's own file in render-strings/, so two work packages never edit the same file).
// Merged into the panel copy (core/panel-copy.js). Pure data.
module.exports = Object.freeze({
  'render.preview': 'Preview',
  'render.showPreview': 'Show preview',
  'render.showSource': 'Show source',
  'render.expand': 'Open full view',
  'render.copy': 'Copy source',
  'render.close': 'Close',
  'render.drawing': 'Rendering…',
  'render.error': 'Could not render: {message}',
  ...require('./render-strings/code'), ...require('./render-strings/diff'), ...require('./render-strings/mermaid'), ...require('./render-strings/math'),
  ...require('./render-strings/tool-images'), ...require('./render-strings/images'), ...require('./render-strings/ansi'), ...require('./render-strings/data'),
  ...require('./render-strings/alerts'), ...require('./render-strings/notebook'), ...require('./render-strings/graphviz'), ...require('./render-strings/drawio'),
  ...require('./render-strings/excalidraw'), ...require('./render-strings/document'),
  ...require('./render-strings/html'),
});
