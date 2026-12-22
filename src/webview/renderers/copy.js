'use strict';
// The strings of the rendering shell and of every format (each format's own copy.js, so two work packages never edit the same file).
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
  ...require('./code/copy'), ...require('./diff/copy'), ...require('./mermaid/copy'), ...require('./math/copy'),
  ...require('./tool-images/copy'), ...require('./images/copy'), ...require('./ansi/copy'), ...require('./data/copy'),
  ...require('./alerts/copy'), ...require('./notebook/copy'), ...require('./graphviz/copy'), ...require('./drawio/copy'),
  ...require('./excalidraw/copy'),
});
