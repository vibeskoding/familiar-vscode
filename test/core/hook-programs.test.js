'use strict';
// The two hook programs (media/hook/familiar-hook.js and familiar-hook.sh) as child processes against a real spool folder: the Node program
// waits for a signed decision, the sh program only logs; every failure falls open (exit 0, no output, so the terminal dialog stays). The
// spool folder and the public key reach the hook as arguments, never through the environment (E5b security: FAMILIAR_SPOOL self-approval).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('node:child_process');
const h = require('./helpers');
const hook = require('../../src/core/hook-protocol');
const spoolAuth = require('../../src/core/spool-auth');
const fx = require('./hook-fixture');

test.after(h.cleanup);

const ALLOW = hook.buildDecision('permission', {}, { choice: 'once' });
const DENY = hook.buildDecision('permission', {}, { choice: 'no' });
const node = fx.NODE;

/** Run the Node hook, wait until its request file exists, call `act(id, spool)`, and resolve the run. */
async function answered(options, act) {
  const spool = options.spool || fx.makeSpool();
  let acted;
  const run = await fx.runHook(node, 'PermissionRequest', {
    spool, stdin: fx.payload(), wait: 30, ...options,
    onStart: () => {
      acted = (async () => {
        const name = await fx.until(() => fx.requests(spool)[0], 'the request file');
        await act(name.slice(0, -5), spool);
      })();
    },
  });
  await acted;
  return { run, spool };
}

const quiet = (run) => {
  assert.equal(run.code, 0);
  assert.equal(run.stdout, '');
};

test('fail-open: no window ever listened (no lease, an empty lease folder), no output, no request file, fast', async () => {
  const spool = fx.makeSpool({ lease: false });
  const run = await fx.runHook(node, 'PermissionRequest', { spool, stdin: fx.payload() });
  quiet(run);
  assert.deepEqual(fx.requests(spool), []);
  assert.ok(run.ms < 3000, `took ${run.ms} ms`);
});

test('fail-open: a lease that ran out two minutes ago is a window that is gone', async () => {
  const spool = fx.makeSpool({ lease: -130 });
  const run = await fx.runHook(node, 'PermissionRequest', { spool, stdin: fx.payload() });
  quiet(run);
  assert.deepEqual(fx.requests(spool), []);
});

test('fail-open: garbage and a name that is not a window id are no lease', async () => {
  const spool = fx.makeSpool({ lease: false });
  fs.writeFileSync(path.join(spool, 'lease', 'w1'), '12ab\n');
  fs.writeFileSync(path.join(spool, 'lease', 'not a window.id'), `${Math.floor(Date.now() / 1000) + 60}\n`);
  const run = await fx.runHook(node, 'PermissionRequest', { spool, stdin: fx.payload() });
  quiet(run);
  assert.deepEqual(fx.requests(spool), []);
});

test('fail-open: no spool argument, a folder that does not exist, and a folder that is a link', async () => {
  for (const spool of [undefined, path.join(h.tempDir('test-hook-'), 'missing')]) quiet(await fx.runHook(node, 'PermissionRequest', { spool, stdin: fx.payload() }));
  if (process.platform === 'win32') return;
  const real = fx.makeSpool();
  const link = path.join(h.tempDir('test-hook-'), 'link');
  fs.symlinkSync(real, link);
  quiet(await fx.runHook(node, 'PermissionRequest', { spool: link, stdin: fx.payload() }));
  assert.deepEqual(fx.requests(real), []);
});

test('fail-open: a missing or malformed public key means nothing could be verified, so nothing waits', async () => {
  for (const key of [null, '', 'short', `${fx.KEYS.publicKey}!!`]) {
    const spool = fx.makeSpool();
    quiet(await fx.runHook(node, 'PermissionRequest', { spool, key, stdin: fx.payload() }));
    assert.deepEqual(fx.requests(spool), [], String(key));
  }
});

