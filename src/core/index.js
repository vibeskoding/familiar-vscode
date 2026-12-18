'use strict';
// Platform-neutral core of Familiar (no `vscode` import); kept extractable as @vibeskoding/familiar-core.
module.exports = {
  host: require('./host'),
  model: require('./model'),
  search: require('./search'),
  sources: require('./sources'),
};
