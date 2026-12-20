'use strict';
// The `claude --version` probe: once per activation, one notice per untested version, silent when it fails.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const { setTimeout: delay } = require('node:timers/promises');
const { host } = require('../../src/core');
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
  const notices = () => run.fake.state.messages.filter((m) => /was tested with Claude Code CLI/.test(m.message));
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

test('a tested version shows no notice, for either tested version', async () => {
  for (const out of ['2.1.348 (Claude Code)\n', '2.1.353 (Claude Code)\n']) {
    const w = windowWith(out);
    try {
      await w.settled();
      assert.deepEqual(w.notices(), [], out);
      assert.equal(w.run.context.globalState.get(NOTICED_KEY), undefined, 'nothing remembered for a tested version');
    } finally {
      w.cleanup();
    }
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
    assert.match(note.message, /2\.1\.348 and 2\.1\.353/);
    assert.match(note.message, /yours is 2\.9\.9\./);
    assert.equal(w.run.context.globalState.get(NOTICED_KEY), '2.9.9');
    // A refresh runs more polls but not the probe, and shows nothing more.
    await refreshAndWait(w.run, () => agentCalls(w.calls).length);
    assert.equal(w.versionCalls().length, 1, 'one probe per activation');
    assert.equal(w.notices().length, 1);
  } finally {
    w.cleanup();
  }
});

test('the same untested version is not announced again in a later window or session', async () => {
  const w = windowWith('2.9.9 (Claude Code)\n', { globalState: { [NOTICED_KEY]: '2.9.9' } });
  try {
    await w.settled();
    assert.deepEqual(w.notices(), []);
  } finally {
    w.cleanup();
  }
});

test('a different untested version after a noticed one is announced, and replaces the remembered one', async () => {
  const w = windowWith('2.9.10 (Claude Code)\n', { globalState: { [NOTICED_KEY]: '2.9.9' } });
  try {
    await w.settled();
    assert.equal(w.notices().length, 1);
    assert.equal(w.run.context.globalState.get(NOTICED_KEY), '2.9.10');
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
    const w = windowWith('2.1.353\n', { trusted, folders: [__dirname] });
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