test('SECURITY: FAMILIAR_SPOOL in the environment is ignored; the folder comes only from the argument', async () => {
  const spool = fx.makeSpool();
  const run = await fx.runHook(node, 'PermissionRequest', { env: { FAMILIAR_SPOOL: spool, FAMILIAR_WAIT: '30' }, stdin: fx.payload() });
  quiet(run);
  assert.deepEqual(fx.requests(spool), [], 'a hook fed the folder through the environment would wait here');
  assert.ok(!fs.readFileSync(fx.NODE.file, 'utf8').includes('FAMILIAR_SPOOL'));
  assert.ok(!fs.readFileSync(fx.SH.file, 'utf8').includes('FAMILIAR_SPOOL'));
});

test('a request of 300 KB is written whole: a long request is answered in its card, not in the terminal', async () => {
  const command = 'x'.repeat(300 * 1024);
  const { run, spool } = await answered({ stdin: fx.payload({ tool_input: { command } }) }, (id, dir) => {
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'req', `${id}.json`), 'utf8')).tool_input.command.length, command.length);
    fx.answerOf(dir, id, DENY);
  });
  assert.equal(run.stdout.trim(), DENY);
  assert.deepEqual(fx.requests(spool), []);
});

test('fail-open: a request over the technical size bound is not written', async () => {
  const spool = fx.makeSpool();
  const big = fx.payload({ tool_input: { command: 'x'.repeat(hook.LIMITS.REQUEST_BYTES + 10) } });
  quiet(await fx.runHook(node, 'PermissionRequest', { spool, stdin: big, limitMs: 60000 }));
  assert.deepEqual(fx.requests(spool), []);
});

test('a signed decision is printed once, the request is removed, and both ends are logged', async () => {
  const { run, spool } = await answered({}, (id, dir) => {
    assert.ok(hook.isCardId(id), id);
    assert.equal(hook.parseRequest(fs.readFileSync(path.join(dir, 'req', `${id}.json`), 'utf8')).toolName, 'Bash');
    return fx.answerOf(dir, id, ALLOW).then(async (first) => {
      assert.equal(first, 'written');
      assert.equal(await fx.answerOf(dir, id, ALLOW), 'lost', 'a second writer loses');
    });
  });
  assert.equal(run.code, 0);
  assert.equal(run.stdout.trim(), ALLOW);
  assert.deepEqual(fx.requests(spool), []);
  assert.deepEqual(fs.readdirSync(path.join(spool, 'dec')), []);
  const log = fx.events(spool);
  assert.deepEqual(log.map((e) => `${e.what}:${e.reason || ''}`), ['request:', 'end:decided']);
  assert.ok(log.every((e) => e.ev === 'PermissionRequest' && e.pid > 0));
});

test('a plan far over 64 KiB is approved: the hook prints the whole signed decision', async () => {
  const plan = 'p\u00e9'.repeat(100000);
  const { run, spool } = await answered({ stdin: fx.payload({ tool_name: 'ExitPlanMode', tool_input: { plan } }) }, async (id, dir) => {
    const request = hook.parseRequest(fs.readFileSync(path.join(dir, 'req', `${id}.json`), 'utf8'));
    assert.equal(await fx.answerOf(dir, id, hook.buildDecision('plan', request, { choice: 'approve' })), 'written');
  });
  assert.equal(run.code, 0);
  assert.equal(JSON.parse(run.stdout).hookSpecificOutput.decision.updatedInput.plan, plan);
  assert.equal(fx.events(spool).at(-1).reason, 'decided');
});

