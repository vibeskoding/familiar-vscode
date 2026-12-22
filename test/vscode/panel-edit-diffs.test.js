'use strict';
// The diffs of a session's edits (epic E6): the message of an edit row, the virtual documents, the list of edited files, and the limits.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { cleanup, tempDir } = require('../core/helpers');
const { setup, DOCS, OTHER } = require('./panel-fixture');
const { parseInbound } = require('../../src/core/panel-protocol');

test.after(cleanup);

/** The scheme of the virtual documents (the module needs the fake editor installed first, so its constants are not imported). */
const SCHEME = 'familiar-diff';
const FILE = path.join(DOCS, 'a.txt');
const use = (id, name, input) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const created = (id) => JSON.stringify({ type: 'user', toolUseResult: { type: 'create' }, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
const failed = (id) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: 'no' }] } });
const WRITE = [use('w1', 'Write', { file_path: FILE, content: 'one\ntwo\n' }), created('w1')];
const EDIT = use('e1', 'Edit', { file_path: FILE, old_string: 'two', new_string: 'TWO' });

/** A panel whose transcript is `lines`; `file` is the transcript path (append to it to change the session). */
async function session(lines, options = {}) {
  const file = path.join(tempDir('test-edit-diffs-'), 'session.jsonl');
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  const disk = { reads: [] };
  const readDisk = options.readDisk || (async (f) => { disk.reads.push(f); return options.disk; });
  const t = setup({ diffOptions: { transcriptFile: () => file, readDisk, addedDirs: () => options.added || [] }, fake: options.fake });
  const panel = await t.open(1);
  const diffs = () => t.fake.state.executed.filter(([id]) => id === 'vscode.diff');
  const send = (msg) => panel.send({ v: 1, ...msg });
  return { t, panel, file, disk, diffs, send, open: (id) => send({ type: 'transcript.openDiff', id }), provider: () => t.fake.state.contentProviders.get(SCHEME) };
}

const textOf = (s, uri) => s.provider().provideTextDocumentContent(uri);

test('a click on an edit row opens vscode.diff with the file before and after, as read-only virtual documents', async () => {
  const s = await session([...WRITE, EDIT]);
  try {
    s.open('e1');
    const [, left, right, title, options] = (await waitFor(() => s.diffs()[0], 'the diff command'));
    assert.equal(left.scheme, SCHEME);
    assert.equal(right.scheme, SCHEME);
    assert.ok(left.path.endsWith('a.txt'), 'the file name and language come from the path');
    assert.notEqual(left.toString(), right.toString());
    assert.equal(textOf(s, left), 'one\ntwo\n');
    assert.equal(textOf(s, right), 'one\nTWO\n');
    assert.equal(title, 'a.txt \u00b7 this edit');
    assert.deepEqual(options, { preview: true });
    assert.equal(s.disk.reads.length, 0, 'a file that has a Write in the session is not read from disk');
  } finally {
    s.t.cleanup();
  }
});

test('a new file from Write opens against an empty left side', async () => {
  const s = await session(WRITE);
  try {
    s.open('w1');
    const [, left, right] = await waitFor(() => s.diffs()[0], 'the diff command');
    assert.equal(textOf(s, left), '');
    assert.equal(textOf(s, right), 'one\ntwo\n');
  } finally {
    s.t.cleanup();
  }
});

test('a first edit with no Write rebuilds the start from the disk text; when it does not fit, the tool text opens, labelled as a snippet', async () => {
  const fit = await session([EDIT], { disk: 'one\nTWO\n' });
  try {
    fit.open('e1');
    const [, left, right, title] = await waitFor(() => fit.diffs()[0], 'the diff command');
    assert.deepEqual([textOf(fit, left), textOf(fit, right), title], ['one\ntwo\n', 'one\nTWO\n', 'a.txt \u00b7 this edit']);
    assert.deepEqual(fit.disk.reads, [FILE]);
  } finally {
    fit.t.cleanup();
  }
  const misfit = await session([EDIT], { disk: 'changed since' });
  try {
    misfit.open('e1');
    const [, left, right, title] = await waitFor(() => misfit.diffs()[0], 'the diff command');
    assert.deepEqual([textOf(misfit, left), textOf(misfit, right), title], ['two', 'TWO', 'a.txt \u00b7 edit text only']);
  } finally {
    misfit.t.cleanup();
  }
});

