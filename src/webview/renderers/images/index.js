'use strict';
// WP4 (docs/rendering.md). Until it defines `preview`, `markdown` or `enhance`, this format changes nothing on the page.
module.exports = {
  name: 'images',
  detect: require('./detect'),
  trust: 'click',
};
