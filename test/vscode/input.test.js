'use strict';
// The input adapter on the fake editor: the hidden terminal that runs `claude attach <job id>`, the job row and the transcript tail it
// reads (found again by session id), the session's command list, and the trust and teardown rules. No real claude, no real ~/.claude.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createFake, installFake } = require('./fake-vscode');
const { waitFor } = require('./harness');
const { cleanup, tempDir, writeJsonl } = require('../core/helpers');
const model = require('../../src/core/model');

test.after(cleanup);

const SID = '00000000-0000-4000-8000-000000000001';
const JOB = 'aa000001';
const PROGRAM = process.execPath;
const DOCS = path.resolve('work-docs');
const { SCRIPT_BIN } = require('../../src/core/attach-plan');

function setup({ trusted = true, rows = [], runner, folders = [path.resolve('work-docs')], platform = 'linux', sizeOf = async () => ({ cols: 160, rows: 45 }), sizeWatchMs = 5, beforeAttach } = {}) {
  // The cases play a POSIX editor, whose attach goes through `script`: a Windows host has none, so it is said to be there.
  const realExists = fs.existsSync;
  if (process.platform === 'win32') fs.existsSync = (file) => file === SCRIPT_BIN || realExists(file);
  const fake = createFake({ trusted });
  const hook = installFake(fake);
  const created = [];
  fake.vscode.window.createTerminal = (options) => {
    const terminal = { options, sent: [], shown: 0, hidden: 0, disposed: 0, exitStatus: undefined, sendText(text, newline) { this.sent.push([text, newline]); }, show(preserve) { this.shown += 1; this.preserve = preserve; }, hide() { this.hidden += 1; }, dispose() { this.disposed += 1; } };
    created.push(terminal);
    return terminal;
  };
  const closeListeners = [];
  fake.vscode.window.onDidCloseTerminal = (fn) => { closeListeners.push(fn); return { dispose: () => closeListeners.splice(closeListeners.indexOf(fn), 1) }; };
  const { PanelInput } = require('../../src/vscode/input');
  const { Lifecycle } = require('../../src/vscode/lifecycle');
  const life = new Lifecycle();
  const configDir = tempDir('test-input-');
  const calls = { list: 0 };
  const agents = { list: async () => { calls.list += 1; return rows; } };
  const input = new PanelInput({ life, claudePath: () => PROGRAM, agents, configDir, folders: () => folders, onDelivery() {}, onStep() {}, runner, platform, sizeOf, sizeWatchMs, beforeAttach });
  return { fake, input, created, closeListeners, configDir, calls, rows, cleanup() { input.dispose(); life.dispose(); hook.uninstall(); fs.existsSync = realExists; } };
}

const row = (extra = {}) => ({ id: JOB, kind: 'background', sessionId: SID, cwd: path.resolve('work-docs'), pid: 4242, state: 'done', status: 'idle', ...extra });

test('agentRow: the live background job of the session, its folder, and a state that ignores the panel marks; none for another session or a stopped job', async () => {
  const t = setup({ rows: [row({ id: 'bb000002', sessionId: '00000000-0000-4000-8000-000000000002' }), row({ inPanel: true, state: 'working' })] });
  try {
    const found = await t.input.agentRow(SID);
    assert.deepEqual([found.jobId, found.state, found.cwd], [JOB, 'done', path.resolve('work-docs')]);
    assert.equal(await t.input.agentRow('00000000-0000-4000-8000-0000000000ff'), undefined);
  } finally {
    t.cleanup();
  }
  const stopped = setup({ rows: [row({ pid: undefined, state: 'stopped' })] });
  try {
    assert.equal(await stopped.input.agentRow(SID), undefined);
  } finally {
    stopped.cleanup();
  }
});

test('an attach, which can wake a job, is prepared before its terminal is made', async () => {
  const seen = [];
  let t;
  t = setup({ rows: [row()], beforeAttach: async (args, cwd) => { await null; seen.push([args, cwd, t.created.length]); } });
  try {
    const cwd = path.resolve('work-docs');
    await t.input.open({ jobId: JOB, cwd });
    assert.deepEqual(seen, [[['attach', JOB], cwd, 0]]);
    assert.equal(t.created.length, 1);
  } finally {
    t.cleanup();
  }
});

