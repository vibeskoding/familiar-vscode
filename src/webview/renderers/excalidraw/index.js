'use strict';
// WP15 (docs/rendering.md). Until it defines `preview`, `markdown` or `enhance`, this format changes nothing on the page.
module.exports = {
  name: 'excalidraw',
  detect: require('./detect'),
  trust: 'inline',
};
