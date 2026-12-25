'use strict';
// The `claude --version` probe: once per activation, one notice per untested version, silent when it fails.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const { setTimeout: delay } = require('node:timers/promises');
const { host } = require('../../src/core');
const { versionNotice } = require('../../src/core/cli-features');
const { READABLE } = require('../../src/core/session-screen');
const { activateExtension, waitFor, refreshAndWait } = require('./harness');

const AGENTS = 'agents --json --all';
const VERSION = '--version';
const SETTLE_MS = 150;
const MAX_PROBE_TIMEOUT_MS = 10000;
const NOTICED_KEY = 'familiar.cliVersionNoticed';
const versionCalls = (calls) => calls.filter((c) => c.args.join(' ') === VERSION);
const agentCalls = (calls) => calls.filter((c) => c.args.join(' ') === AGENTS);

/** A window whose `claude` answers `--version` with `answer` (a string, or a function that returns or throws) and the agents list with []. */
function windowWith(answer, options = {}) {
  const original = host.run;
  const calls = [];
  host.run = async (file, args, opts) => {
    calls.push({ file, args, opts });
    if (args.join(' ') === VERSION) return typeof answer === 'function' ? answer() : answer;
    return args.join(' ') === AGENTS ? '[]' : '';
  };
  const run = activateExtension({ settings: { 'familiar.claudePath': process.execPath }, claudeInstalled: true, ...options });
  const notices = () => run.fake.state.messages.filter((m) => /was tested with Claude Code CLI|has not verified Claude Code/.test(m.message));
  return {
    run, calls, notices,
    versionCalls: () => versionCalls(calls),
    /** The probe has run and its continuation has had time to show a notice. */
    async settled() {
      await waitFor(() => versionCalls(calls).length > 0, 'the version probe');
      await delay(SETTLE_MS);
    },
    cleanup() {
      host.run = original;
      run.cleanup();
    },
  };
}

const fail = (code) => () => { throw Object.assign(new Error('claude: private text /home/someone/project'), { code }); };

test('a fully verified version shows no notice', async () => {
  for (const out of ['2.1.348 (Claude Code)\n', '2.1.357 (Claude Code)\n']) {
    const w = windowWith(out);
    try {
      await w.settled();
      assert.deepEqual(w.notices(), [], out);
      assert.equal(w.run.context.globalState.get(NOTICED_KEY), undefined, 'nothing remembered for a verified version');
    } finally {
      w.cleanup();
    }
  }
});

test('a tested version with unsigned dialogs says which buttons are off', { skip: !READABLE.includes(process.platform) }, async () => {
  const w = windowWith('2.1.353 (Claude Code)\n');
  try {
    await w.settled();
    assert.deepEqual(w.notices().map((n) => n.message), [versionNotice('2.1.353')]);
    assert.match(w.notices()[0].message, /Rewind and card buttons/);
  } finally {
    w.cleanup();
  }
});

test('an untested version shows one non-modal notice, and never again for the same version', async () => {
  const w = windowWith('2.9.9 (Claude Code)\n');
  try {
    await w.settled();
    const [note, ...others] = w.notices();
    assert.deepEqual(others, []);
    assert.equal(note.level, 'info');
    assert.equal(note.modal, false);
    assert.deepEqual(note.items, [], 'no button: the notice only informs');
    assert.equal(note.message, versionNotice('2.9.9'));
    assert.deepEqual(w.run.context.globalState.get(NOTICED_KEY), ['2.9.9']);
    // A refresh runs more polls but not the probe, and shows nothing more.
    await refreshAndWait(w.run, () => agentCalls(w.calls).length);
    assert.equal(w.versionCalls().length, 1, 'one probe per activation');
    assert.equal(w.notices().length, 1);
  } finally {
    w.cleanup();
  }
});

test('the same untested version is not announced again in a later window or session', async () => {
  const w = windowWith('2.9.9 (Claude Code)\n', { globalState: { [NOTICED_KEY]: ['2.9.9'] } });
  try {
    await w.settled();
    assert.deepEqual(w.notices(), []);
  } finally {
    w.cleanup();
  }
});