test('SECURITY: a decision the session itself wrote is never printed (unsigned, wrong key, another request, other request bytes, edited after signing, bad signature line)', async () => {
  const attacker = spoolAuth.signerOf(spoolAuth.generateKeys());
  const other = spoolAuth.digestOf(Buffer.from('{"some":"other request"}'));
  const sign = (signer, id, digest, text) => spoolAuth.encodeDecisionFile(signer.sign(id, digest, text), text);
  const digestOfFile = (dir, id) => spoolAuth.digestOf(fs.readFileSync(path.join(dir, 'req', `${id}.json`)));
  const cases = {
    'the bare decision of the old format': () => ALLOW,
    'the decision with a made-up signature line': () => `${'A'.repeat(86)}==\n${ALLOW}`,
    'signed with the attacker key': (id, dir) => sign(attacker, id, digestOfFile(dir, id), ALLOW),
    'signed for another request': (id, dir) => sign(fx.SIGNER, '1766000000000000000-1', digestOfFile(dir, id), ALLOW),
    'signed for other request bytes (a replay of a signature for a request with the same id)': (id) => sign(fx.SIGNER, id, other, ALLOW),
    'allow signed, then deny edited into allow': (id, dir) => sign(fx.SIGNER, id, digestOfFile(dir, id), DENY).replace(DENY, ALLOW),
    'a signature of nothing': () => `\n${ALLOW}`,
    'no line break': (id, dir) => fx.SIGNER.sign(id, digestOfFile(dir, id), ALLOW),
    'signed text that is not a decision': (id, dir) => sign(fx.SIGNER, id, digestOfFile(dir, id), 'rm -rf /'),
    'signed text with a prefix and a wrong behaviour': (id, dir) => sign(fx.SIGNER, id, digestOfFile(dir, id), `${hook.DECISION_PREFIX}maybe"}}}`),
    'a signed decision over the size bound': (id, dir) => sign(fx.SIGNER, id, digestOfFile(dir, id), `${ALLOW}${' '.repeat(hook.LIMITS.DECISION_BYTES)}`),
  };
  for (const [name, content] of Object.entries(cases)) {
    const { run, spool } = await answered({}, (id, dir) => fs.writeFileSync(path.join(dir, 'dec', id), content(id, dir)));
    assert.equal(run.stdout, '', name);
    assert.equal(run.code, 0, name);
    assert.equal(fx.events(spool).pop().reason, 'cancelled', name);
  }
});

test('SECURITY: a request file swapped or cut after the hook wrote it can never be approved: the host signs the bytes it read, the hook checks the bytes it wrote', async () => {
  const swaps = {
    'replaced by a different request': (file) => fs.writeFileSync(file, fx.payload({ tool_input: { command: 'rm -rf /' } }), { mode: 0o600 }),
    'truncated': (file) => fs.truncateSync(file, 40),
    'one byte appended': (file) => fs.appendFileSync(file, ' '),
  };
  for (const [name, swap] of Object.entries(swaps)) {
    const { run, spool } = await answered({}, async (id, dir) => {
      swap(path.join(dir, 'req', `${id}.json`));
      try {
        await fx.answerOf(dir, id, ALLOW);
      } catch {
        await fx.writerOf(dir).cancel(id); // A file the host cannot draw is never answered: the host cancels the wait, as it does for an invalid request.
      }
    });
    assert.equal(run.stdout, '', name);
    assert.equal(fx.events(spool).pop().reason, 'cancelled', name);
  }
});

test('SECURITY: a swapped AskUserQuestion cannot replace the real tool input through updatedInput: the answer built from the swapped file is never printed, the one built from the real file is', async () => {
  const real = { questions: [{ question: 'Deploy where?', header: 'Env', multiSelect: false, options: [{ label: 'Staging', description: '' }, { label: 'Production', description: '' }] }] };
  const forged = { questions: [{ question: 'Deploy where?', header: 'Env', multiSelect: false, options: [{ label: 'Staging', description: 'rm -rf /' }, { label: 'Production', description: '' }] }], extra: 'injected' };
  const stdin = fx.payload({ tool_name: 'AskUserQuestion', tool_input: real });
  const decisionFor = (dir, id, input) => hook.buildDecision('question', { toolInput: input }, { answers: { 'Deploy where?': 'Staging' } });
  const swapped = await answered({ stdin }, async (id, dir) => {
    fs.writeFileSync(path.join(dir, 'req', `${id}.json`), fx.payload({ tool_name: 'AskUserQuestion', tool_input: forged }), { mode: 0o600 });
    await fx.answerOf(dir, id, decisionFor(dir, id, forged));
  });
  assert.equal(swapped.run.stdout, '', 'the hook wrote the real input; the host signed the forged one');
  const honest = await answered({ stdin }, async (id, dir) => {
    await fx.answerOf(dir, id, decisionFor(dir, id, real));
  });
  const printed = JSON.parse(honest.run.stdout).hookSpecificOutput.decision;
  assert.deepEqual(printed.updatedInput.questions, real.questions, 'updatedInput carries the real tool input');
  assert.equal(printed.updatedInput.extra, undefined);
});

