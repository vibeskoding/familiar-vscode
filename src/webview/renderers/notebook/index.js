'use strict';
// WP7 (docs/rendering.md). Until it defines `preview`, `markdown` or `enhance`, this format changes nothing on the page.
module.exports = {
  name: 'notebook',
  detect: require('./detect'),
  trust: 'click',
};
