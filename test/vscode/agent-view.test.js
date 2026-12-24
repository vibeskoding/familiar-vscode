'use strict';
// Agent view off, in the extension with the fake VS Code: the CLI's refusal (recorded from CLI 2.1.357) replaces the error row with the card,
// nothing is written to the Claude Code settings without the user's click, Turn On writes only `disableAgentView: false` with a backup, Keep Them
// Off is remembered and undone by Set Up, the state follows the CLI live, and no command throws or starts a background session while it is off.
// Synthetic settings in the scratch folder only; the home folder is a scratch folder too, so the real ~/.claude is never read.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { activateExtension, waitFor } = require('./harness');
// The memento key of Keep Them Off (src/vscode/agent-view.js KEPT_OFF_KEY; that module needs the fake `vscode`, so it is not loaded up here).
const KEPT_OFF_KEY = 'familiar.agentView.keptOff';
const { removeTreeBestEffort } = require('../support/remove-tree');

const AGENTS = 'agents --json --all';
const REFUSAL = Object.freeze({
  setting: "'claude agents --json' is disabled by the 'disableAgentView' setting.",
  env: "'claude agents --json' is disabled by CLAUDE_CODE_DISABLE_AGENT_VIEW.",
  old: "error: unknown option '--json'",
  other: 'Not logged in · Please run /login',
});
const USER_TEXT = '{\n  "model": "opus",\n  "disableAgentView": true,\n  "permissions": { "allow": ["Read"] }\n}\n';
const FOLDER = __dirname;

/** A window whose CLI answers the listing with `answer()` (a refusal key, or undefined for an empty list); every other call is recorded. */
function windowWith(answer, { userText, globalState } = {}) {
  const { host } = require('../../src/core');
  const original = { run: host.run, homedir: os.homedir };
  const calls = [];
  const cache = path.resolve(__dirname, '..', '..', '.cache');
  fs.mkdirSync(cache, { recursive: true });
  const home = fs.mkdtempSync(path.join(cache, 'agent-view-home-'));
  host.run = async (file, args) => {
    calls.push(args);
    const key = args.join(' ') === AGENTS ? answer() : undefined;
    if (key) throw Object.assign(new Error(REFUSAL[key]), { code: 1 });
    return args.join(' ') === AGENTS ? '[]' : '';
  };
  // The listing runs in the home folder, whose `.claude` files the CLI reads as project files: a scratch home, never the real one.
  os.homedir = () => home;
  const run = activateExtension({ settings: { 'familiar.claudePath': process.execPath }, folders: [FOLDER], claudeInstalled: true, globalState });
  const userFile = path.join(run.configDir, 'settings.json');
  if (userText !== undefined) fs.writeFileSync(userFile, userText);
  const contexts = () => new Map(run.fake.state.executed.filter(([id]) => id === 'setContext').map(([, key, value]) => [key, value]));
  return {
    run, calls, userFile, contexts,
    messages: (level) => run.fake.state.messages.filter((m) => !level || m.level === level),
    rows: (view) => run.fake.state.views[`familiar.${view}`].options.treeDataProvider.getChildren(),
    command: (id, ...args) => run.fake.vscode.commands.executeCommand(id, ...args),
    refresh: () => run.fake.vscode.commands.executeCommand('familiar.refresh'),
    cleanup() {
      host.run = original.run;
      os.homedir = original.homedir;
      run.cleanup();
      removeTreeBestEffort(home);
    },
  };
}

const stateIs = (w, state) => waitFor(() => w.contexts().get('familiar.agentView') === state, `familiar.agentView == ${state}`);
const backgroundCalls = (w) => w.calls.filter((a) => a.includes('--bg') || ['attach', 'stop', 'rm', 'respawn', 'logs'].includes(a[0]) || (a[0] === 'agents' && !a.includes('--json')));

