'use strict';
// The hook as the terminal plugin runs it (E5b B6b): the command line comes from the rendered hooks.json, the CLI gives the request on stdin.
// A session with no window listening exits at once with no output; with a window listening it waits for a signed decision (up to ten minutes).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('node:child_process');
const h = require('./helpers');
const fx = require('./hook-fixture');
const hook = require('../../src/core/hook-protocol');
const plugin = require('../../src/core/approval-plugin');
const settings = require('../../src/core/hook-settings');

test.after(h.cleanup);

const POSIX = process.platform !== 'win32';
const ALLOW = hook.buildDecision('permission', {}, { choice: 'once' });
/**
 * The no-lease exit may cost this much beyond a bare start of the same program (median of paired runs). The earlier bound was 100 ms for the
 * whole run at p95, about 40 ms of it the node start-up (Linux, 2026-12-22); a loaded runner stretches that start-up and failed the p95
 * (CI 2026-12-25; 207 to 245 ms at load 38 on 16 cores, where the hook's own part stayed at 34 to 36 ms).
 */
const NO_LEASE_OWN_MS = process.platform === 'linux' ? 60 : 250;
const RUNS = 20;
const median = (values) => [...values].sort((a, b) => a - b)[values.length >> 1];
/** No single no-lease run may wait: the ack patience alone is 2000 ms, so any run that waited for it shows here even when the median does not. */
const NO_LEASE_MAX_OWN_MS = 1000;

/** The PermissionRequest command of a rendered plugin whose hook programs are the repository's own (as the extension copies them). */
function pluginCommand(spool) {
  const files = plugin.renderFiles({ spoolDir: spool, hookDir: fx.HOOK_DIR, publicKey: fx.KEYS.publicKey, platform: 'linux', execPath: process.execPath, waitSeconds: 30 });
  const entry = JSON.parse(files[path.join('hooks', 'hooks.json')]).hooks.PermissionRequest[0].hooks[0];
  return entry;
}

/** Run the command of the plugin's hook entry: spawned directly with its args, as the CLI does for exec form. */
function runEntry(entry, { stdin = fx.payload(), limitMs = 15000, onStart } = {}) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(entry.command, entry.args, { stdio: ['pipe', 'pipe', 'pipe'], timeout: limitMs, killSignal: 'SIGKILL' });
    let stdout = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, ms: Date.now() - started, child }));
    child.stdin.on('error', () => {});
    child.stdin.end(stdin);
    if (onStart) onStart(child);
  });
}

test('the plugin hook entry is exec form, waits ten minutes by default and its CLI timeout is that plus a margin', () => {
  const spool = fx.makeSpool();
  const entry = pluginCommand(spool);
  assert.ok(Array.isArray(entry.args));
  assert.equal(entry.timeout, 30 + settings.HOOK_MARGIN_S);
  assert.equal(settings.WAIT_SECONDS, 600, 'ten minutes');
  const dflt = JSON.parse(plugin.renderFiles({ spoolDir: spool, hookDir: fx.HOOK_DIR, publicKey: fx.KEYS.publicKey, platform: 'linux', execPath: process.execPath })[path.join('hooks', 'hooks.json')]).hooks.PermissionRequest[0].hooks[0];
  assert.equal(dflt.timeout, 600 + settings.HOOK_MARGIN_S);
  assert.ok(dflt.args.includes('600'));
  assert.deepEqual(dflt.args.slice(-3), ['600', '600', '2000'], 'wait, patience, and the 2 s the terminal plugin gives a window to acknowledge');
});

