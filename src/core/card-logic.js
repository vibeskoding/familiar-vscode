'use strict';
// The cards' pure rules live in one file that the page also loads (media/panel/card-logic.js, a plain script); this module is how the
// extension host and the tests reach it, so there is one source for each rule.
module.exports = require('../../media/panel/card-logic');
