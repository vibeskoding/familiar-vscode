'use strict';
// HTML as a second view beside its source: the source is the default, and the page is shown on request, with no script and no network
// (document.js, frame.js).
const { htmlDocument, PageRefused } = require('./document');
const { frameNode, deviceSubject } = require('./frame');

module.exports = {
  name: 'html',
  detect: require('./detect'),
  trust: 'click',
  preview: {
    // The block keeps the code box's Open in Editor.
    editable: true,
    // The header of a shown page in a reply says that it is one: the page cannot draw there, so it cannot pass for a card of Familiar.
    mark: 'globe',
    strings: { aria: 'render.html.aria' },
    render: async (source, { env }) => {
      const page = await htmlDocument(source, env.nonce).catch((error) => {
        throw error instanceof PageRefused ? new Error(env.t(`render.html.${error.reason}`, error.vars)) : error;
      });
      const node = frameNode(page, env.t('render.html.aria'));
      return { node, frame: deviceSubject(node) };
    },
  },
};