test('turned off in the user settings: no error row, no error message, the card state; the file is not touched by any poll', async () => {
  const w = windowWith(() => 'setting', { userText: USER_TEXT });
  try {
    w.refresh();
    await stateIs(w, 'offUser');
    assert.equal(w.contexts().get('familiar.agentViewOff'), true);
    assert.equal(w.contexts().get('familiar.agentViewKeptOff'), false);
    for (let i = 0; i < 3; i += 1) await w.refresh();
    const background = await w.rows('background');
    assert.equal(background.length, 0, 'Background is empty, so its card shows');
    const projects = await w.rows('projects');
    assert.ok(!projects.some((r) => /disabled|failed/.test(String(r.label))), 'Projects shows no error row');
    assert.deepEqual(w.messages('error'), [], 'no error notification');
    assert.equal(fs.readFileSync(w.userFile, 'utf8'), USER_TEXT, 'nothing written without a click');
    assert.equal(fs.existsSync(`${w.userFile}.familiar-bak`), false, 'no backup either');
  } finally {
    w.cleanup();
  }
});

test('Turn On writes only disableAgentView: false, keeps every other key, backs the file up once, and the next listing turns the card off live', async () => {
  let off = true;
  const w = windowWith(() => (off ? 'setting' : undefined), { userText: USER_TEXT });
  try {
    w.refresh();
    await stateIs(w, 'offUser');
    off = false; // The real CLI reads the file again on its next run.
    await w.command('familiar.agentViewTurnOn');
    const json = JSON.parse(fs.readFileSync(w.userFile, 'utf8'));
    assert.deepEqual(json, { model: 'opus', disableAgentView: false, permissions: { allow: ['Read'] } });
    assert.equal(fs.readFileSync(`${w.userFile}.familiar-bak`, 'utf8'), USER_TEXT, 'the first copy is beside the file');
    await stateIs(w, 'on');
    assert.equal(w.contexts().get('familiar.agentViewOff'), false);
    assert.deepEqual(w.messages('error'), []);
  } finally {
    w.cleanup();
  }
});

test('Turn On refuses a file that is not plain JSON: nothing written, one line that says why', async () => {
  const broken = '{\n  // a comment\n  "disableAgentView": true\n}\n';
  const w = windowWith(() => 'setting', { userText: broken });
  try {
    w.refresh();
    // The CLI ignores a broken file, so in real life it would be on; here the refusal stands for a managed source, so the state is managed.
    await stateIs(w, 'offManaged');
    await w.command('familiar.agentViewTurnOn');
    assert.equal(fs.readFileSync(w.userFile, 'utf8'), broken);
    assert.equal(fs.existsSync(`${w.userFile}.familiar-bak`), false);
    assert.ok(w.messages('info').some((m) => /organization/.test(m.message)), 'it says who can change it');
  } finally {
    w.cleanup();
  }
});

test('Turn On refuses a change it cannot make safely (the key twice in the file): nothing written, one line that says why', async () => {
  const twice = '{\n  "disableAgentView": true,\n  "extra": { "disableAgentView": true }\n}\n';
  const w = windowWith(() => 'setting', { userText: twice });
  try {
    w.refresh();
    await stateIs(w, 'offUser');
    await w.command('familiar.agentViewTurnOn');
    assert.equal(fs.readFileSync(w.userFile, 'utf8'), twice);
    assert.ok(w.messages('info').some((m) => /did not change your Claude Code settings: it cannot edit that file safely/.test(m.message)));
    assert.equal(w.contexts().get('familiar.agentView'), 'offUser', 'still off, still offered');
  } finally {
    w.cleanup();
  }
});

test('turned off by the environment variable or an old CLI: Turn On writes nothing (no click can write either)', async () => {
  for (const [key, state] of [['env', 'offEnv'], ['old', 'old']]) {
    const w = windowWith(() => key, { userText: USER_TEXT });
    try {
      w.refresh();
      await stateIs(w, state);
      await w.command('familiar.agentViewTurnOn');
      assert.equal(fs.readFileSync(w.userFile, 'utf8'), USER_TEXT, key);
      assert.deepEqual(w.messages('error'), [], key);
    } finally {
      w.cleanup();
    }
  }
});

test('Keep Them Off is remembered, writes no Claude Code file, and Set Up undoes it', async () => {
  const w = windowWith(() => 'setting', { userText: USER_TEXT });
  try {
    w.refresh();
    await stateIs(w, 'offUser');
    await w.command('familiar.agentViewKeepOff');
    assert.equal(w.run.context.globalState.get(KEPT_OFF_KEY), true);
    assert.equal(w.contexts().get('familiar.agentViewKeptOff'), true);
    assert.equal(fs.readFileSync(w.userFile, 'utf8'), USER_TEXT);
    await w.command('familiar.agentViewSetUp');
    assert.equal(w.run.context.globalState.get(KEPT_OFF_KEY), undefined);
    assert.equal(w.contexts().get('familiar.agentViewKeptOff'), false);
  } finally {
    w.cleanup();
  }
});

