'use strict';
// The harness of the editable command view tests (panel-command-edits.test.js and the per-command files): a fake config tree under .cache, a
// fake editor, PanelCommands with stub composer and a stub CLI that records its argument arrays, and a click by label.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { tempDir } = require('../core/helpers');
const { createFake, installFake } = require('./fake-vscode');

const write = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2));
};
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

/**
 * A config tree, a session folder and PanelCommands with a stub CLI. `cli(args)` answers each call (a string of stdout, or an Error); `trusted`
 * is the folder's trust; `draft` a chat that has not started.
 */
function setup({ trusted = true, cli = () => '[]', draft = false, files = {}, facts = {}, nested = false, realGit = false, sendStatus = 'sent', platform } = {}) {
  const root = tempDir('test-command-edits-');
  const configDir = path.join(root, 'config');
  // `nested`: the session runs in work/sub of the repository work, so its local settings file is work/.claude/settings.local.json.
  const repo = path.join(root, 'work');
  const cwd = nested ? path.join(repo, 'sub') : repo;
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(cwd, { recursive: true });
  // git runs with a home, global config and excludes file inside this tree only, never the user's.
  const gitHome = path.join(root, 'git-home');
  fs.mkdirSync(gitHome, { recursive: true });
  fs.writeFileSync(path.join(gitHome, '.gitconfig'), '');
  const gitEnv = { ...process.env, HOME: gitHome, XDG_CONFIG_HOME: path.join(gitHome, '.config'), GIT_CONFIG_GLOBAL: path.join(gitHome, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
  // The repository has a root of its own: without it the local settings file would resolve to the checkout these tests run in. `realGit` makes it a
  // real repository (git init), else an empty .git folder marks the root.
  if (realGit) execFileSync('git', ['init', '-q', repo], { env: gitEnv, timeout: 10000 });
  else fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  for (const [rel, value] of Object.entries(files)) write(path.join(root, rel), value);
  const fake = createFake({ folders: [cwd], trusted });
  const hook = installFake(fake);
  const { PanelCommands } = require('../../src/vscode/panel-commands');
  const posted = [];
  const typed = [];
  const notes = [];
  const calls = [];
  // The folders the plain CLI was opened in (PanelCommands `openCli`, a terminal in the extension).
  const cliOpened = [];
  const entry = { state: { sessionId: 's1', cwd }, tx: { inited: true, session: { epoch: 1, prompts: async () => [] } } };
  const composer = {
    state: () => ({ facts: { mode: 'default', ...facts } }), draft: () => draft, addedDirs: async () => [], switchFacts: () => ({}), snapshot: () => undefined,
    folderTrusted: () => trusted, runCommand: async (e, line) => typed.push(line), sendCommand: async (e, line) => { typed.push(line); return sendStatus; }, refresh: async () => undefined, terminal: async () => undefined, note: (e, key, tone) => notes.push([key, tone]),
  };
  const run = async (file, args, options) => {
    calls.push({ file, args, cwd: options.cwd, timeoutMs: options.timeoutMs, group: options.group });
    const out = await cli(args);
    if (out instanceof Error) throw out;
    return out;
  };
  const commands = new PanelCommands({ post: (e, m) => posted.push(m), composer, rewind: { ask: () => undefined }, input: { agentRow: async () => ({ cwd }) }, configDir, claudePath: () => '/opt/claude', openCli: async (folder) => { cliOpened.push(folder); }, run, git: { env: gitEnv, home: gitHome }, ...(platform ? { platform } : {}) });
  const view = () => posted.filter((m) => m.type === 'command.view').pop();
  /** Click the row or button whose label is `label` (or the first that matches the test), with `text` in the field. */
  const click = async (label, text) => {
    const v = view();
    const all = [...v.sections.flatMap((s) => s.rows), ...v.buttons];
    const hit = all.find((x) => (typeof label === 'function' ? label(x) : x.label === label) && Number.isInteger(x.action));
    assert.ok(hit, `no action "${label}" in ${JSON.stringify(all.map((x) => x.label))}`);
    await commands.act(entry, { seq: v.seq, id: hit.action, ...(text === undefined ? {} : { text }) });
    return view();
  };
  const labels = (v = view()) => v.sections.flatMap((s) => s.rows.map((r) => r.label));
  return { commands, entry, posted, typed, notes, calls, cliOpened, root, cwd, repo, configDir, gitEnv, gitHome, view, click, labels, done: () => hook.uninstall() };
}

module.exports = { setup, write, readJson };
