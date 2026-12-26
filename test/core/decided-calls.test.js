'use strict';
// Which records of the CLI say that a request was decided elsewhere (src/core/decided-calls.js), and which do not: a request that still asks must
// never be taken away. The record shapes and their timing are those of docs/chat-panel/spikes/decided-elsewhere.md (CLI 2.1.357).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const { HookAsked, TWIN_MS } = require('../../src/core/hook-asked');
const { DecidedCalls, psWait, shellText, ageMs, childrenOf } = require('../../src/core/decided-calls');
const { EARLY_MS } = require('../../src/core/call-owner');

test.after(h.cleanup);

const SID = '11111111-1111-4111-8111-111111111111';
const T0 = 1798245331689;
const CLI_PID = 4242;
let serial = 0;
const idAt = (ms) => `${ms}000000-${(serial += 1)}`;
const stamp = (ms) => new Date(ms).toISOString();

const use = (id, input, { at = T0 - 100, name = 'Bash', side = false } = {}) => ({ type: 'assistant', timestamp: stamp(at), isSidechain: side, message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const result = (id, { at, side = false }) => ({ type: 'user', timestamp: stamp(at), isSidechain: side, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
const started = (id, input, { at, name = 'Bash' }) => ({ type: 'call-started', sessionId: SID, timestamp: stamp(at), toolUseId: id, name, input });
const decision = (id, { at, behavior = 'allow', event = 'PermissionRequest' }) => ({ type: 'attachment', timestamp: stamp(at), attachment: { type: 'hook_permission_decision', decision: behavior, toolUseID: id, hookEvent: event } });

function setup({ ps = '', pids = [CLI_PID], now = T0 + 5000, transcript = true } = {}) {
  const dir = h.tempDir('test-decided-');
  const main = path.join(dir, `${SID}.jsonl`);
  if (transcript) h.writeJsonl(main, []);
  const clock = { now };
  const asked = new HookAsked({ now: () => clock.now });
  const calls = { ps: 0 };
  const files = { filesOf: async () => pids.map((pid) => ({ pid })) };
  const run = async () => { calls.ps += 1; return typeof ps === 'function' ? ps() : ps; };
  const decided = new DecidedCalls({ configDir: dir, asked, locate: async () => (transcript ? main : undefined), files, run, now: () => clock.now });
  return {
    asked, decided, calls, clock,
    append: (...records) => fs.appendFileSync(main, records.map((r) => `${JSON.stringify(r)}\n`).join('')),
    agent: (agentId, ...records) => h.writeJsonl(path.join(dir, SID, 'subagents', `agent-${agentId}.jsonl`), records),
    ask(command, { at = T0, agentId, toolName = 'Bash', toolInput = { command }, toolUseId } = {}) {
      const request = { sessionId: SID, toolName, toolInput, agentId, toolUseId };
      const id = idAt(at);
      asked.asked(id, request);
      return { id, look: () => decided.look(id, request) };
    },
  };
}

test('a call that began to run after the request is decided; the record of a deciding hook names the hook', async () => {
  const s = setup();
  const asks = s.ask('npm test');
  s.append(use('a', { command: 'npm test' }));
  assert.deepEqual(await asks.look(), {}, 'an open dialog leaves only the call itself');
  s.append(started('a', { command: 'npm test' }, { at: T0 + 4 }));
  assert.deepEqual(await asks.look(), { by: 'person', callId: 'a' });
  s.append(decision('a', { at: T0 + 4 }));
  assert.deepEqual(await asks.look(), { by: 'hook', callId: 'a' });
});

test('call-started names the call by itself: in a parallel batch the tool_use record comes much later', async () => {
  const s = setup();
  const asks = s.ask('touch a');
  s.append(started('a', { command: 'touch a' }, { at: T0 + 1 }));
  assert.equal((await asks.look()).by, 'person');
});

test('a refusal by another hook and an answer to a question count too', async () => {
  const s = setup();
  const refused = s.ask('rm x');
  s.append(use('a', { command: 'rm x' }), decision('a', { at: T0 + 5, behavior: 'deny' }));
  assert.equal((await refused.look()).by, 'hook');
  const question = s.ask('', { toolName: 'AskUserQuestion', toolInput: { questions: [{ question: 'Which?' }] } });
  s.append(use('q', { questions: [{ question: 'Which?' }] }, { name: 'AskUserQuestion' }));
  assert.deepEqual(await question.look(), {}, 'the question is open');
  s.append(result('q', { at: T0 + 9000 }));
  assert.equal((await question.look()).by, 'person');
});

test('what is not about this call settles nothing', async () => {
  const s = setup();
  const asks = s.ask('npm test');
  s.append(
    use('a', { command: 'npm test' }),
    use('b', { command: 'npm test -- --watch' }), started('b', { command: 'npm test -- --watch' }, { at: T0 + 5 }), result('b', { at: T0 + 9 }),
    started('c', { command: 'npm test' }, { at: T0 + 5, name: 'PowerShell' }),
    decision('a', { at: T0 + 5, event: 'PreToolUse' }),
    { type: 'api-request-blob', timestamp: stamp(T0 + 5), message: { content: [{ type: 'tool_result', tool_use_id: 'a' }] } },
    { type: 'call-started' }, 'not json',
  );
  assert.deepEqual(await asks.look(), {});
});

test('an identical earlier call never settles a request that still asks', async () => {
  const s = setup();
  const first = s.ask('npm test', { at: T0 - 400 });
  s.append(use('a', { command: 'npm test' }, { at: T0 - 500 }), started('a', { command: 'npm test' }, { at: T0 - 300 }), result('a', { at: T0 - 100 }));
  const second = s.ask('npm test');
  // The second call is not in the file yet: the records lag by up to 0.6 s.
  assert.deepEqual(await second.look(), {}, 'the first request is not settled yet, so the start could be either\'s: show');
  const seen = await first.look();
  assert.equal(seen.callId, 'a');
  s.asked.settle(first.id, seen.callId);
  assert.deepEqual(await second.look(), {}, 'the start belongs to the first request');
  s.append(started('b', { command: 'npm test' }, { at: T0 - 10 }));
  assert.deepEqual(await second.look(), { by: 'person', callId: 'b' }, 'another hook was a moment faster than ours started');
});

test('evidence from before the request counts for a first request, up to EARLY_MS, and for the second hook of one prompt', async () => {
  for (const [early, expected] of [[EARLY_MS, 'person'], [EARLY_MS + 1, undefined]]) {
    const s = setup();
    const asks = s.ask('ls');
    s.append(started('a', { command: 'ls' }, { at: T0 - early }));
    assert.equal((await asks.look()).by, expected, `${early} ms early`);
  }
  const s = setup();
  const one = s.ask('ls', { at: T0 - 30 });
  const twin = s.ask('ls');
  s.append(started('a', { command: 'ls' }, { at: T0 - 10 }));
  assert.equal((await one.look()).by, 'person');
  s.asked.settle(one.id, 'a');
  assert.equal((await twin.look()).by, 'person');
});

test('a result from before the request is no evidence, and nothing to read is said so', async () => {
  const s = setup();
  const asks = s.ask('ls');
  s.append(use('a', { command: 'ls' }), result('a', { at: T0 - 1 }));
  assert.deepEqual(await asks.look(), {});
  assert.deepEqual(await setup({ transcript: false }).ask('ls').look(), { blind: true });
  assert.deepEqual(await setup().ask('ls', { agentId: 'none' }).look(), { blind: true }, 'an agent with no file');
});

test('a read that fails rejects, so the caller shows the card', async () => {
  const s = setup();
  s.decided.locate = async () => path.join(h.tempDir('test-decided-'), 'gone.jsonl');
  await assert.rejects(s.ask('ls').look());
});

const row = (command, { ppid = CLI_PID, age = '00:03' } = {}) => ` ${ppid} ${age} /usr/bin/zsh -c source /x/snapshot.sh && ${shellText(command)}< /dev/null && pwd -P >| /tmp/x-cwd\n`;

test('a sub-agent: its own file, and the shell that runs its command', async () => {
  const open = setup({ ps: row('sleep 40') });
  open.agent('ag1', use('a', { command: 'sleep 1' }, { side: true }));
  open.append(started('m', { command: 'sleep 1' }, { at: T0 + 5 }));
  assert.deepEqual(await open.ask('sleep 1', { agentId: 'ag1' }).look(), {}, 'the main thread and another command say nothing about it');

  const runs = setup({ ps: row('sleep 40') });
  runs.agent('ag1', use('a', { command: 'sleep 40' }, { side: true }));
  assert.equal((await runs.ask('sleep 40', { agentId: 'ag1' }).look()).by, 'person');

  const over = setup();
  over.agent('ag1', use('a', { file_path: '/x' }, { side: true, name: 'Write' }), decision('a', { at: T0 + 2 }), result('a', { at: T0 + 9, side: true }));
  assert.equal((await over.ask('', { agentId: 'ag1', toolName: 'Write', toolInput: { file_path: '/x' } }).look()).by, 'hook');
  assert.equal(over.calls.ps, 0, 'no process list for a call that is over');
});

test('a shell is no evidence when it is another session\'s, older than the request, a longer command, or an identical request of another thread', async () => {
  const cases = {
    'another process': { ps: row('make', { ppid: 77 }) },
    'started before the request': { ps: row('make', { age: '01:00' }) },
    'a longer command': { ps: row('make all') },
    'a command that quotes it': { ps: row("make' x") },
    'no process of the session': { ps: row('make'), pids: [] },
  };
  for (const [name, options] of Object.entries(cases)) {
    const s = setup(options);
    s.agent('ag1', use('a', { command: 'make' }, { side: true }));
    assert.deepEqual(await s.ask('make', { agentId: 'ag1' }).look(), {}, name);
  }
  const s = setup({ ps: row('make') });
  s.agent('ag1', use('a', { command: 'make' }, { side: true }));
  s.agent('ag2', use('b', { command: 'make' }, { side: true }));
  const rival = s.ask('make', { agentId: 'ag2', at: T0 - 5000 });
  const asks = s.ask('make', { agentId: 'ag1' });
  assert.deepEqual(await asks.look(), {}, 'the shell may be the other agent\'s');
  s.asked.settle(rival.id, 'b');
  assert.deepEqual(await asks.look(), {}, 'and still, when that one was decided after this request');
});

test('a failing ps rejects; requests that look at once share one', async () => {
  const s = setup({ ps: () => { throw new Error('no ps'); } });
  s.agent('ag1', use('a', { command: 'make' }, { side: true }));
  await assert.rejects(s.ask('make', { agentId: 'ag1' }).look());
  const shared = setup();
  shared.agent('ag1', use('a', { command: 'make' }, { side: true }), use('b', { command: 'lint' }, { side: true }));
  await Promise.all([shared.ask('make', { agentId: 'ag1' }).look(), shared.ask('lint', { agentId: 'ag1' }).look()]);
  assert.equal(shared.calls.ps, 1);
});

test('the process text: quotes, line breaks and ages', () => {
  assert.equal(shellText('echo "AUTO it\'s" | cat > g.txt'), 'eval \'echo "AUTO it\'"\'"\'s" | cat > g.txt\' ', 'as the CLI wrote it');
  assert.equal(shellText('sleep 2\necho x'), "eval 'sleep 2 echo x' ");
  assert.deepEqual(['00:03', '01:02:03', '2-00:00:01', 'x'].map(ageMs), [3000, 3723000, 172801000, NaN]);
  assert.deepEqual(childrenOf('PPID ELAPSED\n\n 12 00:01 a b\n 13 00:01 c\n', new Set([12])), [{ age: 1000, args: 'a b' }]);
});

test('forget frees the window of a request; knows tells whether its call was seen', async () => {
  const s = setup();
  const asks = s.ask('ls');
  await asks.look();
  assert.equal(s.decided.knows(asks.id), false);
  s.append(use('a', { command: 'ls' }));
  await asks.look();
  assert.equal(s.decided.knows(asks.id), true);
  s.decided.forget(asks.id);
  assert.equal(s.decided.watched.size, 0);
  assert.equal(s.decided.knows(asks.id), false);
});

test('what was asked: a decision stands when the cancelled hook ends', () => {
  const asked = new HookAsked({ now: () => 7 });
  const request = { sessionId: SID, toolName: 'Bash', toolInput: { command: 'ls' } };
  const [a, b] = [idAt(T0), idAt(T0 + 1)];
  asked.asked(a, request);
  asked.asked(b, request);
  asked.settle(a, 'call');
  asked.ended(a, 'cancelled');
  assert.deepEqual([asked.get(a).outcome, asked.get(a).settledAt, asked.get(a).callId], ['decided', 7, 'call']);
  asked.ended(b, 'timeout');
  assert.equal(asked.get(b).outcome, 'undecided');
  assert.deepEqual([asked.promptsOf(a).prompts.length, asked.promptsOf(a).own.hooks, asked.promptsOf(b).own.callId], [1, 2, 'call'], 'two hooks of one prompt');
  assert.equal(asked.promptsOf('unknown'), undefined);
  assert.deepEqual(asked.sameCommand('unknown'), []);
});

test('REVIEW 1: the shell of another agent\'s call with the same command never settles a request, however its description reads', async () => {
  // X was asked and allowed `gap` ms before Y asks; X's shell runs. `ps` cuts the age off to whole seconds.
  const run = async (gap, { description = 'Run the tests', settled = true, own = false } = {}) => {
    const shells = [];
    const s = setup({ ps: () => shells.join(''), now: T0 - gap });
    s.agent('x', use('a', { command: 'npm test', description: 'Run tests' }, { side: true }));
    s.agent('y', use('b', { command: 'npm test', description }, { side: true }));
    const x = s.ask('', { agentId: 'x', at: T0 - gap, toolInput: { command: 'npm test', description: 'Run tests' } });
    if (settled) s.asked.settle(x.id);
    const y = s.ask('', { agentId: 'y', toolInput: { command: 'npm test', description } });
    s.clock.now = T0 + 200;
    const age = (ms) => `00:${String(Math.floor(ms / 1000)).padStart(2, '0')}`;
    shells.push(row('npm test', { age: age(gap + 200) }));
    if (own) shells.push(row('npm test', { age: age(0) }));
    return (await y.look()).by;
  };
  for (const gap of [0, 100, 500, 1000, 1400, 2300, 2499, 2500, 2501, 4000, 9000]) assert.equal(await run(gap), undefined, `${gap} ms, Y is open`);
  assert.equal(await run(500, { description: 'Run tests' }), undefined, 'the same description');
  assert.equal(await run(9000, { settled: false, own: true }), undefined, 'X still asks: the new shell may be either\'s');
  assert.equal(await run(2500, { own: true }), undefined, 'at the bound: in doubt it is shown');
  assert.equal(await run(2501, { own: true }), 'person', 'past the bound a new shell is Y\'s');
});

test('REVIEW 1: two open calls like it in the agent\'s file make the shell ambiguous; one that ended does not', async () => {
  for (const [ended, expected] of [[false, undefined], [true, 'person']]) {
    const s = setup({ ps: row('make') });
    s.agent('ag1', use('a', { command: 'make' }, { side: true, at: T0 - 9000 }), ...(ended ? [result('a', { at: T0 - 5000, side: true })] : []), use('b', { command: 'make' }, { side: true }));
    assert.equal((await s.ask('make', { agentId: 'ag1' }).look()).by, expected, `ended: ${ended}`);
  }
});

test('REVIEW 2: equal parallel requests: the start of one settles only its own, in whichever order they are looked at', async () => {
  for (const order of ['first', 'second']) {
    const s = setup();
    s.append(use('a', { command: 'npm test' }, { at: T0 - 90 }), use('b', { command: 'npm test' }, { at: T0 - 80 }));
    const one = s.ask('npm test');
    const two = s.ask('npm test', { at: T0 + 300 });
    s.append(started('a', { command: 'npm test' }, { at: T0 + 400 }));
    if (order === 'second') assert.deepEqual(await two.look(), {}, 'before the first claimed it');
    assert.deepEqual(await one.look(), { by: 'person', callId: 'a' });
    s.asked.settle(one.id, 'a');
    assert.deepEqual(await two.look(), {}, 'B is still open');
    s.append(started('b', { command: 'npm test' }, { at: T0 + 900 }));
    assert.deepEqual(await two.look(), { by: 'person', callId: 'b' });
  }
});

test('REVIEW 2: equal requests whose calls are not all in the file yet settle nothing', async () => {
  const s = setup();
  const one = s.ask('npm test');
  const two = s.ask('npm test', { at: T0 + 300 });
  s.append(started('b', { command: 'npm test' }, { at: T0 + 400 }));
  assert.deepEqual([await one.look(), await two.look()], [{}, {}], 'it could be either\'s');
  s.append(use('a', { command: 'npm test' }, { at: T0 - 90 }), use('b', { command: 'npm test' }, { at: T0 - 80 }));
  assert.deepEqual([await one.look(), await two.look()], [{}, { by: 'person', callId: 'b' }], 'the order of the calls tells');
});

test('REVIEW 2: hooks that start within TWIN_MS are one prompt, unless two calls are in the file', async () => {
  for (const [apart, both, expected] of [[TWIN_MS, false, 'person'], [TWIN_MS, true, undefined], [TWIN_MS + 1, false, undefined], [TWIN_MS + 1, true, undefined]]) {
    const s = setup();
    s.append(use('a', { command: 'ls' }), ...(both ? [use('b', { command: 'ls' })] : []));
    const one = s.ask('ls');
    const two = s.ask('ls', { at: T0 + apart });
    s.append(started('a', { command: 'ls' }, { at: T0 + 500 }));
    const first = await one.look();
    if (first.by) s.asked.settle(one.id, first.callId);
    assert.equal((await two.look()).by, expected, `${apart} ms apart, two calls: ${both}`);
  }
});

test('a repeated command is settled each time, also when the earlier request was answered from a card and named no call', async () => {
  const s = setup();
  for (let n = 0; n < 4; n += 1) {
    const at = T0 + n * 1500;
    const asks = s.ask('npm test', { at });
    s.append(use(`c${n}`, { command: 'npm test' }, { at: at - 100 }));
    assert.deepEqual(await asks.look(), {}, `${n} is open`);
    s.append(started(`c${n}`, { command: 'npm test' }, { at: at + 50 }), result(`c${n}`, { at: at + 200 }));
    s.clock.now = at + 100;
    if (n % 2) s.asked.ended(asks.id, 'decided');
    else {
      const seen = await asks.look();
      assert.equal(seen.callId, `c${n}`);
      s.asked.settle(asks.id, seen.callId);
    }
  }
});

test('a request that names its call is matched by it alone', async () => {
  const s = setup();
  const asks = s.ask('ls', { toolUseId: 'mine' });
  s.append(started('other', { command: 'ls' }, { at: T0 + 5 }));
  assert.deepEqual(await asks.look(), {});
  s.append(started('mine', { command: 'ls', timeout: 5 }, { at: T0 + 5 }));
  assert.deepEqual(await asks.look(), { by: 'person', callId: 'mine' });
});

test('a result line over 1 MB still ends its call', async () => {
  const s = setup();
  s.append(use('a', { command: 'cat big' }));
  const asks = s.ask('cat big');
  assert.deepEqual(await asks.look(), {});
  s.append({ type: 'user', message: { role: 'user', content: [{ tool_use_id: 'a', type: 'tool_result', content: 'z'.repeat(1100000) }] }, timestamp: stamp(T0 + 50) });
  assert.deepEqual(await asks.look(), { by: 'person', callId: 'a' });
});

test('ps is asked less often the longer a sub-agent\'s call is open', async () => {
  assert.deepEqual([0, 800, 801, 2000, 60000, 600000].map(psWait), [400, 400, 400.5, 1000, 30000, 30000]);
  const s = setup({ now: T0 });
  s.agent('ag1', use('a', { command: 'make' }, { side: true }));
  const asks = s.ask('make', { agentId: 'ag1' });
  for (s.clock.now = T0; s.clock.now <= T0 + 600000; s.clock.now += 2000) await asks.look();
  assert.ok(s.calls.ps <= 30, `${s.calls.ps} in ten minutes`);
});