test('a window started with Keep Them Off chosen earlier shows the quiet card at once', async () => {
  const w = windowWith(() => 'setting', { userText: USER_TEXT, globalState: { [KEPT_OFF_KEY]: true } });
  try {
    w.refresh();
    await stateIs(w, 'offUser');
    assert.equal(w.contexts().get('familiar.agentViewKeptOff'), true);
  } finally {
    w.cleanup();
  }
});

test('turned off while running, then on again: each change is picked up by the next poll, without a restart', async () => {
  let key;
  const w = windowWith(() => key, { userText: '{}\n' });
  try {
    w.refresh();
    await stateIs(w, 'on');
    key = 'env';
    w.refresh();
    await stateIs(w, 'offEnv');
    key = undefined;
    w.refresh();
    await stateIs(w, 'on');
  } finally {
    w.cleanup();
  }
});

test('another failure (not logged in) keeps the error row and is not an agent view state (true negative)', async () => {
  const w = windowWith(() => 'other', { userText: USER_TEXT });
  try {
    w.refresh();
    const rows = await waitFor(async () => { const r = await w.rows('background'); return r.length && /Not logged in/.test(String(r[0].label)) && r; }, 'the Background error row');
    assert.match(String(rows[0].label), /Not logged in/);
    assert.notEqual(w.contexts().get('familiar.agentView'), 'offUser');
    assert.equal(fs.readFileSync(w.userFile, 'utf8'), USER_TEXT);
  } finally {
    w.cleanup();
  }
});

test('with agent view off, every command that needs it says why in one line or runs the terminal alternative; none throws or starts a background session', async () => {
  const w = windowWith(() => 'setting', { userText: USER_TEXT });
  const sessionId = '0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f';
  const saved = { sessionId, cwd: FOLDER, title: 'Saved chat' };
  try {
    w.refresh();
    await stateIs(w, 'offUser');
    const ids = ['familiar.sendToBackground', 'familiar.rename', 'familiar.moveHere', 'familiar.moveToFolder', 'familiar.group.moveHere', 'familiar.group.moveToFolder',
      'familiar.stop', 'familiar.kill', 'familiar.respawn', 'familiar.remove', 'familiar.logs', 'familiar.addDirectory', 'familiar.manageDirectory', 'familiar.openAgentView',
      'familiar.group.stop', 'familiar.group.kill', 'familiar.group.remove', 'familiar.group.removeArchived'];
    for (const id of ids) {
      const before = w.messages('info').length;
      await assert.doesNotReject(w.command(id, { session: saved }), id);
      const said = w.messages('info').slice(before);
      assert.equal(said.length, 1, `${id}: one line`);
      assert.match(said[0].message, /needs background sessions\. Background sessions are off in your Claude Code settings\.$/, id);
      assert.deepEqual(said[0].items.slice(0, 1), ['Set Up'], id);
    }
    await w.command('familiar.attach', { session: saved });
    const terminal = w.run.fake.state.terminals.at(-1);
    assert.deepEqual(terminal.options.shellArgs.slice(-2), ['--resume', sessionId], 'Open in Terminal continues the conversation as an interactive session');
    assert.deepEqual(backgroundCalls(w), [], 'no --bg, attach, stop, rm, respawn, logs or agent view');
    assert.deepEqual(w.messages('error'), []);
    assert.equal(fs.readFileSync(w.userFile, 'utf8'), USER_TEXT);
  } finally {
    w.cleanup();
  }
});

test('Keep Them Off: the refusals become a status line, with no notification to dismiss', async () => {
  const w = windowWith(() => 'setting', { userText: USER_TEXT, globalState: { [KEPT_OFF_KEY]: true } });
  try {
    w.refresh();
    await stateIs(w, 'offUser');
    const before = w.messages().length;
    await w.command('familiar.rename', { session: { sessionId: '0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f', cwd: FOLDER } });
    assert.equal(w.messages().length, before, 'no notification');
    assert.ok(w.run.fake.state.status.some((s) => /Rename Session needs background sessions/.test(s)));
  } finally {
    w.cleanup();
  }
});
