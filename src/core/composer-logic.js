'use strict';
// The composer's pure rules live in one file that the page also loads (media/panel/composer-logic.js, a plain script); this
// module is how the extension host and the tests reach it, so there is one source for each rule.
module.exports = require('../../media/panel/composer-logic');
