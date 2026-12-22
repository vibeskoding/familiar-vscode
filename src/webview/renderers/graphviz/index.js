'use strict';
// Graphviz (DOT) graphs (docs/rendering.md, WP10). The layout engine (@viz-js/viz, Graphviz compiled to WebAssembly, bundled, no
// network and no files) is loaded on the first graph only. Its SVG is shown as an image (a data: URL), so no link, script or style of
// a graph reaches the page. The box and its states are the shared shell's.
const { createDrawer } = require('./view');
const { naturalSize } = require('../../diagram-zoom');

const drawers = new WeakMap();
const drawerOf = (env) => {
  if (!drawers.has(env)) drawers.set(env, createDrawer({ load: () => env.loadAsset('graphviz.js') }));
  return drawers.get(env);
};

module.exports = {
  name: 'graphviz',
  detect: require('./detect'),
  trust: 'inline',
  preview: {
    themed: true,
    role: 'img',
    size: naturalSize,
    strings: { aria: 'render.graphviz.aria', expand: 'render.graphviz.expand' },
    render: async (source, { env }) => ({ url: await drawerOf(env)(source) }),
    // The separate diagram panel (vscode/panel-diagram.js): zoom and pan.
    open: ({ url }, source, env) => env.post('diagram.open', { url, source }),
  },
};