test('the channel reads the prompt box off the session\'s screen; without a readable screen (Windows) it is unread', async () => {
  const t = setup({ rows: [row()], platform: 'win32' });
  try {
    assert.equal(await t.input.channel.deps.readBox(SID), undefined);
    const RULE = '─'.repeat(40);
    t.input.boxScreen = async (sessionId, matchFor) => sessionId === SID && matchFor()([RULE, '❯ my draft', RULE].map((text) => ({ text })));
    assert.equal(await t.input.channel.deps.readBox(SID), 'my draft');
  } finally {
    t.cleanup();
  }
});

test('agentRow: a waiting dialog is reported through waitingFor; a bad job id is never used', async () => {
  const t = setup({ rows: [row({ status: 'waiting', waitingFor: 'dialog open' })] });
  try {
    const found = await t.input.agentRow(SID);
    assert.deepEqual([found.state, found.waitingFor], ['waiting', 'dialog open']);
  } finally {
    t.cleanup();
  }
  const bad = setup({ rows: [row({ id: '../../etc' })] });
  try {
    assert.equal(await bad.input.agentRow(SID), undefined);
  } finally {
    bad.cleanup();
  }
});

test('agentRow reads the light listing (no process snapshot) when the source has one, and falls back to the full one', async () => {
  const t = setup({ rows: [] });
  try {
    const calls = [];
    t.input.agents = { listLight: async (o) => { calls.push(['light', o.maxAgeMs]); return [row()]; }, list: async () => { throw new Error('the full listing must not be used'); } };
    const found = await t.input.agentRow(SID, { maxAgeMs: 2000 });
    assert.deepEqual([found.jobId, calls], [JOB, [['light', 2000]]]);
    t.input.agents = { list: async () => [row()] };
    assert.equal((await t.input.agentRow(SID)).jobId, JOB);
  } finally {
    t.cleanup();
  }
});

test('open: a session folder that never answers a stat is not waited for: the terminal starts in the default folder', async () => {
  const cwd = tempDir('test-input-dead-');
  const t = setup({ rows: [row({ cwd })] });
  const original = fs.promises.stat;
  fs.promises.stat = () => new Promise(() => {});
  try {
    const started = Date.now();
    await t.input.open({ jobId: JOB, cwd });
    assert.equal(t.created[0].options.cwd, undefined);
    assert.ok(Date.now() - started < 2000, 'bounded by the folder check, not by the dead path');
  } finally {
    fs.promises.stat = original;
    t.cleanup();
  }
});

test('records: the transcript tail of the session, found by session id in the folder the listing gives; unreadable is an empty list', async () => {
  const cwd = path.resolve('work-docs');
  const t = setup({ rows: [row({ cwd })] });
  try {
    const file = path.join(t.configDir, 'projects', model.encodeProjectDir(cwd), `${SID}.jsonl`);
    writeJsonl(file, [{ type: 'user', message: { content: 'hi' } }, { type: 'assistant', message: { model: 'm' } }]);
    assert.deepEqual((await t.input.records(SID)).map((r) => r.type), ['user', 'assistant']);
    t.rows[0] = row({ cwd: path.resolve('work-moved') });
    assert.equal((await t.input.records(SID)).length, 2, 'the listing names a folder that holds no transcript (the session works elsewhere): found by its id');
    const moved = path.join(t.configDir, 'projects', model.encodeProjectDir(path.resolve('work-moved')), `${SID}.jsonl`);
    writeJsonl(moved, [{ type: 'user', message: { content: 'after the move' } }]);
    assert.deepEqual((await t.input.records(SID, { cwd })).map((r) => r.message.content), ['after the move'], 'the listed folder of a live job wins over the hint');
    t.rows.length = 0;
    assert.equal((await t.input.records(SID, { cwd })).length, 2, 'a saved session is found by the folder hint');
  } finally {
    t.cleanup();
  }
});

