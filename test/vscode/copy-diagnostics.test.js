'use strict';
// "Familiar: Copy Diagnostics": what reaches the clipboard, and what never does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { setTimeout: delay } = require('node:timers/promises');
const { host } = require('../../src/core');
const { REPO, MANIFEST } = require('./fake-vscode');
const { activateExtension, ensureJobStates, waitFor, refreshAndWait } = require('./harness');

const COMMAND = 'familiar.copyDiagnostics';
const AGENTS = 'agents --json --all';
const VERSION = '--version';
const SETTLE_MS = 150;
const FOLDER = __dirname;
const SESSION = { job: '5b1f9c2e-7d3a-4e8b-9a60-1c2d3e4f5a6b', panel: '6c2a0d3f-8e4b-4f9c-8b71-2d3e4f5a6b7c', saved: '7d3b1e4a-9f5c-4a0d-9c82-3e4f5a6b7c8d' };
const JOB_ID = 'c0ffee42';
const TITLES = ['Payroll migration plan', 'Zebra quarterly secret', 'Saved acme conversation'];
const SUMMARY = 'confidential acme migration step';
const OUTSIDE_FOLDER = '/srv/clients/acme-confidential/app';
const encode = (dir) => dir.replace(/[^A-Za-z0-9]/g, '-');

const lastText = (run) => run.fake.state.clipboard[run.fake.state.clipboard.length - 1];
const copy = async (run) => {
  const before = run.fake.state.clipboard.length;
  await run.fake.vscode.commands.executeCommand(COMMAND);
  assert.equal(run.fake.state.clipboard.length, before + 1, 'one write to the clipboard');
  return lastText(run);
};
const lineOf = (text, label) => (text.match(new RegExp(`^${label}: (.*)$`, 'm')) || [])[1];

/** A window whose claude answers `--version` with `version` and the agents list with `rows` (or throws `agentsError`). */
function windowWith({ version = '2.1.353\n', rows = [], agentsError, ...options } = {}) {
  const original = host.run;
  const state = { agentCalls: 0 };
  host.run = async (file, args) => {
    const line = args.join(' ');
    if (line === VERSION) {
      if (version instanceof Error) throw version;
      return version;
    }
    if (line !== AGENTS) return '';
    state.agentCalls += 1;
    if (agentsError) throw agentsError;
    ensureJobStates(rows);
    return JSON.stringify(rows);
  };
  const run = activateExtension({ settings: { 'familiar.claudePath': process.execPath }, claudeInstalled: true, ...options });
  return {
    run, state,
    async settled() {
      await waitFor(() => state.agentCalls > 0, 'the first agents poll');
      await delay(SETTLE_MS);
    },
    cleanup() {
      host.run = original;
      run.cleanup();
    },
  };
}

test('the command is contributed, registered and in no palette-hiding entry', () => {
  assert.ok(MANIFEST.contributes.commands.some((c) => c.command === COMMAND && c.title === 'Copy Diagnostics' && c.category === 'Familiar'));
  assert.equal(MANIFEST.contributes.menus.commandPalette.some((e) => e.command === COMMAND && e.when === 'false'), false);
});

test('it copies the report to the clipboard and confirms with one short non-modal notice', async () => {
  const w = windowWith();
  try {
    await w.settled();
    const text = await copy(w.run);
    const notices = w.run.fake.state.messages.filter((m) => /copied to the clipboard/.test(m.message));
    assert.equal(notices.length, 1);
    assert.equal(notices[0].level, 'info');
    assert.equal(notices[0].modal, false);
    assert.equal(notices[0].message, 'Familiar diagnostics copied to the clipboard.');
    assert.equal(lineOf(text, 'Familiar'), MANIFEST.version);
    assert.equal(lineOf(text, 'Visual Studio Code'), '1.99.0 (Visual Studio Code)');
    assert.equal(lineOf(text, 'Claude Code CLI'), '2.1.353 (tested)');
    assert.equal(lineOf(text, 'CLI probe'), 'ok');
    assert.equal(lineOf(text, 'Operating system'), `${os.platform()} ${os.release().match(/^\d+\.\d+/)[0]} ${os.arch()}`);
    assert.equal(lineOf(text, 'Remote'), 'local');
    assert.equal(lineOf(text, 'Workspace trust'), 'trusted');
    assert.equal(lineOf(text, 'Official Claude Code extension'), 'installed');
    assert.equal(lineOf(text, 'Last CLI error class'), 'none');
    // The first heartbeat may still be running (the Windows process query is slow): `pending` has no age yet.
    assert.match(lineOf(text, 'Window heartbeat'), /^(ok|pending|no-start-key)( |$)/);
    assert.deepEqual(w.run.fake.state.opened, [], 'nothing is opened');
  } finally {
    w.cleanup();
  }
});