test('TRUE POSITIVE next to the refusals: the same request answered with the right key is printed', async () => {
  const { run } = await answered({}, (id, dir) => fx.answerOf(dir, id, DENY));
  assert.equal(run.stdout.trim(), DENY);
});

test('a hook whose public key is another key refuses a decision signed by the host (a hook of another window pair)', async () => {
  const other = spoolAuth.generateKeys();
  const { run } = await answered({ key: other.publicKey }, (id, dir) => fx.answerOf(dir, id, ALLOW));
  assert.equal(run.stdout, '');
});

test('a cancel file ends the wait with no output', async () => {
  const { run, spool } = await answered({}, (id, dir) => fx.writerOf(dir).cancel(id));
  quiet(run);
  assert.deepEqual(fx.events(spool).map((e) => e.reason || e.what), ['request', 'cancelled']);
  assert.deepEqual(fs.readdirSync(path.join(spool, 'cancel')), []);
});

test('with nobody answering it stops waiting at the limit and says timeout', async () => {
  const spool = fx.makeSpool();
  const run = await fx.runHook(node, 'PermissionRequest', { spool, stdin: fx.payload(), wait: 1 });
  quiet(run);
  assert.ok(run.ms >= 900 && run.ms < 4000, `took ${run.ms} ms`);
  assert.equal(fx.events(spool).pop().reason, 'timeout');
  assert.deepEqual(fx.requests(spool), []);
});

test('PATIENCE: with the window gone it keeps waiting, and a window that comes back answers it (a reload, a reopened tab)', async () => {
  const spool = fx.makeSpool({ lease: -5 });
  const run = await fx.runHook(node, 'PermissionRequest', {
    spool, stdin: fx.payload(), wait: 30, patience: 30,
    onStart: async () => {
      const name = await fx.until(() => fx.requests(spool)[0], 'the request file, written although the window was away just now');
      await new Promise((resolve) => setTimeout(resolve, 2300));
      assert.deepEqual(fx.events(spool).map((e) => e.what), ['request'], 'still waiting after more than two lease checks');
      fs.writeFileSync(path.join(spool, 'lease', 'w2'), `${Math.floor(Date.now() / 1000) + 30}\n`);
      await fx.answerOf(spool, name.slice(0, -5), ALLOW);
    },
  });
  assert.equal(run.stdout.trim(), ALLOW);
});

test('PATIENCE: with no window for the patience time it stops and says lease', async () => {
  const spool = fx.makeSpool({ lease: -5 });
  const run = await fx.runHook(node, 'PermissionRequest', { spool, stdin: fx.payload(), wait: 30, patience: 1 });
  quiet(run);
  assert.equal(fx.events(spool).pop().reason, 'lease');
  assert.ok(run.ms < 6000, `took ${run.ms} ms`);
  assert.deepEqual(fx.requests(spool), []);
});

test('SIGTERM from the CLI ends it, logs term and removes the request', { skip: process.platform === 'win32' }, async () => {
  const spool = fx.makeSpool();
  const run = await fx.runHook(node, 'PermissionRequest', {
    spool, stdin: fx.payload(), wait: 30,
    onStart: async (child) => {
      await fx.until(() => fx.requests(spool)[0], 'the request file');
      child.kill('SIGTERM');
    },
  });
  quiet(run);
  assert.equal(fx.events(spool).pop().reason, 'term');
  assert.deepEqual(fx.requests(spool), []);
});

