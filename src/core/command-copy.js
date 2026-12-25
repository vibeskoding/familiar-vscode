'use strict';
// The strings of the editable command views (no `vscode` import): /skills, /plugin, /sandbox and the editing parts of /permissions, /mcp, /config
// and /hooks (docs/command-views.md). Host only: the page receives them inside a view, never as a table. `panel-copy.js` merges this table.

const COPY = Object.freeze({
  // ---- shared ----
  'ce.back': 'Back',
  'ce.cancel': 'Cancel',
  'ce.untrusted': 'Read only: trust this workspace and open this folder in it to change these here',
  'ce.noFolder': 'Read only: this chat has no project folder',
  'ce.confirm.note': 'Check what changes before you confirm',
  'ce.confirm.change': 'Change',
  'ce.confirm.file': 'File',
  'ce.confirm.command': 'Command',
  'ce.saved': 'Saved in {file}',
  'ce.done': 'Done',
  'ce.write.link': '{file} was not changed: it, or the folder that holds it, is a link',
  'ce.write.parse': '{file} was not changed: it is not plain JSON. Fix it in the editor first',
  'ce.write.shape': '{file} was not changed: the key holds something other than what the CLI writes there',
  'ce.write.changed': '{file} was not changed: another program kept writing it. Try again',
  'ce.write.write': '{file} could not be written',
  'ce.write.scope': 'This file cannot be changed here',
  'ce.cli.failed': 'The CLI did not do it: {reason}',
  'ce.cli.missing': 'The CLI was not found. Check the setting {setting}',
  'ce.cli.timeout': 'The CLI did not answer in time',
  'ce.typed': 'Typed {command} into the session',
  'ce.needsSession': 'This needs a running session',
  'ce.scope.pick': 'Where should it go?',
  'ce.scope.user': 'User settings: every project',
  'ce.scope.project': 'Project settings: shared with the repository',
  'ce.scope.local': 'Local settings: only you, in this project',
  'ce.open.file': 'Open {file}',
  'ce.empty': 'Type a value first',

  // ---- /skills ----
  'cmd.title.skills': 'Skills',
  'skills.note': 'Pick a skill to change who sees it. Saved in the local settings file, as the CLI does',
  'skills.none': 'No personal or project skills. Skills of plugins are managed in /plugin',
  'skills.personal': 'Personal',
  'skills.project': 'Project',
  'skills.fixed': 'Set in its file',
  'skills.fixedHint': 'Its frontmatter sets disable-model-invocation, so the CLI does not change it either',
  'skills.state.on': 'On',
  'skills.state.name-only': 'Name only',
  'skills.state.user-only': 'User only',
  'skills.state.off': 'Off',
  'skills.state.hint.on': 'The model sees its name and description; it is in the / menu',
  'skills.state.hint.name-only': 'The model sees only its name; it is in the / menu',
  'skills.state.hint.user-only': 'Hidden from the model; you can still type it',
  'skills.state.hint.off': 'Hidden from the model and from the / menu',
  'skills.group': 'Visibility',
  'skills.change': 'skillOverrides.{name}: {state}',
  'skills.confirm': 'Let the model load {name}',
  'skills.noDescription': 'No description',
});

module.exports = { COPY };
