'use strict';
// WP10 (docs/rendering.md). Until it defines `preview`, `markdown` or `enhance`, this format changes nothing on the page.
module.exports = {
  name: 'graphviz',
  detect: require('./detect'),
  trust: 'inline',
};
