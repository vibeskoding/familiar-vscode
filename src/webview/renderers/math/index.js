'use strict';
// WP1 (docs/rendering.md). Until it defines `preview`, `markdown` or `enhance`, this format changes nothing on the page.
module.exports = {
  name: 'math',
  detect: require('./detect'),
  trust: 'inline',
};