test('a different untested version after a noticed one is announced, and replaces the remembered one', async () => {
  const w = windowWith('2.9.10 (Claude Code)\n', { globalState: { [NOTICED_KEY]: ['2.9.9'] } });
  try {
    await w.settled();
    assert.equal(w.notices().length, 1);
    assert.deepEqual(w.run.context.globalState.get(NOTICED_KEY), ['2.9.9', '2.9.10']);
  } finally {
    w.cleanup();
  }
});

test('a version older than the tested ones is announced too (no hard minimum, no refusal)', async () => {
  const w = windowWith('2.0.1\n');
  try {
    await w.settled();
    assert.equal(w.notices().length, 1);
    assert.deepEqual(w.run.fake.state.messages.filter((m) => m.level !== 'info'), [], 'no warning and no error');
  } finally {
    w.cleanup();
  }
});

test('a failing probe is silent: no notice, no error message, no error row', async () => {
  for (const answer of [fail('ENOENT'), fail('ETIMEDOUT'), fail(1), fail('ESHIM'), 'not a version', '']) {
    const w = windowWith(answer);
    try {
      await w.settled();
      assert.deepEqual(w.run.fake.state.messages, [], 'no message of any kind');
      assert.equal(w.run.context.globalState.get(NOTICED_KEY), undefined);
      const provider = w.run.fake.state.views['familiar.background'].options.treeDataProvider;
      await waitFor(() => agentCalls(w.calls).length > 0, 'the agents poll');
      assert.equal(provider.error, undefined, 'no error row');
    } finally {
      w.cleanup();
    }
  }
});

test('a missing claude program is reported by the listing, not by the probe', async () => {
  const run = activateExtension();
  try {
    await waitFor(() => run.fake.state.messages.some((m) => m.level === 'error'), 'the missing-CLI notification');
    await delay(SETTLE_MS);
    assert.equal(run.fake.state.messages.filter((m) => m.level === 'error').length, 1, 'one notification, not two');
    assert.equal(run.context.globalState.get(NOTICED_KEY), undefined);
  } finally {
    run.cleanup();
  }
});

test('the probe runs `claude --version` from the home folder with a timeout, trusted or not', async () => {
  for (const trusted of [true, false]) {
    const w = windowWith('2.1.357\n', { trusted, folders: [__dirname] });
    try {
      await w.settled();
      const [call] = w.versionCalls();
      assert.deepEqual(call.args, [VERSION]);
      assert.equal(call.file, process.execPath);
      assert.equal(call.opts.cwd, os.homedir(), 'never a workspace folder');
      assert.equal(call.opts.timeoutMs > 0 && call.opts.timeoutMs <= MAX_PROBE_TIMEOUT_MS, true);
      assert.equal(w.versionCalls().length, 1);
    } finally {
      w.cleanup();
    }
  }
});

test('the probe never runs a program named by a workspace-scope familiar.claudePath: only the user-scope value counts', async () => {
  const workspaceProgram = __filename;
  // User scope set: that program runs, at startup and after a change of the setting.
  const withUser = windowWith('2.1.357\n', { workspaceSettings: { 'familiar.claudePath': workspaceProgram }, trusted: true });
  try {
    await withUser.settled();
    changeSettings(withUser.run, 'familiar.claudePath');
    await waitFor(() => withUser.versionCalls().length === 2, 'the probe after the change');
    assert.deepEqual(withUser.versionCalls().map((c) => c.file), [process.execPath, process.execPath]);
  } finally {
    withUser.cleanup();
  }
  // User scope unset: the default lookup runs, never the workspace program.
  const withoutUser = windowWith('2.1.357\n', { settings: { 'familiar.claudePath': undefined }, workspaceSettings: { 'familiar.claudePath': workspaceProgram } });
  try {
    await withoutUser.settled();
    const [call] = withoutUser.versionCalls();
    assert.notEqual(call.file, workspaceProgram);
    assert.equal(withoutUser.calls.some((c) => c.file === workspaceProgram), false, 'no call at all used the workspace program');
  } finally {
    withoutUser.cleanup();
  }
});

