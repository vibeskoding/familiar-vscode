'use strict';
// Platform-neutral core of Familiar (no `vscode` import); kept extractable as @vibeskoding/familiar-core.
module.exports = {
  grouping: require('./grouping'),
  host: require('./host'),
  ids: require('./ids'),
  lock: require('./lock'),
  model: require('./model'),
  move: require('./move'),
  pending: require('./pending'),
  projects: require('./projects'),
  search: require('./search'),
  sources: require('./sources'),
  text: require('./text'),
  trash: require('./trash'),
  util: require('./util'),
  windows: require('./windows'),
};
