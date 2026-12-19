'use strict';
// Platform-neutral core of Familiar (no `vscode` import); kept extractable as @vibeskoding/familiar-core.
module.exports = {
  grouping: require('./grouping'),
  host: require('./host'),
  ids: require('./ids'),
  lock: require('./lock'),
  model: require('./model'),
  pending: require('./pending'),
  projects: require('./projects'),
  search: require('./search'),
  settings: require('./settings'),
  sources: require('./sources'),
  target: require('./target'),
  tasks: require('./tasks'),
  text: require('./text'),
  trash: require('./trash'),
  util: require('./util'),
  windows: require('./windows'),
};
