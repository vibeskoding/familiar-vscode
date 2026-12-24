'use strict';
// Mermaid diagrams (FC-TRN-26), every type of the full library (bundled, no network), loaded on the first diagram only; it runs with
// securityLevel 'strict' and no HTML labels, and its SVG is shown as an image (a data: URL), so no style, script or link of a diagram
// reaches the page. The theme comes from the design tokens (diagram-theme.js). The box and its states are the shared shell's.
const { createDrawer, isDark, SECURE_KEYS, CACHE_ENTRIES } = require('./view');
const { naturalSize } = require('../../diagram-zoom');
const { drawsOnDemand } = require('./auto-draw');

const drawers = new WeakMap();
const drawerOf = (env) => {
  if (!drawers.has(env)) drawers.set(env, createDrawer({ load: () => env.loadAsset('mermaid.js') }));
  return drawers.get(env);
};

module.exports = {
  name: 'mermaid',
  detect: require('./detect'),
  trust: 'inline',
  preview: {
    prefix: 'diagram',
    themed: true,
    role: 'img',
    size: naturalSize,
    // Only a small plain diagram is drawn by itself; any other one when the reader asks for it (auto-draw.js).
    onDemand: drawsOnDemand,
    strings: {
      aria: 'code.mermaid.aria', showPreview: 'code.mermaid.showDiagram', showSource: 'code.mermaid.showSource', drawing: 'code.mermaid.drawing', draw: 'code.mermaid.draw',
      error: 'code.mermaid.error', expand: 'code.mermaid.expand', copy: 'code.mermaid.copy',
    },
    render: async (source, { width, env }) => ({ url: await drawerOf(env)(source, width) }),
  },
  isDark,
  SECURE_KEYS,
  CACHE_ENTRIES,
};
