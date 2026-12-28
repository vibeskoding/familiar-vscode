'use strict';
// The Rename command in every state of a session: nothing is refused, a running job is never stopped or woken, and only a rename the state allows is run
// (core/session-rename.js). The fake `claude` answers the listing; what would be typed into a job is recorded at the input channel's door.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { waitFor } = require('./harness');
const { window, job, sid, DEAD_PID } = require('./folders-fixture');

const warnings = (t) => t.messages('warning');
const errors = (t) => t.messages('error');
const resumes = (t) => t.stub.calls.filter((c) => c.includes('--resume'));
const status = (t) => t.run.fake.state.status.join('\n');

/** A window whose typed lines are recorded; a typed `/rename` shows on the job's row at once, as the CLI does. */
async function typingWindow(run) {
  const typed = [];
  const t = window();
  // Loaded only now: it needs the `vscode` module the window stands in for.
  const { PanelInput } = require('../../src/vscode/input');
  const real = PanelInput.prototype.send;
  PanelInput.prototype.send = async (sessionId, line) => {
    typed.push([sessionId, line]);
    for (const r of t.rows) if (r.sessionId === sessionId && r.kind === 'background') r.name = line.slice('/rename '.length);
    return { status: 'sent' };
  };
  try {
    await run(t, typed);
  } finally {
    PanelInput.prototype.send = real;
    t.cleanup();
  }
}

/** A running job of session 1 in folder `cwd` with a transcript. */
function runningJob(t, cwd, over = {}) {
  t.write(cwd, sid(1));
  const row = job(1, { cwd, pid: DEAD_PID, state: 'blocked', status: 'idle', ...over });
  t.rows.push(row);
  return row;
}

const rename = async (t, row, name = 'A new name') => {
  await waitFor(() => t.stub.listings() > 0, 'a listing');
  t.run.fake.state.input = name;
  await t.command('familiar.rename', { session: row });
};

const untouched = (t) => {
  assert.deepEqual(t.stub.jobCalls(), [], 'nothing stopped or removed');
  assert.deepEqual(resumes(t), [], 'nothing woken or forked');
  assert.deepEqual([warnings(t), errors(t)], [[], []], 'nothing refused');
};

for (const [name, over] of [['an idle job', {}], ['a working job', { state: 'working', status: 'busy' }]]) {
  test(`Rename of ${name} types /rename into it and stops and wakes nothing`, () => typingWindow(async (t, typed) => {
    const row = runningJob(t, t.dir('proj-a'), over);
    await rename(t, row);
    assert.deepEqual(typed, [[sid(1), '/rename A new name']]);
    assert.match(status(t), /renamed to "A new name"/);
    untouched(t);
  }));
}

test('Rename types one line only: line breaks and control characters of the name are removed', () => typingWindow(async (t, typed) => {
  const row = runningJob(t, t.dir('proj-a'));
  await rename(t, row, ' two\r\nlines\u001b here ');
  assert.deepEqual(typed, [[sid(1), '/rename two lines here']]);
}));

test('Rename of a job with a card waiting types nothing, shows the name at once and types it after the answer', () => typingWindow(async (t, typed) => {
  const row = runningJob(t, t.dir('proj-a'), { status: 'waiting', waitingFor: 'permission prompt' });
  await rename(t, row);
  assert.deepEqual(typed, []);
  untouched(t);
  const listed = async () => (await t.view('background').options.treeDataProvider.getChildren())
    .flatMap((n) => (n.children ? n.children() : [n])).map((n) => n.session && n.session.name);
  await waitFor(async () => (await listed()).includes('A new name'), 'the new name in Background');
  assert.equal(row.name, 'Chat 1', 'the CLI still has the old one');
  Object.assign(row, { status: 'idle', waitingFor: undefined, state: 'done' });
  await t.command('familiar.refresh');
  await waitFor(() => typed.length > 0, 'the deferred rename');
  assert.deepEqual(typed, [[sid(1), '/rename A new name']]);
}));

const OTHERS = [['a terminal', {}], ['a chat in another window', { inOtherWindow: true }]];

for (const [name, over] of OTHERS) {
  test(`Rename of a session open in ${name} appends the title to its transcript and runs no CLI command for it`, () => typingWindow(async (t, typed) => {
    const cwd = t.dir('proj-a');
    t.write(cwd, sid(1));
    const row = { sessionId: sid(1), cwd, name: 'Chat 1', kind: 'interactive', pid: DEAD_PID, ...over };
    t.rows.push(row);
    await rename(t, row);
    assert.match(fs.readFileSync(t.transcriptIn(cwd, sid(1)), 'utf8'), /"type":"custom-title","customTitle":"A new name"/);
    assert.deepEqual(typed, []);
    untouched(t);
  }));
}

test('Rename of a running job next to a terminal on the same session types into the job', () => typingWindow(async (t, typed) => {
  const cwd = t.dir('proj-a');
  const row = runningJob(t, cwd);
  t.rows.unshift({ sessionId: sid(1), cwd, name: 'Chat 1', kind: 'interactive', pid: DEAD_PID });
  await rename(t, row);
  assert.deepEqual(typed.map((c) => c[1]), ['/rename A new name']);
  untouched(t);
}));

test('Rename of a saved conversation appends the title and starts no background job', () => typingWindow(async (t, typed) => {
  const cwd = t.dir('proj-a');
  t.write(cwd, sid(1));
  await rename(t, { sessionId: sid(1), cwd, title: 'Old name' });
  assert.match(fs.readFileSync(t.transcriptIn(cwd, sid(1)), 'utf8'), /"type":"agent-name","agentName":"A new name"/);
  assert.match(status(t), /renamed to "A new name"/);
  assert.deepEqual(typed, []);
  untouched(t);
}));

test('Rename when the listing cannot be read appends the title and stops, wakes and types nothing', () => typingWindow(async (t, typed) => {
  // The extension's listing source holds the runner it was made with, so the failure is injected in the source itself.
  const { sources } = require('../../src/core');
  const inner = sources.AgentsSource.prototype.listNow;
  const cwd = t.dir('proj-a');
  const row = runningJob(t, cwd);
  await waitFor(() => t.stub.listings() > 0, 'a listing');
  sources.AgentsSource.prototype.listNow = () => Promise.reject(Object.assign(new Error('claude agents timed out'), { code: 'ETIMEDOUT' }));
  try {
    t.run.fake.state.input = 'A new name';
    await t.command('familiar.rename', { session: row });
    assert.match(fs.readFileSync(t.transcriptIn(cwd, sid(1)), 'utf8'), /"customTitle":"A new name"/);
    assert.deepEqual(typed, []);
    untouched(t);
  } finally {
    sources.AgentsSource.prototype.listNow = inner;
  }
}));
