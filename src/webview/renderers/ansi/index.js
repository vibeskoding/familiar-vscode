'use strict';
// WP5 (docs/rendering.md). Until it defines `preview`, `markdown` or `enhance`, this format changes nothing on the page.
module.exports = {
  name: 'ansi',
  detect: require('./detect'),
  trust: 'inline',
};