test('an untested version is announced in Restricted Mode as well', async () => {
  const w = windowWith('2.9.9\n', { trusted: false });
  try {
    await w.settled();
    assert.equal(w.notices().length, 1);
  } finally {
    w.cleanup();
  }
});

test('a probe that answers after the window closed shows nothing', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const w = windowWith(() => gate.then(() => '2.9.9\n'));
  try {
    await waitFor(() => w.versionCalls().length > 0, 'the version probe');
    w.run.dispose();
    release();
    await delay(SETTLE_MS);
    assert.deepEqual(w.notices(), []);
    assert.equal(w.run.context.globalState.get(NOTICED_KEY), undefined);
  } finally {
    w.cleanup();
  }
});

/** Tell the extension that `keys` changed, as VS Code does: a section is affected when a changed key is it or below it. */
const changeSettings = (run, ...keys) => run.fake.state.configChanged.fire({
  affectsConfiguration: (section) => keys.some((key) => key === section || key.startsWith(`${section}.`)),
});
/** A claude whose `--version` gives the next of `versions` on each call (a function is called; the last entry repeats). */
const versionsInTurn = (...versions) => {
  let n = 0;
  return () => {
    const next = versions[Math.min(n, versions.length - 1)];
    n += 1;
    return typeof next === 'function' ? next() : next;
  };
};
const diagnosticsOf = async (run) => {
  await run.fake.vscode.commands.executeCommand('familiar.copyDiagnostics');
  return run.fake.state.clipboard[run.fake.state.clipboard.length - 1];
};

test('changing familiar.claudePath runs one new probe, and Copy Diagnostics and the notice follow the new CLI', async () => {
  const w = windowWith(versionsInTurn('2.1.357\n', '2.9.9\n'));
  try {
    await w.settled();
    assert.match(await diagnosticsOf(w.run), /^Claude Code CLI: 2\.1\.357 \(tested\)$/m);
    changeSettings(w.run, 'familiar.claudePath');
    await waitFor(() => w.versionCalls().length === 2, 'the second probe');
    await delay(SETTLE_MS);
    assert.equal(w.versionCalls().length, 2, 'exactly one new probe');
    assert.match(await diagnosticsOf(w.run), /^Claude Code CLI: 2\.9\.9 \(not in the tested list: 2\.1\.348, 2\.1\.353 and 2\.1\.357\)$/m);
    assert.equal(w.notices().length, 1);
    assert.deepEqual(w.run.context.globalState.get(NOTICED_KEY), ['2.9.9']);
    const [first, second] = w.versionCalls();
    assert.deepEqual([second.args, second.opts.cwd, second.opts.timeoutMs], [[VERSION], os.homedir(), first.opts.timeoutMs], 'the same safe call as the first');
  } finally {
    w.cleanup();
  }
});

test('a change of another familiar setting, or of another extension, runs no probe', async () => {
  const w = windowWith('2.1.357\n');
  try {
    await w.settled();
    changeSettings(w.run, 'familiar.pollSeconds');
    changeSettings(w.run, 'familiar.claudePathology');
    changeSettings(w.run, 'editor.fontSize');
    await delay(SETTLE_MS);
    assert.equal(w.versionCalls().length, 1);
  } finally {
    w.cleanup();
  }
});

test('changes while a probe runs give at most one more probe, however many came', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const w = windowWith(versionsInTurn(() => gate.then(() => '2.1.357\n'), '2.1.357\n'));
  try {
    await waitFor(() => w.versionCalls().length === 1, 'the first probe');
    for (let i = 0; i < 5; i += 1) changeSettings(w.run, 'familiar.claudePath');
    await delay(SETTLE_MS);
    assert.equal(w.versionCalls().length, 1, 'none in parallel with the one in flight');
    release();
    await waitFor(() => w.versionCalls().length === 2, 'the one waiting probe');
    await delay(SETTLE_MS);
    assert.equal(w.versionCalls().length, 2, 'five changes made one more probe');
    changeSettings(w.run, 'familiar.claudePath');
    await waitFor(() => w.versionCalls().length === 3, 'a change after both probes finished probes again');
  } finally {
    release();
    w.cleanup();
  }
});