test('delivered: after a reload the whole transcript is asked, far above the tail; each message by its own record; what is left is followed until its record comes', async () => {
  const cwd = path.resolve('work-docs');
  const t = setup({ rows: [row({ cwd })] });
  const at = (s) => new Date(Date.UTC(2026, 11, 30, 5, 0, s)).toISOString();
  const typed = (content, s) => ({ type: 'user', uuid: `u${s}`, timestamp: at(s), message: { role: 'user', content } });
  try {
    const file = path.join(t.configDir, 'projects', model.encodeProjectDir(cwd), `${SID}.jsonl`);
    const filler = Array.from({ length: 700 }, (_, i) => ({ type: 'user', uuid: `r${i}`, timestamp: at(20), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: 'x'.repeat(1000) }] } }));
    writeJsonl(file, [typed('same words', 1), typed('same words', 10), ...filler]);
    const wait = (id, s, text = 'same words') => ({ id, text, sentAt: Date.parse(at(s)) });
    assert.deepEqual([...await t.input.delivered(SID, [wait('a', 5), wait('b', 6), wait('c', 0, 'other words')])], ['a'], 'one record after the sends: one message, the oldest');
    assert.deepEqual([...await t.input.delivered(SID, [wait('b', 6)])], [], 'the record stays with the message it took');
    assert.deepEqual(t.input.drawn(SID, [{ id: 'u10', at: Date.parse(at(10)), record: typed('same words', 10) }], { fresh: true }).ids, ['a'], 'and the item that draws it names it');
    fs.appendFileSync(file, `${JSON.stringify(typed('same words', 30))}\n`);
    assert.deepEqual([...await t.input.delivered(SID, [wait('b', 6)])], ['b']);
    const offers = [];
    const offer = t.input.channel.offer.bind(t.input.channel);
    t.input.channel.offer = (id, sources) => { offers.push(sources.length); offer(id, sources); };
    t.input.unfollow('c');
    fs.appendFileSync(file, `${JSON.stringify(typed('other words', 31))}\n`);
    assert.deepEqual([...await t.input.delivered(SID, [wait('d', 25, 'other words')])], ['d'], 'one the user took out takes no record');
    assert.ok(offers.length > 0 && offers.every((count) => count <= 1), 'one line is held at a time, however large');
    const reading = t.input.delivered(SID, [wait('e', 40, 'words of e')]);
    t.input.unfollow('e');
    assert.deepEqual([...await reading], [], 'one the user changed while the file was read was not delivered');
  } finally {
    t.cleanup();
  }
});

test('commands: the list comes from the CLI run in the session folder (it feeds the slash menu); checkText refuses nothing', async () => {
  const calls = [];
  const runner = async (file, args, options) => {
    calls.push({ file, args, cwd: options.cwd, timeoutMs: options.timeoutMs });
    return JSON.stringify({ type: 'system', subtype: 'init', slash_commands: ['context', 'access-review'] });
  };
  const t = setup({ rows: [row()], runner });
  try {
    assert.ok((await t.input.commands(DOCS)).names.has('access-review'));
    assert.deepEqual(await t.input.checkText(SID, 'hello'), { ok: true });
    assert.deepEqual(await t.input.checkText(SID, '/context'), { ok: true, name: 'context', cls: 'text' });
    assert.equal((await t.input.checkText(SID, '/access')).ok, true, 'a name that is in no list is sent as typed');
    assert.equal((await t.input.checkText(SID, ' /exit')).cls, 'detach');
    assert.equal(calls.length, 1, 'one run, then the cache');
    assert.equal(calls[0].cwd, DOCS);
    assert.equal(t.calls.list, 0, 'the folder is what is asked: no job is looked up, so a new or stopped chat gets the list too');
  } finally {
    t.cleanup();
  }
  const broken = setup({ rows: [row()], runner: async () => { throw new Error('no cli'); } });
  try {
    assert.equal(await broken.input.commands(DOCS), undefined);
    assert.equal((await broken.input.checkText(SID, '/security-review')).ok, true);
  } finally {
    broken.cleanup();
  }
});

