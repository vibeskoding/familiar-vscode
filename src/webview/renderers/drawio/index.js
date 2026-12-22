'use strict';
// WP14 (docs/rendering.md). Until it defines `preview`, `markdown` or `enhance`, this format changes nothing on the page.
module.exports = {
  name: 'drawio',
  detect: require('./detect'),
  trust: 'inline',
};