test('security: a file outside the session folder and its added folders is never read; an added folder is; Restricted Mode reads nothing', async () => {
  const away = path.join(OTHER, 'x.txt');
  const call = use('o1', 'Edit', { file_path: away, old_string: 'a', new_string: 'b' });
  const outside = await session([call], { disk: 'b' });
  try {
    outside.open('o1');
    const [, left, , title] = await waitFor(() => outside.diffs()[0], 'the diff command');
    assert.equal(outside.disk.reads.length, 0);
    assert.equal(textOf(outside, left), 'a');
    assert.equal(title, 'x.txt \u00b7 edit text only');
  } finally {
    outside.t.cleanup();
  }
  const added = await session([call], { disk: 'b', added: [OTHER] });
  try {
    added.open('o1');
    await waitFor(() => added.diffs()[0], 'the diff command');
    assert.deepEqual(added.disk.reads, [away], 'inside an added folder');
  } finally {
    added.t.cleanup();
  }
  const restricted = await session([EDIT], { disk: 'one\nTWO\n', fake: { trusted: false } });
  try {
    restricted.open('e1');
    const [, left] = await waitFor(() => restricted.diffs()[0], 'the diff command');
    assert.equal(restricted.disk.reads.length, 0);
    assert.equal(textOf(restricted, left), 'two');
  } finally {
    restricted.t.cleanup();
  }
});

test('a failed call changes nothing, an unknown id says so and opens nothing', async () => {
  const s = await session([...WRITE, use('e0', 'Edit', { file_path: FILE, old_string: 'nope', new_string: 'x' }), failed('e0'), EDIT]);
  try {
    s.open('e1');
    const [, left] = await waitFor(() => s.diffs()[0], 'the diff command');
    assert.equal(textOf(s, left), 'one\ntwo\n', 'the failed edit is not in the chain');
    s.open('missing');
    const notice = await waitFor(() => s.t.fake.state.messages.find((m) => m.level === 'info'), 'the notice');
    assert.equal(notice.message, 'No edits to show');
    assert.equal(s.diffs().length, 1);
  } finally {
    s.t.cleanup();
  }
});

test('a missing transcript, and a transcript that is not a regular file, say so', async () => {
  const dir = tempDir('test-edit-diffs-');
  for (const file of [path.join(dir, 'missing.jsonl'), dir]) {
    const t = setup({ diffOptions: { transcriptFile: () => file } });
    try {
      const panel = await t.open(1);
      panel.send({ v: 1, type: 'transcript.openDiff', id: 'e1' });
      await waitFor(() => t.fake.state.messages.find((m) => m.level === 'info'), 'the notice');
      assert.equal(t.fake.state.executed.filter(([id]) => id === 'vscode.diff').length, 0);
    } finally {
      t.cleanup();
    }
  }
});

test('a second click while the first is open is one diff; a changed transcript is read again', async () => {
  const s = await session([...WRITE, EDIT]);
  try {
    s.open('e1');
    s.open('e1');
    await waitFor(() => s.diffs()[0], 'the diff command');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(s.diffs().length, 1);
    fs.appendFileSync(s.file, `${use('e2', 'Edit', { file_path: FILE, old_string: 'one', new_string: 'ONE' })}\n`);
    s.open('e2');
    const [, left, right] = await waitFor(() => s.diffs()[1], 'the second diff command');
    assert.deepEqual([textOf(s, left), textOf(s, right)], ['one\nTWO\n', 'ONE\nTWO\n']);
  } finally {
    s.t.cleanup();
  }
});

test('the list of edited files: one entry per file with its status, and the choice opens the diff of the whole session for that file', async () => {
  const other = path.join(DOCS, 'sub', 'b.txt');
  const s = await session([
    ...WRITE, EDIT, use('e2', 'Edit', { file_path: other, old_string: 'x', new_string: 'y' }),
  ], { disk: 'y' });
  try {
    s.t.fake.state.quickPick = (items) => items[0];
    s.send({ type: 'changes.files' });
    const [, left, right, title] = await waitFor(() => s.diffs()[0], 'the diff command');
    const pick = s.t.fake.state.quickPicks[0];
    assert.deepEqual(pick.items.map((i) => [i.label, i.description]), [['a.txt', 'A \u00b7 .'], ['b.txt', 'M \u00b7 sub']]);
    assert.equal(pick.options.title, 'Files edited in this session \u00b7 2');
    assert.deepEqual([textOf(s, left), textOf(s, right), title], ['', 'one\nTWO\n', 'a.txt \u00b7 all edits in this session']);
  } finally {
    s.t.cleanup();
  }
});

test('the list: no edits says so, and a dismissed pick opens nothing; a label cannot draw an icon', async () => {
  const none = await session([]);
  try {
    none.send({ type: 'changes.files' });
    const notice = await waitFor(() => none.t.fake.state.messages.find((m) => m.level === 'info'), 'the notice');
    assert.equal(notice.message, 'No files edited in this session yet');
  } finally {
    none.t.cleanup();
  }
  const icon = await session([use('i1', 'Write', { file_path: path.join(DOCS, '$(trash).txt'), content: 'x' })]);
  try {
    icon.send({ type: 'changes.files' });
    const pick = await waitFor(() => icon.t.fake.state.quickPicks[0], 'the quick pick');
    assert.equal(pick.items[0].label, '\\$(trash).txt');
    assert.equal(icon.diffs().length, 0);
  } finally {
    icon.t.cleanup();
  }
});

