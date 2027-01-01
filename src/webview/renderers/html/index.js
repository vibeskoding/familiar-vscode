'use strict';
// HTML as a second view beside its source: the source is the default, and the page is shown on request, with no script and no network
// (document.js, frame.js).
const { htmlDocument } = require('./document');
const { frameNode, deviceSubject } = require('./frame');

module.exports = {
  name: 'html',
  detect: require('./detect'),
  trust: 'click',
  preview: {
    // The block keeps the code box's Open in Editor.
    editable: true,
    strings: { aria: 'render.html.aria' },
    render: async (source, { env }) => {
      const node = frameNode(htmlDocument(source, env.nonce), env.t('render.html.aria'));
      return { node, frame: deviceSubject(node) };
    },
  },
};
