'use strict';
// Excalidraw scenes (WP15): drawn with rough.js as Excalidraw does, shown as an image, so nothing of a scene runs or loads.
const { isDark } = require('../mermaid/view');
const { naturalSize } = require('../../diagram-zoom');

async function render(source, { env }) {
  await env.loadAsset('excalidraw.js');
  if (!globalThis.__familiarExcalidraw) throw new Error('diagram library missing');
  let drawn;
  try {
    drawn = globalThis.__familiarExcalidraw.drawScene(source, { dark: isDark(document.body) });
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) throw new Error(env.t('render.excalidraw.notScene'));
    throw error;
  }
  return { url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawn.svg)}` };
}

module.exports = {
  name: 'excalidraw',
  detect: require('./detect'),
  trust: 'inline',
  preview: {
    themed: true,
    role: 'img',
    size: naturalSize,
    strings: { aria: 'render.excalidraw.aria' },
    render,
    // The separate diagram panel zooms and pans (vscode/panel-diagram.js).
    open: ({ url }, source, env) => env.post('diagram.open', { url, source }),
  },
};
