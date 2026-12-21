'use strict';
// Platform-neutral core of the extension (no `vscode` import), so it is testable without VS Code.
module.exports = {
  cliversion: require('./cliversion'),
  continuation: require('./continuation'),
  diagnostics: require('./diagnostics'),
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