test('it lists every familiar.* setting except claudePath, which is only set or unset', async () => {
  const w = windowWith({ settings: { 'familiar.claudePath': process.execPath, 'familiar.pollSeconds': 7, 'familiar.sortBy': 'timeDesc' } });
  try {
    await w.settled();
    const text = await copy(w.run);
    const others = Object.keys(MANIFEST.contributes.configuration.properties).filter((k) => k !== 'familiar.claudePath');
    for (const key of others) assert.match(text, new RegExp(`^ {2}${key.replace(/\./g, '\\.')}: `, 'm'), key);
    assert.match(text, /^ {2}familiar\.pollSeconds: 7$/m);
    assert.match(text, /^ {2}familiar\.sortBy: "timeDesc"$/m);
    assert.match(text, /^ {2}familiar\.claudePath: set$/m);
    assert.equal(text.includes(process.execPath), false, 'the program path is not in the report');
  } finally {
    w.cleanup();
  }
});

test('an unset claudePath reads unset, and an empty one too', async () => {
  for (const claudePath of [undefined, '', '   ']) {
    const w = windowWith({ settings: { 'familiar.claudePath': claudePath } });
    try {
      assert.match(await copy(w.run), /^ {2}familiar\.claudePath: unset$/m);
    } finally {
      w.cleanup();
    }
  }
});

test('a setting that holds a path is never copied, even when it is not claudePath', async () => {
  const w = windowWith({ settings: { 'familiar.claudePath': process.execPath, 'familiar.otherFolderOpen': OUTSIDE_FOLDER } });
  try {
    await w.settled();
    const text = await copy(w.run);
    assert.match(text, /^ {2}familiar\.otherFolderOpen: other$/m);
    assert.equal(text.includes('acme'), false);
  } finally {
    w.cleanup();
  }
});

test('it holds no title, path, session id or job id of the window\'s sessions', async () => {
  const rows = [
    { kind: 'background', id: JOB_ID, sessionId: SESSION.job, cwd: OUTSIDE_FOLDER, name: TITLES[0], summary: SUMMARY, state: 'working', pid: 2147483646 },
    { kind: 'interactive', sessionId: SESSION.panel, cwd: FOLDER, name: TITLES[1], pid: 2147483645, inPanel: true },
  ];
  const w = windowWith({ rows, folders: [FOLDER] });
  try {
    const savedDir = path.join(w.run.configDir, 'projects', encode(FOLDER));
    fs.mkdirSync(savedDir, { recursive: true });
    fs.writeFileSync(path.join(savedDir, `${SESSION.saved}.jsonl`), [
      { type: 'user', cwd: FOLDER, sessionId: SESSION.saved, message: { role: 'user', content: TITLES[2] } },
      { type: 'ai-title', aiTitle: TITLES[2], sessionId: SESSION.saved },
    ].map((l) => JSON.stringify(l)).join('\n') + '\n');
    await w.settled();
    // The saved conversations are scanned while Projects is on screen.
    const projects = w.run.fake.state.views['familiar.projects'];
    projects.visible = true;
    projects.visibility.fire({ visible: true });
    await refreshAndWait(w.run, () => w.state.agentCalls);
    let text;
    let counts;
    await waitFor(async () => {
      text = await copy(w.run);
      counts = Object.fromEntries(lineOf(text, 'Sessions by state').split(', ').map((p) => p.split(' ')).map(([k, v]) => [k, Number(v)]));
      return Object.values(counts).reduce((a, b) => a + b, 0) === 3;
    }, 'the background job, the chat-panel row and the saved conversation to be counted');
    assert.equal(counts.working, 1);
    assert.equal(counts.panel, 1);
    const forbidden = [
      ...TITLES, SUMMARY, OUTSIDE_FOLDER, 'acme', 'confidential', FOLDER, REPO, w.run.scratch, w.run.configDir, w.run.missing, os.homedir(), process.execPath, path.dirname(process.execPath),
      ...Object.values(SESSION), ...Object.values(SESSION).map((id) => id.slice(0, 8)), JOB_ID,
    ];
    for (const secret of forbidden) assert.equal(text.includes(secret), false, `the report holds ${JSON.stringify(secret)}`);
  } finally {
    w.cleanup();
  }
});

