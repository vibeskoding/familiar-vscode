'use strict';
// What a bare slash command does in the panel (no `vscode` import): none of these is typed into the session by name alone, because the CLI
// would open a screen that only its terminal shows, or the panel has its own control. Screens read on CLI 2.1.348 (2026-12-23); the rest
// from https://code.claude.com/docs/en/commands (read the same day). A command not listed here, or one given an argument, is typed as it
// is and the CLI answers (owner rule: no command is refused).

/** Command (and alias) to the panel's own view or control. */
const PANEL = Object.freeze({
  rewind: 'rewind', checkpoint: 'rewind', undo: 'rewind',
  model: 'model', effort: 'effort', autocompact: 'compactWindow', fast: 'fast',
  resume: 'sessions', continue: 'sessions',
  agents: 'agents', tasks: 'tasks', bashes: 'tasks',
  context: 'context', focus: 'focus', diff: 'changes', export: 'export', 'add-dir': 'addDir',
  usage: 'usage', cost: 'usage', stats: 'usage', status: 'status', help: 'help',
  permissions: 'permissions', 'allowed-tools': 'permissions', memory: 'memory', mcp: 'mcp', hooks: 'hooks', config: 'config', settings: 'config',
  copy: 'copy', skills: 'skills', plugin: 'plugin', plugins: 'plugin', marketplace: 'plugin', sandbox: 'sandbox',
});

/** Commands that stay in the terminal, by the one sentence that says why (copy key `cmd.why.<reason>`). */
const TERMINAL_GROUPS = Object.freeze({
  account: ['login', 'logout', 'upgrade', 'passes', 'usage-credits', 'privacy-settings', 'rate-limit-options'],
  install: ['ide', 'install-github-app', 'install-slack-app', 'terminal-setup', 'chrome', 'desktop', 'app', 'mobile', 'ios', 'android', 'web-setup', 'setup-bedrock', 'setup-vertex'],
  display: ['theme', 'color', 'tui', 'scroll-speed', 'vim', 'voice', 'keybindings'],
  screen: ['goal', 'workflows', 'artifacts', 'access', 'changelog', 'release-notes', 'powerup', 'remote-env', 'teleport', 'tp', 'import', 'feedback', 'bug', 'radio', 'tags', 'project', 'buddy'],
});
const TERMINAL = Object.freeze(Object.fromEntries(Object.entries(TERMINAL_GROUPS).flatMap(([why, names]) => names.map((name) => [name, why]))));

/** Every command the page hands to the host instead of sending. */
const ROUTED = Object.freeze([...Object.keys(PANEL), ...Object.keys(TERMINAL)]);

const own = (table, name) => (Object.prototype.hasOwnProperty.call(table, name) ? table[name] : undefined);

/** `{ view }` or `{ why }` for the bare command `name` (no slash), or undefined for one that is typed. O(1). */
function route(name, rest = '') {
  if (String(rest).trim()) return undefined;
  const view = own(PANEL, name);
  if (view) return { view };
  const why = own(TERMINAL, name);
  return why ? { why } : undefined;
}

module.exports = { route, ROUTED, PANEL, TERMINAL };