test('the protocol: the page sends an id and nothing else; a path, a long id or another type of value is refused', () => {
  const msg = (extra) => ({ v: 1, type: 'transcript.openDiff', ...extra });
  assert.deepEqual(parseInbound(msg({ id: 'toolu_01', path: '/etc/passwd', file: '/x' })), { ok: true, msg: { v: 1, type: 'transcript.openDiff', id: 'toolu_01' } });
  assert.equal(parseInbound(msg({ id: 'x'.repeat(80) })).ok, true);
  for (const bad of [{ id: 'x'.repeat(81) }, { id: 7 }, { id: null }, {}, { id: ['a'] }]) assert.equal(parseInbound(msg(bad)).ok, false, JSON.stringify(bad));
  assert.equal(parseInbound({ v: 1, type: 'changes.files', path: '/x' }).ok, true);
});

test('the provider: serves only what the host stored, by key; an unknown key, a forged address and a missing query give empty text; it has no write side', async () => {
  const s = await session([...WRITE, EDIT]);
  try {
    s.open('e1');
    const [, left] = await waitFor(() => s.diffs()[0], 'the diff command');
    const FakeUri = left.constructor;
    const forged = [
      FakeUri.file(FILE).with({ scheme: SCHEME, query: 'k=nope' }), FakeUri.file(FILE).with({ scheme: SCHEME }),
      FakeUri.file(FILE).with({ scheme: SCHEME, query: `k=${encodeURIComponent('../../etc/passwd')}` }), FakeUri.file('/etc/passwd').with({ scheme: SCHEME, query: 'path=/etc/passwd' }),
    ];
    for (const uri of forged) assert.equal(textOf(s, uri), '');
    const provider = s.provider();
    assert.deepEqual(Object.keys(provider).filter((k) => /write|save|delete|change/i.test(k)), []);
    assert.equal(typeof provider.provideTextDocumentContent, 'function');
  } finally {
    s.t.cleanup();
  }
});

test('the store: keeps a document until its editor closes, however many are open; a closed one is released; keys never repeat', async () => {
  const s = await session([...WRITE, EDIT]);
  try {
    const { DiffStore } = require('../../src/vscode/panel-diffs');
    const store = new DiffStore();
    const keys = Array.from({ length: 1000 }, (_, i) => store.put(`doc ${i}`));
    assert.equal(new Set(keys).size, 1000);
    assert.equal(store.provideTextDocumentContent({ query: `k=${keys[0]}` }), 'doc 0', 'the oldest is still there: no eviction');
    store.release({ query: `k=${keys[0]}` });
    assert.equal(store.provideTextDocumentContent({ query: `k=${keys[0]}` }), '');
    store.release({ query: '' });
    store.release({ query: 'k=unknown' });
    assert.equal(store.docs.size, 999);
    s.open('e1');
    const [, left, right] = await waitFor(() => s.diffs()[0], 'the diff command');
    const closed = s.t.fake.state.closedDocs;
    closed.fire({ uri: left });
    assert.equal(textOf(s, left), '', 'closing the left editor frees its text');
    assert.equal(textOf(s, right), 'one\nTWO\n', 'the right side stays until its own close');
    closed.fire({ uri: { scheme: 'file', query: '' } });
  } finally {
    s.t.cleanup();
  }
});

test('a diff that fails to open frees both documents and shows the fixed notice', async () => {
  const s = await session([...WRITE, EDIT]);
  try {
    s.t.fake.state.registered.set('vscode.diff', () => { throw new Error('no editor'); });
    s.open('e1');
    const notice = await waitFor(() => s.t.fake.state.messages.find((m) => m.level === 'error'), 'the error notice');
    assert.equal(notice.message, 'Could not build this diff: no editor');
    assert.equal(s.provider().docs.size, 0);
  } finally {
    s.t.cleanup();
  }
});

test('disposing the panels removes the provider and clears the documents', async () => {
  const s = await session([...WRITE, EDIT]);
  let provider;
  try {
    s.open('e1');
    await waitFor(() => s.diffs()[0], 'the diff command');
    provider = s.provider();
    assert.ok(provider);
  } finally {
    s.t.cleanup();
  }
  assert.equal(s.t.fake.state.contentProviders.has(SCHEME), false);
  assert.equal(provider.docs.size, 0);
});
