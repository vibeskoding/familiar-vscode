'use strict';
// WP6 (docs/rendering.md). Until it defines `preview`, `markdown` or `enhance`, this format changes nothing on the page.
module.exports = {
  name: 'data',
  detect: require('./detect'),
  trust: 'inline',
};