test('the command probe never runs in Restricted Mode or for a folder that is not open in the window: no spawn, the static lists stand in', async () => {
  const calls = [];
  const runner = async (file, args, options) => { calls.push(options.cwd); return JSON.stringify({ type: 'system', subtype: 'init', slash_commands: ['security-review'] }); };
  const restricted = setup({ rows: [row()], runner, trusted: false });
  try {
    assert.equal(await restricted.input.commands(DOCS), undefined);
    assert.equal((await restricted.input.checkText(SID, '/security-review')).ok, true, 'commands are still sent as typed without the list');
  } finally {
    restricted.cleanup();
  }
  const outside = setup({ runner });
  try {
    assert.equal(await outside.input.commands(path.resolve('work-other')), undefined, 'the folder is not open in this window');
    assert.equal(await outside.input.commands(undefined), undefined, 'a chat without a folder');
  } finally {
    outside.cleanup();
  }
  assert.deepEqual(calls, [], 'the runner was never called');
});

test('a refresh reads the list again when a skill was added to the config folder since, and only then', async () => {
  let runs = 0;
  const t = setup({ runner: async () => { runs += 1; return JSON.stringify({ type: 'system', subtype: 'init', slash_commands: [`run-${runs}`] }); } });
  try {
    await t.input.commands(DOCS);
    await t.input.commands(DOCS, { refresh: true });
    assert.equal(runs, 1, 'nothing changed: no run');
    const skill = path.join(t.configDir, 'skills', 'added');
    fs.mkdirSync(skill, { recursive: true });
    fs.writeFileSync(path.join(skill, 'SKILL.md'), '# added');
    assert.ok((await t.input.commands(DOCS, { refresh: true })).names.has('run-2'));
  } finally {
    t.cleanup();
  }
});

test('chats of one folder that ask at the same time share one run', async () => {
  let runs = 0;
  const t = setup({ runner: async () => { runs += 1; return JSON.stringify({ type: 'system', subtype: 'init', slash_commands: ['ccrew-cleanup'] }); } });
  try {
    const lists = await Promise.all([t.input.commands(DOCS), t.input.commands(DOCS)]);
    assert.ok(lists.every((list) => list.names.has('ccrew-cleanup')));
    assert.equal(runs, 1);
  } finally {
    t.cleanup();
  }
});

test('the command probe runs in a trusted window for an open folder, with the whole process group ended on a timeout', async () => {
  const seen = [];
  const runner = async (file, args, options) => { seen.push(options); return JSON.stringify({ type: 'system', subtype: 'init', slash_commands: ['security-review'], terminal_slash_commands: ['doctor'] }); };
  const t = setup({ rows: [row()], runner });
  try {
    assert.ok((await t.input.commands(DOCS)).names.has('security-review'));
    assert.equal(seen.length, 1);
    assert.equal(seen[0].group, true);
    assert.ok((await t.input.commands(DOCS)).terminal.has('doctor'));
  } finally {
    t.cleanup();
  }
});

test('open: a hidden transient terminal that runs claude attach <job id> in the session folder, at the size the session has', { skip: !fs.existsSync('/usr/bin/script') }, async () => {
  const cwd = tempDir('test-input-cwd-');
  const asked = [];
  const t = setup({ rows: [row({ cwd })], sizeOf: async (pid) => { asked.push(pid); return { cols: 160, rows: 45 }; } });
  try {
    const terminal = await t.input.open({ jobId: JOB, cwd });
    const { options } = t.created[0];
    assert.equal(asked[0], 4242, 'the size is read from the process of this job');
    assert.equal(options.hideFromUser, true);
    assert.equal(options.isTransient, true);
    assert.equal(options.shellPath, '/bin/sh');
    assert.match(options.env.FAMILIAR_ATTACH_INNER, /stty cols 160 rows 45 && exec /);
    assert.deepEqual([options.env.FAMILIAR_ATTACH_ARG0, options.env.FAMILIAR_ATTACH_ARG1, options.env.FAMILIAR_ATTACH_ARG2], [PROGRAM, 'attach', JOB]);
    assert.equal(options.cwd, cwd);
    terminal.write('abc');
    assert.deepEqual(t.created[0].sent, [['abc', false]], 'written as it is, with no newline added by the editor');
    terminal.show();
    assert.deepEqual([t.created[0].shown, t.created[0].preserve], [1, false]);
    terminal.hide();
    terminal.dispose();
    assert.deepEqual([t.created[0].hidden, t.created[0].disposed], [1, 1]);
  } finally {
    t.cleanup();
  }
});

