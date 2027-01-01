'use strict';
// HTML as a second view beside its source: the source is the default, and the page is shown on request, with no script and no network
// (document.js, frame.js).
const { htmlDocument } = require('./document');
const { frameNode, deviceSubject } = require('./frame');
const { unusualShape } = require('./shape');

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
      const unusual = unusualShape(source);
      if (unusual) throw new Error(env.t(`render.html.${unusual.reason}`, { n: unusual.limit }));
      const node = frameNode(htmlDocument(source, env.nonce), env.t('render.html.aria'));
      return { node, frame: deviceSubject(node) };
    },
  },
};