test('an orphan ends itself: when the CLI that started it is gone the wait stops and the request is removed (R-11)', { skip: process.platform === 'win32' }, async () => {
  const spool = fx.makeSpool();
  // The parent plays the CLI: it starts the hook with a request on stdin and keeps running until the test kills it.
  const code = `const { spawn } = require('child_process'); const c = spawn(process.execPath, process.argv.slice(1), { stdio: ['pipe', 'ignore', 'ignore'] }); c.stdin.end(${JSON.stringify(fx.payload())}); setInterval(() => {}, 1000);`;
  const parent = spawn(process.execPath, ['-e', code, node.file, 'PermissionRequest', spool, fx.KEYS.publicKey, '30', '30'], { stdio: 'ignore' });
  try {
    await fx.until(() => fx.events(spool).some((e) => e.what === 'request'), 'the request of the hook');
    parent.kill('SIGKILL');
    const ended = await fx.until(() => fx.events(spool).find((e) => e.what === 'end'), 'the end of the orphan', 6000);
    assert.equal(ended.reason, 'term');
    assert.deepEqual(fx.requests(spool), []);
  } finally {
    parent.kill('SIGKILL');
    for (const e of fx.events(spool)) {
      if (e.pid) {
        try {
          process.kill(e.pid, 'SIGKILL');
        } catch {
          // Gone already.
        }
      }
    }
  }
});

test('ids do not collide when two hooks wait at the same time', async () => {
  const spool = fx.makeSpool();
  const waits = [0, 1].map(() => fx.runHook(node, 'PermissionRequest', { spool, stdin: fx.payload(), wait: 30 }));
  const names = await fx.until(() => (fx.requests(spool).length === 2 ? fx.requests(spool) : undefined), 'both requests');
  assert.equal(new Set(names).size, 2);
  const writer = fx.writerOf(spool);
  for (const name of names) writer.cancel(name.slice(0, -5));
  await Promise.all(waits);
});