test('open: no terminal at all when the size of a running session cannot be read', async () => {
  const t = setup({ rows: [row()], sizeOf: async () => undefined });
  try {
    await assert.rejects(t.input.open({ jobId: JOB, cwd: path.resolve('work-docs') }), /size/);
    assert.equal(t.created.length, 0);
  } finally {
    t.cleanup();
  }
});

test('open: a job without a process (nobody can be attached) is woken at a fixed size, and no size is read', { skip: !fs.existsSync('/usr/bin/script') }, async () => {
  const asked = [];
  const t = setup({ rows: [row({ pid: undefined })], sizeOf: async (pid) => { asked.push(pid); return undefined; } });
  try {
    const terminal = await t.input.open({ jobId: JOB, cwd: path.resolve('work-docs') });
    assert.match(t.created[0].options.env.FAMILIAR_ATTACH_INNER, /stty cols 120 rows 40 && /);
    terminal.dispose();
    assert.deepEqual(asked, []);
  } finally {
    t.cleanup();
  }
});

test('an input attach that is being written to outlives the end of another attach of the job', { skip: !fs.existsSync('/usr/bin/script') }, async () => {
  const attachGroup = require('../../src/core/attach-group');
  const t = setup({ rows: [row()] });
  try {
    const terminal = await t.input.open({ jobId: JOB, cwd: path.resolve('work-docs') });
    terminal.inUse(true);
    attachGroup.join(JOB, () => undefined)();
    assert.equal(terminal.isClosed(), false, 'in use: kept');
    terminal.inUse(false);
    attachGroup.join(JOB, () => undefined)();
    assert.equal(terminal.isClosed(), true, 'idle again: it ends with the others');
  } finally {
    t.cleanup();
  }
});

test('the input attach and another Familiar attach of the job end together', { skip: !fs.existsSync('/usr/bin/script') }, async () => {
  const attachGroup = require('../../src/core/attach-group');
  const t = setup({ rows: [row()] });
  try {
    let closed = 0;
    const open = () => t.input.open({ jobId: JOB, cwd: path.resolve('work-docs') });
    const first = await open();
    const leave = attachGroup.join(JOB, () => { closed += 1; });
    leave();
    assert.equal(first.isClosed(), true);
    const second = await open();
    attachGroup.join(JOB, () => { closed += 1; });
    second.dispose();
    assert.equal(closed, 1);
  } finally {
    t.cleanup();
  }
});

for (const [name, after] of [['another client gives the session another size', { cols: 100, rows: 30 }], ['the size cannot be read any more', undefined]]) {
  test(`an open attach is closed once ${name}`, { skip: !fs.existsSync('/usr/bin/script') }, async () => {
    let size = { cols: 160, rows: 45 };
    let reads = 0;
    const t = setup({ rows: [row()], sizeOf: async () => { reads += 1; return size; } });
    try {
      const terminal = await t.input.open({ jobId: JOB, cwd: path.resolve('work-docs') });
      await waitFor(() => reads >= 3, 'three size reads');
      assert.equal(terminal.isClosed(), false, 'the same size keeps it');
      size = after;
      await waitFor(() => terminal.isClosed(), 'the attach to close');
      assert.equal(t.created[0].disposed, 1);
      terminal.dispose();
      assert.equal(t.created[0].disposed, 1, 'closed once');
    } finally {
      t.cleanup();
    }
  });
}

test('a size that cannot be read once is not a resize: the attach stays, and one that is being written to stays until it can be read again', { skip: !fs.existsSync('/usr/bin/script') }, async () => {
  const good = { cols: 160, rows: 45 };
  const answers = [good];
  let reads = 0;
  let last = good;
  const t = setup({ rows: [row()], sizeOf: async () => { reads += 1; if (answers.length) last = answers.shift(); return last; } });
  const looks = async (n) => { const from = reads; await waitFor(() => reads >= from + n, `${n} size reads`); };
  try {
    const terminal = await t.input.open({ jobId: JOB, cwd: path.resolve('work-docs') });
    answers.push(good, undefined, good, undefined, undefined, good);
    await looks(9);
    assert.equal(terminal.isClosed(), false, 'a look that fails is made again');
    terminal.inUse(true);
    answers.push(undefined);
    await looks(6);
    assert.equal(terminal.isClosed(), false, 'never in the middle of a send');
    terminal.inUse(false);
    await waitFor(() => terminal.isClosed(), 'the attach to close when the size stays unknown');
  } finally {
    t.cleanup();
  }
});