test('no window listening: exit 0 at once with no output and no request file; over 20 runs it costs little more than starting the program', { skip: !POSIX }, async () => {
  const spool = fx.makeSpool({ lease: false });
  const entry = pluginCommand(spool);
  // Each run is paired with a bare start of the same command line's program, taken right before it: the load of the moment slows both, and
  // the difference is what the hook itself does. Waiting of any kind (the ack patience, a poll) would add to every run, so the median shows it.
  const program = entry.args.indexOf(process.execPath);
  assert.ok(program >= 0, 'the hook runs this node');
  const bare = { ...entry, args: [...entry.args.slice(0, program + 1), '-e', ''] };
  const own = [];
  for (let i = 0; i < RUNS; i += 1) {
    const start = await runEntry(bare, { stdin: '' });
    const run = await runEntry(entry);
    assert.equal(run.code, 0);
    assert.equal(run.stdout, '');
    own.push(run.ms - start.ms);
  }
  assert.deepEqual(fx.requests(spool), []);
  assert.ok(median(own) < NO_LEASE_OWN_MS, `median ${median(own)} ms beyond a bare start: ${own.join(',')}`);
  assert.ok(Math.max(...own) < NO_LEASE_MAX_OWN_MS, `the slowest run ${Math.max(...own)} ms beyond a bare start: ${own.join(',')}`);
});

test('no window listening, many sessions: each one exits at once, none writes anything', { skip: !POSIX }, async () => {
  const spool = fx.makeSpool({ lease: false });
  const entry = pluginCommand(spool);
  const runs = await Promise.all(Array.from({ length: 8 }, (_, i) => runEntry(entry, { stdin: fx.payload({ session_id: `1111111${i}-1111-4111-8111-111111111111` }) })));
  for (const run of runs) assert.deepEqual([run.code, run.stdout], [0, '']);
  assert.deepEqual(fx.requests(spool), []);
  assert.deepEqual(fs.readdirSync(path.join(spool, 'dec')), []);
});

test('a stale lease (a window gone for over two minutes) is no lease: exit at once', { skip: !POSIX }, async () => {
  const spool = fx.makeSpool({ lease: -400 });
  const run = await runEntry(pluginCommand(spool));
  assert.deepEqual([run.code, run.stdout], [0, '']);
  assert.deepEqual(fx.requests(spool), []);
});

test('a window listening: the hook writes its request, waits, and prints only the signed decision', { skip: !POSIX }, async () => {
  const spool = fx.makeSpool();
  let acted;
  const run = await runEntry(pluginCommand(spool), {
    onStart: () => {
      acted = (async () => {
        const name = await fx.until(() => fx.requests(spool)[0], 'the request file');
        assert.equal(await fx.answerOf(spool, name.slice(0, -5), ALLOW), 'written');
      })();
    },
  });
  await acted;
  assert.equal(run.code, 0);
  assert.deepEqual(JSON.parse(run.stdout).hookSpecificOutput.decision, { behavior: 'allow' });
  assert.deepEqual(fx.requests(spool), [], 'the request is removed when it ends');
});

test('a window listening but nobody answering: it waits (not fail-open early) and a cancel ends it with no output', { skip: !POSIX }, async () => {
  const spool = fx.makeSpool();
  let id;
  const run = await runEntry(pluginCommand(spool), {
    onStart: () => {
      fx.until(() => fx.requests(spool)[0], 'the request file').then((name) => {
        id = name.slice(0, -5);
        setTimeout(() => fs.writeFileSync(path.join(spool, 'cancel', id), ''), 400);
      });
    },
  });
  assert.deepEqual([run.code, run.stdout], [0, '']);
  assert.ok(run.ms >= 350, `it waited ${run.ms} ms before the cancel`);
});

test('the hook never decides on its own: an unsigned decision file for a plugin request is not printed', { skip: !POSIX }, async () => {
  const spool = fx.makeSpool();
  const run = await runEntry(pluginCommand(spool), {
    onStart: () => {
      fx.until(() => fx.requests(spool)[0], 'the request file').then((name) => {
        fs.writeFileSync(path.join(spool, 'dec', name.slice(0, -5)), `${ALLOW}\n`, { mode: 0o600 });
      });
    },
  });
  assert.deepEqual([run.code, run.stdout], [0, '']);
});

test('the hooks of the plugin carry no environment block: the editor runs as Node for that one process only', () => {
  const spool = fx.makeSpool();
  const text = JSON.stringify(pluginCommand(spool));
  assert.ok(!text.includes('"env"'));
  assert.deepEqual(pluginCommand(spool).args.slice(0, 2), ['ELECTRON_RUN_AS_NODE=1', process.execPath]);
});