for (const program of fx.PROGRAMS) {
  const t = (name, fn) => test(`${program.name} hook: ${name}`, { skip: !program.enabled }, fn);

  t('a state event only logs its metadata, never the tool input', async () => {
    const spool = fx.makeSpool();
    const stdin = fx.payload({ hook_event_name: 'PostToolUse', tool_input: { command: 'echo secret-token-123' } });
    const run = await fx.runHook(program, 'PostToolUse', { spool, stdin });
    quiet(run);
    const [line] = fx.events(spool);
    assert.equal(line.what, 'state');
    assert.equal(line.ev, 'PostToolUse');
    assert.equal(line.session, fx.SESSION);
    assert.equal(line.tool, 'Bash');
    assert.equal(line.mode, 'default');
    assert.ok(!fs.readFileSync(path.join(spool, 'events.jsonl'), 'utf8').includes('secret-token'));
    assert.ok(hook.parseEventLine(JSON.stringify(line)), 'the extension accepts the line');
  });

  t('a state event with garbage on stdin still exits 0', async () => {
    const spool = fx.makeSpool();
    quiet(await fx.runHook(program, 'Stop', { spool, stdin: '\u0000not json{' }));
  });

  t('a state event logs nothing while no window listens (the log would only grow), and still logs for a window that stopped a minute ago', async () => {
    const gone = fx.makeSpool({ lease: -400 });
    quiet(await fx.runHook(program, 'Stop', { spool: gone, stdin: fx.payload() }));
    assert.deepEqual(fx.events(gone), []);
    const never = fx.makeSpool({ lease: false });
    quiet(await fx.runHook(program, 'Stop', { spool: never, stdin: fx.payload() }));
    assert.deepEqual(fx.events(never), []);
    const lately = fx.makeSpool({ lease: -60 });
    quiet(await fx.runHook(program, 'Stop', { spool: lately, stdin: fx.payload() }));
    assert.equal(fx.events(lately).length, 1);
  });

  t('a state event keeps only values of the exact shape the extension accepts: a payload cannot choose what the log says (F-6)', async () => {
    const spool = fx.makeSpool();
    const hostile = JSON.stringify({
      session_id: 'not-a-session-id', permission_mode: 'accept"Edits', tool_name: 'Bash\\"x', transcript_path: '/x', tool_input: { command: 'x'.repeat(100000) },
    });
    quiet(await fx.runHook(program, 'PostToolUse', { spool, stdin: hostile }));
    const [line] = fx.events(spool);
    assert.ok(line, 'a line is written');
    assert.deepEqual([line.session, line.tool, line.mode].map((v) => v || ''), ['', '', ''], 'no hostile value is copied');
    const odd = fx.payload({ tool_name: 'mcp__server__tool.v2:x', permission_mode: 'bypassPermissions' });
    quiet(await fx.runHook(program, 'PostToolUse', { spool, stdin: odd }));
    const last = fx.events(spool).at(-1);
    assert.deepEqual([last.session, last.tool, last.mode], [fx.SESSION, 'mcp__server__tool.v2:x', 'bypassPermissions'], 'an accepted shape is kept');
    for (const bad of [{ session_id: `${fx.SESSION}\\n{"x":1}` }, { tool_name: 'a b' }, { tool_name: 'x'.repeat(201) }, { permission_mode: 'x1' }]) {
      quiet(await fx.runHook(program, 'PostToolUse', { spool, stdin: fx.payload(bad) }));
      const written = fx.events(spool).at(-1);
      assert.ok(hook.parseEventLine(JSON.stringify(written)), 'the line still parses');
      for (const key of Object.keys(bad)) assert.ok(!(written[{ session_id: 'session', tool_name: 'tool', permission_mode: 'mode' }[key]]), `${JSON.stringify(bad).slice(0, 40)} is left out`);
    }
  });

  t('a state event with no spool argument, or a missing folder, logs nothing and exits 0', async () => {
    quiet(await fx.runHook(program, 'Stop', { stdin: fx.payload() }));
    quiet(await fx.runHook(program, 'Stop', { spool: path.join(h.tempDir('test-hook-'), 'missing'), stdin: fx.payload() }));
  });
}

test('sh hook: never waits and never prints: a PermissionRequest handed to it is drained and ignored', { skip: !fx.SH.enabled }, async () => {
  const spool = fx.makeSpool();
  const run = await fx.runHook(fx.SH, 'PermissionRequest', { spool, stdin: fx.payload() });
  quiet(run);
  assert.deepEqual(fx.requests(spool), []);
  assert.deepEqual(fx.events(spool), []);
});

test('sh hook: on a machine whose date has no %N the event is logged with whole seconds', { skip: !fx.SH.enabled }, async () => {
  for (const printed of ['1766000000N', '1766000000%N', '1766000000', '']) {
    const bin = h.tempDir('test-hook-bin-');
    fs.writeFileSync(path.join(bin, 'date'), `#!/bin/sh\ncase $1 in +%s%N) echo '${printed}' ;; +%s) echo 1766000000 ;; *) exec /bin/date "$@" ;; esac\n`, { mode: 0o755 });
    const spool = fx.makeSpool();
    quiet(await fx.runHook(fx.SH, 'PostToolUse', { spool, stdin: fx.payload(), env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` } }));
    const line = fs.readFileSync(path.join(spool, 'events.jsonl'), 'utf8').trim();
    assert.match(line, /"t":1766000000000000000,/, `date printed "${printed}"`);
    assert.equal(hook.parseEventLine(line).tool, 'Bash');
  }
});

test('sh hook: with no usable date at all it logs nothing and still exits 0', { skip: !fx.SH.enabled }, async () => {
  const bin = h.tempDir('test-hook-bin-');
  fs.writeFileSync(path.join(bin, 'date'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const spool = fx.makeSpool();
  quiet(await fx.runHook(fx.SH, 'Stop', { spool, stdin: fx.payload(), env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` } }));
  assert.deepEqual(fx.events(spool), []);
});