test('an attach that is being written to is still closed at once by a real resize', { skip: !fs.existsSync('/usr/bin/script') }, async () => {
  let size = { cols: 160, rows: 45 };
  const t = setup({ rows: [row()], sizeOf: async () => size });
  try {
    const terminal = await t.input.open({ jobId: JOB, cwd: path.resolve('work-docs') });
    terminal.inUse(true);
    size = { cols: 100, rows: 30 };
    await waitFor(() => terminal.isClosed(), 'the attach to close');
  } finally {
    t.cleanup();
  }
});

test('open on Windows: the plain attach, with no sh and no stty (the pty stays at the editor default; documented limit)', async () => {
  const t = setup({ platform: 'win32' });
  try {
    await t.input.open({ jobId: JOB, cwd: path.resolve('work-docs') });
    const { options } = t.created[0];
    assert.equal(options.shellPath, PROGRAM);
    assert.deepEqual(options.shellArgs.slice(-2), ['attach', JOB]);
    assert.ok(!options.shellArgs.includes('-c') && !/stty/.test(JSON.stringify(options)));
  } finally {
    t.cleanup();
  }
});

test('open: refused in Restricted Mode and for a job id that is not a job id; a folder that is gone starts no terminal in it', async () => {
  const restricted = setup({ trusted: false });
  try {
    await assert.rejects(restricted.input.open({ jobId: JOB, cwd: path.resolve('work-docs') }));
    assert.equal(restricted.created.length, 0);
  } finally {
    restricted.cleanup();
  }
  const t = setup();
  try {
    await assert.rejects(t.input.open({ jobId: '../x', cwd: path.resolve('work-docs') }));
    await assert.rejects(t.input.open({ jobId: 'x; touch /tmp/p', cwd: path.resolve('work-docs') }));
    assert.equal(t.created.length, 0, 'a hostile id never reaches a terminal');
    await t.input.open({ jobId: JOB, cwd: path.resolve('does-not-exist') });
    assert.equal(t.created[0].options.cwd, undefined);
  } finally {
    t.cleanup();
  }
});

test('a terminal that the editor closed reads as closed, and so does one that exited', async () => {
  const t = setup();
  try {
    const terminal = await t.input.open({ jobId: JOB, cwd: tempDir('test-input-cwd-') });
    assert.equal(terminal.isClosed(), false);
    t.closeListeners.forEach((fn) => fn(t.created[0]));
    assert.equal(terminal.isClosed(), true);
    const second = await t.input.open({ jobId: JOB, cwd: tempDir('test-input-cwd-') });
    t.created[1].exitStatus = { code: 0 };
    assert.equal(second.isClosed(), true);
  } finally {
    t.cleanup();
  }
});

test('dispose: terminals are disposed and the close listener is removed; the job keeps running (nothing is stopped)', async () => {
  const t = setup({ rows: [row()] });
  const written = [];
  try {
    const opened = t.input.channel.sessions;
    assert.equal(await t.input.channel.reveal(SID), 'shown');
    assert.equal(opened.size, 1);
  } finally {
    t.input.dispose();
    assert.equal(t.created[0].disposed, 1);
    assert.equal(t.closeListeners.length, 0);
    assert.deepEqual(written, []);
    assert.ok(!t.created[0].sent.some(([bytes]) => /exit|quit/.test(bytes)));
    t.cleanup();
  }
});

test('keepWhileWorking follows the platform: on for POSIX (the attach has the size of the session), off for Windows (an 80-column attach must not outlive its send)', () => {
  const posix = setup({ platform: 'linux' });
  const win = setup({ platform: 'win32' });
  try {
    assert.equal(posix.input.channel.keepWhileWorking, true);
    assert.equal(win.input.channel.keepWhileWorking, false);
  } finally {
    posix.cleanup();
    win.cleanup();
  }
});