test('one notice per version still holds when the path switches between CLIs', async () => {
  const w = windowWith(versionsInTurn('2.9.9\n', '2.9.10\n', '2.9.9\n', '2.9.10\n', '2.1.357\n', '2.9.9\n'));
  try {
    await w.settled();
    for (let n = 2; n <= 6; n += 1) {
      changeSettings(w.run, 'familiar.claudePath');
      await waitFor(() => w.versionCalls().length === n, `probe ${n}`);
      await delay(SETTLE_MS);
    }
    assert.equal(w.notices().length, 2, 'one for 2.9.9 and one for 2.9.10, none for the repeats or the tested one');
    assert.deepEqual(w.run.context.globalState.get(NOTICED_KEY), ['2.9.9', '2.9.10']);
  } finally {
    w.cleanup();
  }
});

test('a probe that fails after a change is silent and Copy Diagnostics shows the failure', async () => {
  const w = windowWith(versionsInTurn('2.1.357\n', fail('ENOENT')));
  try {
    await w.settled();
    changeSettings(w.run, 'familiar.claudePath');
    await waitFor(() => w.versionCalls().length === 2, 'the second probe');
    await delay(SETTLE_MS);
    assert.deepEqual(w.run.fake.state.messages, []);
    assert.match(await diagnosticsOf(w.run), /^CLI probe: failed \(ENOENT\)$/m);
  } finally {
    w.cleanup();
  }
});

test('after the window closed a path change runs no probe', async () => {
  const w = windowWith('2.1.357\n');
  try {
    await w.settled();
    w.run.dispose();
    changeSettings(w.run, 'familiar.claudePath');
    await delay(SETTLE_MS);
    assert.equal(w.versionCalls().length, 1);
  } finally {
    w.cleanup();
  }
});

test('a stored value of an older shape counts as nothing noticed', async () => {
  const w = windowWith('2.9.9\n', { globalState: { [NOTICED_KEY]: 'not a list' } });
  try {
    await w.settled();
    assert.equal(w.notices().length, 1);
    assert.deepEqual(w.run.context.globalState.get(NOTICED_KEY), ['2.9.9']);
  } finally {
    w.cleanup();
  }
});

test('the list of noticed versions keeps the newest 20', async () => {
  const old = Array.from({ length: 20 }, (_, i) => `3.0.${i}`);
  const w = windowWith('2.9.9\n', { globalState: { [NOTICED_KEY]: old } });
  try {
    await w.settled();
    assert.deepEqual(w.run.context.globalState.get(NOTICED_KEY), [...old.slice(1), '2.9.9']);
  } finally {
    w.cleanup();
  }
});

test('a probe still running at deactivation (Reload Window) is killed: its call carries the signal of the window, aborted on dispose', async () => {
  const original = host.run;
  let seen;
  host.run = async (file, args, opts) => {
    if (args.join(' ') === VERSION) {
      seen = opts.signal;
      return new Promise((resolve, reject) => opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { code: 'ABORT_ERR' })), { once: true }));
    }
    return args.join(' ') === AGENTS ? '[]' : '';
  };
  const run = activateExtension({ settings: { 'familiar.claudePath': process.execPath }, claudeInstalled: true });
  try {
    await waitFor(() => seen !== undefined, 'the version probe');
    assert.equal(seen.aborted, false, 'running while the window lives');
    run.dispose();
    assert.equal(seen.aborted, true, 'the child is told to end when the window is disposed');
    await delay(SETTLE_MS);
    assert.deepEqual(run.fake.state.messages.filter((m) => /Claude Code CLI/.test(m.message)), [], 'a killed probe shows nothing');
  } finally {
    host.run = original;
    run.cleanup();
  }
});