test('the last CLI error is its class only: the code, never the message with its private text', async () => {
  const error = Object.assign(new Error(`claude failed in ${OUTSIDE_FOLDER}: Payroll migration plan`), { code: 3 });
  const w = windowWith({ agentsError: error });
  try {
    await w.settled();
    const text = await copy(w.run);
    assert.equal(lineOf(text, 'Last CLI error class'), 'EXIT_3');
    for (const secret of ['acme', 'Payroll', 'failed', OUTSIDE_FOLDER]) assert.equal(text.includes(secret), false, secret);
  } finally {
    w.cleanup();
  }
});

test('a missing CLI shows as ENOENT, for the last error and the probe', async () => {
  const missing = Object.assign(new Error('claude was not found'), { code: 'ENOENT' });
  const w = windowWith({ agentsError: missing, version: missing });
  try {
    await w.settled();
    const text = await copy(w.run);
    assert.equal(lineOf(text, 'Last CLI error class'), 'ENOENT');
    assert.equal(lineOf(text, 'CLI probe'), 'failed (ENOENT)');
    assert.equal(lineOf(text, 'Claude Code CLI'), 'unknown');
  } finally {
    w.cleanup();
  }
});

test('an untested CLI version is named with the tested list', async () => {
  const w = windowWith({ version: '2.9.9 (Claude Code)\n' });
  try {
    await w.settled();
    assert.equal(lineOf(await copy(w.run), 'Claude Code CLI'), '2.9.9 (not in the tested list: 2.1.348, 2.1.353 and 2.1.357)');
  } finally {
    w.cleanup();
  }
});

test('it works in Restricted Mode, says so, and the heartbeat reports a poll that ran', async () => {
  const w = windowWith({ trusted: false });
  try {
    await w.settled();
    let text;
    await waitFor(async () => {
      text = await copy(w.run);
      return /^Window heartbeat: ok /m.test(text);
    }, 'the first heartbeat');
    assert.equal(lineOf(text, 'Workspace trust'), 'restricted');
    assert.equal(lineOf(text, 'CLI probe'), 'ok');
  } finally {
    w.cleanup();
  }
});

test('a remote window names its kind', async () => {
  const w = windowWith({ remoteName: 'ssh-remote' });
  try {
    assert.equal(lineOf(await copy(w.run), 'Remote'), 'ssh-remote');
  } finally {
    w.cleanup();
  }
});

test('before the probe has answered it says so instead of waiting', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const original = host.run;
  host.run = async (file, args) => (args.join(' ') === VERSION ? gate.then(() => '2.1.353\n') : '[]');
  const run = activateExtension({ settings: { 'familiar.claudePath': process.execPath } });
  try {
    const text = await copy(run);
    assert.equal(lineOf(text, 'CLI probe'), 'not finished');
    assert.equal(lineOf(text, 'Claude Code CLI'), 'not checked yet');
  } finally {
    release();
    host.run = original;
    run.cleanup();
  }
});

test('a clipboard that refuses gives one error notice and no confirmation', async () => {
  const w = windowWith();
  try {
    w.run.fake.vscode.env.clipboard.writeText = async () => { throw new Error('clipboard unavailable'); };
    await w.run.fake.vscode.commands.executeCommand(COMMAND);
    const messages = w.run.fake.state.messages.filter((m) => /clipboard/.test(m.message));
    assert.deepEqual(messages.map((m) => [m.level, m.message]), [['error', 'Could not copy the diagnostics to the clipboard.']]);
  } finally {
    w.cleanup();
  }
});
