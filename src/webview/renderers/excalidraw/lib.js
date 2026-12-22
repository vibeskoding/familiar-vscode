'use strict';
// The entry of dist/webview/excalidraw.js (bundled by build.js): the drawing code with rough.js, perfect-freehand and the fonts, kept
// out of the page script until a scene is shown.
const { drawScene } = require('./svg');

const fonts = require('./fonts');

globalThis.__familiarExcalidraw = { drawScene: (source, options) => drawScene(source, { ...options, fonts }) };
