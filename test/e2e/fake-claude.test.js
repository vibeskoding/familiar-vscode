'use strict';
// The fake `claude attach <id>` of the end-to-end harness (fixtures/fake-attach.js), without VS Code and without a pty: it must record
// the bytes written to it and write the transcript records the real CLI would, or the chat panel tests prove nothing. Run by `npm test`.
const { describe, it, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { buildFixture } = require('./fixtures/build');
const { FAKE_CLAUDE } = require('./fixtures/build');
const { ESC, CR, PASTE_START, PASTE_END, CYCLE_MODE, CLEAR_LINE, INTERRUPT, encode } = require('./fixtures/fake-attach');
const { waitFor } = require('./lib/wait');
const { removeTree } = require('../support/remove-tree');
const { BACKGROUND } = require('./fixtures/data');
const { replaceFile, TRIES } = require('./fixtures/replace-file');

const REPO = path.resolve(__dirname, '..', '..');
const SCRATCH = fs.mkdtempSync(path.join(REPO, '.cache', 'test-e2e-fake-'));
const [LOGIN] = BACKGROUND;
const WAIT_MS = 5000;

let fixture;
const children = new Set();

after(() => {
  for (const child of children) child.kill();
  removeTree(SCRATCH);
});

const env = () => ({ ...process.env, FAKE_CLAUDE_STATE: fixture.stateFile, FAKE_CLAUDE_LOG: fixture.logFile, CLAUDE_CONFIG_DIR: fixture.configDir });
const readState = () => JSON.parse(fs.readFileSync(fixture.stateFile, 'utf8'));
const patchRow = (change) => {
  const state = readState();
  change(state.sessions.find((s) => s.id === LOGIN.id));
  fs.writeFileSync(fixture.stateFile, JSON.stringify(state));
};
const transcript = () => fs.readFileSync(path.join(fixture.configDir, 'projects', encode(path.join(fixture.work, LOGIN.folder)), `${LOGIN.sessionId}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const attachLog = () => {
  try {
    return fs.readFileSync(`${fixture.stateFile}.attach.jsonl`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};
const frames = () => attachLog().filter((e) => e.kind === 'frame');

/** Starts `claude attach` for the fixture job on a pipe and resolves the child once it has logged that it attached. */
async function attach(id = LOGIN.id) {
  const child = spawn(process.execPath, [FAKE_CLAUDE, 'attach', id], { env: env(), stdio: ['pipe', 'pipe', 'pipe'] });
  children.add(child);
  child.on('exit', () => children.delete(child));
  await waitFor('the attach to log', () => attachLog().some((e) => e.kind === 'attach'), { timeoutMs: WAIT_MS });
  return child;
}

// A fresh fake machine for every test, so the records of one never count in the next.
beforeEach(() => {
  for (const child of children) child.kill();
  fixture = buildFixture(fs.mkdtempSync(path.join(SCRATCH, 'm-')));
});

/** The records written after the fixture's own two. */
const added = () => transcript().slice(2);
const paste = (text) => `${PASTE_START}${text}${PASTE_END}${CR}`;

describe('fake claude attach', () => {
  it('refuses an unknown job and runs only with a state file', () => {
    const unknown = spawnSync(process.execPath, [FAKE_CLAUDE, 'attach', 'deadbeef'], { env: env() });
    assert.equal(unknown.status, 2);
    const noState = spawnSync(process.execPath, [FAKE_CLAUDE, 'attach', LOGIN.id], { env: { ...process.env, FAKE_CLAUDE_STATE: '' } });
    assert.equal(noState.status, 2);
  });

  it('records the raw bytes and one paste frame with its text, and ends when its input ends', async () => {
    patchRow((r) => { r.state = 'done'; });
    const child = await attach();
    const bytes = paste('hello there');
    child.stdin.write(bytes);
    await waitFor('the frame', () => frames().some((f) => f.frame === 'paste'), { timeoutMs: WAIT_MS });
    assert.equal(attachLog().filter((e) => e.kind === 'bytes').map((e) => e.text).join(''), bytes, 'exactly the bytes written');
    assert.deepEqual(frames().map((f) => [f.frame, f.text, f.submitted]), [['paste', 'hello there', true]]);
    const exited = new Promise((resolve) => child.on('exit', resolve));
    child.stdin.end();
    assert.equal(await exited, 0);
    assert.equal(attachLog().at(-1).kind, 'detach');
  });

  it('writes a user record with uuid, parent and timestamp for a prompt typed while idle', async () => {
    patchRow((r) => { r.state = 'done'; });
    const child = await attach();
    child.stdin.write(paste('add a test'));
    await waitFor('the record', () => added().length === 1, { timeoutMs: WAIT_MS });
    const [rec] = added();
    const before = transcript()[1];
    assert.equal(rec.type, 'user');
    assert.equal(rec.message.content, 'add a test');
    assert.equal(rec.parentUuid, before.uuid || null, 'chained to the record before it');
    assert.match(rec.uuid, /^[0-9a-f-]{36}$/);
    assert.ok(Date.parse(rec.timestamp) > Date.now() - 60000);
  });

  it('writes a queue record, not a user record, while the session works', async () => {
    const child = await attach();
    child.stdin.write(paste('and also this'));
    await waitFor('the record', () => added().length === 1, { timeoutMs: WAIT_MS });
    assert.deepEqual([added()[0].type, added()[0].operation, added()[0].content], ['queue-operation', 'enqueue', 'and also this']);
  });

  it('answers with the row\'s reply after its delay', async () => {
    patchRow((r) => { Object.assign(r, { state: 'done', reply: 'On it.', replyMs: 50 }); });
    const child = await attach();
    child.stdin.write(paste('go'));
    await waitFor('the reply', () => added().length === 2, { timeoutMs: WAIT_MS });
    assert.deepEqual(added().map((r) => r.type), ['user', 'assistant']);
    assert.equal(added()[1].message.content[0].text, 'On it.');
  });

  it('records a slash command as the CLI does', async () => {
    patchRow((r) => { r.state = 'done'; });
    const child = await attach();
    child.stdin.write(paste('/compact now'));
    await waitFor('the record', () => added().length === 1, { timeoutMs: WAIT_MS });
    assert.equal(added()[0].message.content, '<command-name>/compact</command-name><command-args>now</command-args>');
  });

  it('writes the shell records for a ! command: input first, then stdout and stderr', async () => {
    patchRow((r) => { Object.assign(r, { state: 'done', shell: { stdout: 'a b', stderr: 'oops' } }); });
    const child = await attach();
    child.stdin.write(paste('!ls -la'));
    await waitFor('both records', () => added().length === 2, { timeoutMs: WAIT_MS });
    assert.deepEqual(added().map((r) => r.message.content), ['<bash-input> ls -la</bash-input>', '<bash-stdout>a b</bash-stdout><bash-stderr>oops</bash-stderr>']);
  });

  it('Esc writes the interrupt record and ends the turn; Ctrl+U, Shift+Tab and Enter are only recorded', async () => {
    const child = await attach();
    child.stdin.write(ESC);
    await waitFor('the interrupt', () => added().length === 1, { timeoutMs: WAIT_MS });
    assert.equal(added()[0].message.content, INTERRUPT);
    assert.equal(readState().sessions.find((s) => s.id === LOGIN.id).state, 'done');
    child.stdin.write(CLEAR_LINE);
    child.stdin.write(CYCLE_MODE);
    child.stdin.write(CR);
    await waitFor('the frames', () => frames().length === 4, { timeoutMs: WAIT_MS });
    assert.deepEqual(frames().map((f) => f.frame), ['escape', 'clearLine', 'cycleMode', 'enter']);
    assert.equal(added().length, 1, 'no other record');
  });

  it('Enter answers an open dialog once: the row works again and the dialog is gone', async () => {
    patchRow((r) => { Object.assign(r, { state: 'waiting', waitingFor: 'dialog open' }); });
    const child = await attach();
    child.stdin.write(CR);
    await waitFor('the answer', () => !readState().sessions.find((s) => s.id === LOGIN.id).waitingFor, { timeoutMs: WAIT_MS });
    const row = readState().sessions.find((s) => s.id === LOGIN.id);
    assert.deepEqual([row.state, row.answered, row.waitingFor], ['working', 1, undefined]);
  });

  it('a permission wait is not a dialog: Enter leaves it alone', async () => {
    patchRow((r) => { Object.assign(r, { state: 'waiting', waitingFor: 'permission prompt' }); });
    const child = await attach();
    child.stdin.write(CR);
    await waitFor('the frame', () => frames().length === 1, { timeoutMs: WAIT_MS });
    assert.equal(readState().sessions.find((s) => s.id === LOGIN.id).waitingFor, 'permission prompt');
  });

  it('a frame cut across two chunks is one frame, and a paste without its CR waits for it', async () => {
    patchRow((r) => { r.state = 'done'; });
    const child = await attach();
    const whole = paste('split text');
    child.stdin.write(whole.slice(0, 9));
    await waitFor('the first chunk', () => attachLog().filter((e) => e.kind === 'bytes').length === 1, { timeoutMs: WAIT_MS });
    assert.equal(frames().length, 0, 'nothing handled yet');
    child.stdin.write(whole.slice(9, whole.length - 1));
    await waitFor('the second chunk', () => attachLog().filter((e) => e.kind === 'bytes').length === 2, { timeoutMs: WAIT_MS });
    assert.equal(frames().length, 0, 'still waiting for the CR');
    child.stdin.write(whole.slice(-1));
    await waitFor('the frame', () => frames().length === 1, { timeoutMs: WAIT_MS });
    assert.equal(frames()[0].text, 'split text');
    // The frame is logged before its record is appended, in another process.
    await waitFor('the record', () => added().length === 1, { timeoutMs: WAIT_MS });
  });

  it('Unicode and a multi-line paste arrive whole', async () => {
    patchRow((r) => { r.state = 'done'; });
    const child = await attach();
    const text = 'line one\nline two \u20ac \u{1F600}';
    child.stdin.write(paste(text));
    await waitFor('the record', () => added().length === 1, { timeoutMs: WAIT_MS });
    assert.equal(added()[0].message.content, text);
  });
});

// Windows refused the state file's rename while a listing held it open (CI run 51398317390, `New Session opens a Familiar panel tab`).
describe('replaceFile', () => {
  const held = (times, code = 'EPERM') => {
    const calls = [];
    return { calls, rename: () => { calls.push(1); if (calls.length <= times) throw Object.assign(new Error(code), { code }); } };
  };

  it('tries again while the target is held', () => {
    for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
      const fake = held(2, code);
      replaceFile('a', 'b', fake.rename);
      assert.equal(fake.calls.length, 3, code);
    }
  });

  it('gives up at the bound, and at once on any other error', () => {
    const always = held(Infinity);
    assert.throws(() => replaceFile('a', 'b', always.rename), { code: 'EPERM' });
    assert.equal(always.calls.length, TRIES);
    const missing = held(Infinity, 'ENOENT');
    assert.throws(() => replaceFile('a', 'b', missing.rename), { code: 'ENOENT' });
    assert.equal(missing.calls.length, 1);
  });
});