// R-6: a listing that began before a permission prompt opened must not be what the write relies on.
test('security: a listing in flight from before a permission prompt is not trusted by the read before the write: nothing is pasted', async () => {
  const { AgentsSource } = require('../../src/core/sources');
  const t = setup();
  try {
    const listed = [];
    const source = new AgentsSource(() => 'claude', { runner: () => new Promise((resolve) => { listed.push(resolve); if (listed.length > 2) resolve(prompted); }) });
    t.input.agents = source;
    let reads = 0;
    const agentRow = t.input.agentRow.bind(t.input);
    t.input.agentRow = (...args) => { reads += 1; return agentRow(...args); };
    const listing = (extra) => JSON.stringify([row(extra)]);
    const working = listing({ state: 'working', status: 'busy' });
    const prompted = listing({ state: 'blocked', status: 'waiting', waitingFor: 'permission prompt' });
    const sending = t.input.send(SID, 'yes do it', { clientId: 'r6' });
    await waitFor(() => listed.length === 1, 'the first read of the send');
    listed[0](working);
    await new Promise((resolve) => setImmediate(resolve));
    // A live read begins while the terminal settles; the prompt opens after it began.
    const older = source.listLight();
    await waitFor(() => reads >= 2, 'the read before the write');
    listed[1](working);
    await older;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal((await sending).status, 'refused');
    assert.deepEqual(t.created.flatMap((terminal) => terminal.sent), []);
  } finally {
    t.cleanup();
  }
});

test('a long input with emoji goes to the terminal in pieces that never split a character (VS Code 1.94 cuts at 50 units); other input stays one write', async () => {
  const t = setup({ rows: [row()] });
  try {
    const terminal = await t.input.open({ jobId: JOB, cwd: path.resolve('work-docs') });
    const sent = t.created[0].sent;
    const plain = 'a'.repeat(500);
    terminal.write(plain);
    assert.deepEqual(sent, [[plain, false]]);
    sent.length = 0;
    const text = `${'x'.repeat(49)}\u{1F600}`.repeat(10);
    terminal.write(text);
    assert.equal(sent.map(([piece]) => piece).join(''), text);
    assert.ok(sent.every(([piece, newline]) => newline === false && piece.length <= 50 && !/^[\udc00-\udfff]|[\ud800-\udbff]$/.test(piece)));
  } finally {
    t.cleanup();
  }
});

test('a plugin\'s button is pressed only while its panel says what the user saw', async () => {
  const f = require('../core/screen-fixture');
  const { readScreen } = require('../../src/core/screen-reply');
  const { readPanel } = require('../../src/core/plugin-panel');
  const hook = installFake(createFake({ trusted: true }));
  const { PanelInput } = require('../../src/vscode/input');
  const showing = async (question) => {
    const term = await f.terminal(['', `a mod${' '.repeat(52)}[-]`, question, '[ Yes ]  [ No ]', ...f.box(60)], { height: 20 });
    await new Promise((resolve) => term.write('\u001b[?1003h\u001b[?1006h', resolve));
    return term;
  };
  const seen = await showing('Deploy to staging?');
  const { sign } = readPanel(readScreen(seen).rows, seen);
  const press = (term) => PanelInput.prototype.pressPluginButton.call({
    channel: { pressPanel: (_id, look) => look() },
    boxScreen: async (_id, matchFor) => matchFor()(readScreen(term).rows, term.cols, term),
  }, 'one', { label: 'Yes', n: 0, sign });
  assert.deepEqual((await press(seen)).button, { col: 4, row: 4 });
  const other = await press(await showing('Delete the production database?'));
  assert.equal(other.button, undefined);
  assert.notEqual(other.panel.sign, sign);
  hook.uninstall();
});

test('a job folder VS Code would rewrite (${...}) is not given to the hidden attach terminal', async () => {
  const t = setup({ rows: [row()] });
  try {
    const cwd = path.join(tempDir('test-input-folder-'), '${pathSeparator}lnk');
    fs.mkdirSync(cwd, { recursive: true });
    await t.input.open({ jobId: JOB, cwd });
    assert.equal(t.created[0].options.cwd, undefined);
  } finally {
    t.cleanup();
  }
});
