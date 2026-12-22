'use strict';
// Panel polish items 1 and 2: the transcript draws conversation only. Records the CLI writes about itself are skipped silently;
// system-injected user content becomes a compact notice or nothing. Shapes are those of the CLI's own transcripts of our sessions.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { TranscriptSession } = require('../../src/core/transcript-session');
const { classify, K } = require('../../src/core/transcript-index');
const notice = require('../../src/core/notice');
const { Transcript, SESSION } = require('./transcript-fixture');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

async function itemsOf(t) {
  const dir = tempDir('transcript-polish-');
  const file = path.join(dir, `${SESSION}.jsonl`);
  fs.writeFileSync(file, t.text_());
  const s = new TranscriptSession({ file, cwd: '/w/repo' });
  await s.refresh();
  return (await s.window(0, s.size)).items;
}

const TASK = '<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>toolu_1</tool-use-id>\n<output-file>/tmp/x/a1.output</output-file>\n<status>failed</status>\n<summary>Background command "Ship it" failed with exit code 2</summary>\n</task-notification>';

/** Every bookkeeping and system record type seen in a real session, with and without a uuid chain. */
function bookkeeping(t) {
  for (const type of ['api-request-blob', 'api-request', 'api-request-route', 'api-request-shape', 'atis-latch', 'cost-state', 'call-started', 'tools-used', 'hook_success']) {
    t.raw({ type, sessionId: SESSION, payload: { n: 1 } });
    t.add(type, { payload: { n: 2 } });
  }
  t.add('attachment', { attachment: { type: 'hook_success', hookName: 'PreToolUse:Bash' } });
  t.add('attachment', { attachment: { type: 'task_reminder', content: [] } });
  t.add('system', { subtype: 'stop_hook_summary', hookCount: 2 });
  t.add('system', { subtype: 'turn_duration', durationMs: 1200 });
  t.add('system', { subtype: 'informational', content: 'note' });
  t.raw({ type: 'queue-operation', operation: 'enqueue', content: TASK });
  t.raw({ type: 'last-prompt', lastPrompt: 'x' });
  t.raw({ type: 'pr-link', url: 'https://example.test/pr/1' });
}

test('item 1: no bookkeeping or system record draws, and not one "unsupported" row appears', async () => {
  const t = new Transcript();
  t.user('hello');
  bookkeeping(t);
  t.text('hi there');
  bookkeeping(t);
  const items = await itemsOf(t);
  assert.deepEqual(items.map((i) => i.k), ['user', 'assistant']);
  assert.equal(items.filter((i) => i.k === 'unsupported').length, 0);
});

test('item 1: a record that looks like conversation but is of a kind we cannot read stays an unsupported row', async () => {
  const t = new Transcript();
  t.user('a');
  t.add('future-kind', { message: { role: 'assistant', content: [{ type: 'text', text: 'x' }] } });
  t.add('assistant', { message: { role: 'assistant', content: [{ type: 'brand-new-block', data: 1 }] } });
  t.raw({ type: 'future-kind', n: 1 });
  const items = await itemsOf(t);
  assert.deepEqual(items.map((i) => i.k), ['user', 'unsupported', 'unsupported']);
  assert.equal(items[1].type, 'future-kind');
});

test('item 1: classify keeps an unknown type without a message out of the list, with a head or a whole line', () => {
  const line = JSON.stringify({ type: 'api-request-blob', big: 'x'.repeat(100) });
  assert.equal(classify(Buffer.from(line), Buffer.from(line), false).kind, K.SKIP);
  const head = Buffer.from(line.slice(0, 60));
  assert.equal(classify(head, undefined, true).kind, K.SKIP, 'a line over the render cap that is a bookkeeping record');
});

test('item 2: a task notification is one compact notice with the summary and status, never the raw tags', async () => {
  const t = new Transcript();
  t.user('start the agents');
  t.add('user', { message: { role: 'user', content: TASK }, origin: { kind: 'task-notification', producer: 'session-task' } });
  t.text('The command failed.');
  const items = await itemsOf(t);
  assert.deepEqual(items.map((i) => i.k), ['user', 'notice', 'assistant']);
  const n = items[1];
  assert.deepEqual([n.variant, n.status, n.summary], ['task', 'failed', 'Background command "Ship it" failed with exit code 2']);
  assert.match(n.detail, /task-id: a1/);
  assert.match(n.detail, /output-file: \/tmp\/x\/a1\.output/);
  assert.doesNotMatch(JSON.stringify(n), /<\/?task-notification>|<summary>/);
});

test('item 2: several task ids are listed once, and a notice with a text block array reads the same', async () => {
  const t = new Transcript();
  const body = '<task-notification>\n<task-id>a</task-id>\n<task-id>b</task-id>\n<status>stopped</status>\n<summary>2 background agents stopped</summary>\n</task-notification>';
  t.add('user', { message: { role: 'user', content: [{ type: 'text', text: body }] } });
  const [n] = await itemsOf(t);
  assert.deepEqual([n.k, n.status, n.summary], ['notice', 'stopped', '2 background agents stopped']);
  assert.match(n.detail, /task-id: a, b/);
});

test('item 2: a system reminder and a local command caveat are hidden; command output and a slash command are compact lines', async () => {
  const t = new Transcript();
  t.user('go');
  t.add('user', { message: { role: 'user', content: '<system-reminder>\nUse the tools.\n</system-reminder>' } });
  t.add('user', { message: { role: 'user', content: [{ type: 'text', text: '<system-reminder>\nAgain.\n</system-reminder>' }] } });
  t.add('user', { message: { role: 'user', content: '<local-command-caveat>Caveat: ignore.</local-command-caveat>' } });
  t.add('user', { message: { role: 'user', content: '<command-name>/context</command-name>\n<command-message>context</command-message>\n<command-args>--all</command-args>' } });
  t.add('user', { message: { role: 'user', content: '<local-command-stdout>line one\nline two</local-command-stdout>' } });
  t.add('user', { message: { role: 'user', content: '<local-command-stdout></local-command-stdout>' } });
  const items = await itemsOf(t);
  assert.deepEqual(items.map((i) => i.k), ['user', 'notice', 'notice', 'notice']);
  assert.deepEqual([items[1].variant, items[1].name, items[1].detail], ['command', '/context', '--all']);
  assert.deepEqual([items[2].variant, items[2].summary, items[2].detail], ['output', 'line one line two', 'line one\nline two']);
  assert.deepEqual([items[3].summary, items[3].detail], ['', '']);
});

test('item 2: a prompt the user typed that merely mentions a tag later in its text stays a prompt', async () => {
  const t = new Transcript();
  t.user('please explain what <task-notification> means in the transcript');
  t.user('<b>bold</b> is html');
  const items = await itemsOf(t);
  assert.deepEqual(items.map((i) => i.k), ['user', 'user']);
});

test('notice parser: tag names, empty input and a status or summary of a hostile size', () => {
  assert.equal(notice.outerTag('  <task-notification>x'), 'task-notification');
  assert.equal(notice.outerTag('no tag'), '');
  assert.equal(notice.variantOf('system-reminder'), undefined);
  assert.equal(notice.variantOf('constructor'), undefined, 'an inherited key is not a variant');
  assert.equal(notice.isHidden('system-reminder'), true);
  const long = 'x'.repeat(5000);
  const p = notice.parseNotice(`<task-notification><status>${long}</status><summary>${long}</summary></task-notification>`, 'task');
  assert.equal(p.status.length, 40);
  assert.equal(p.summary.length, notice.MAX_SUMMARY);
  assert.deepEqual(notice.parseNotice('', 'task'), { variant: 'task', status: '', summary: '', detail: '', name: '' });
});

test('the working state ignores skipped records: a transcript that ends with bookkeeping is not mid-turn', async () => {
  const t = new Transcript();
  t.user('q');
  t.text('answer');
  t.raw({ type: 'api-request-blob', n: 1 });
  t.add('system', { subtype: 'turn_duration', durationMs: 5 });
  const dir = tempDir('transcript-polish-');
  const file = path.join(dir, `${SESSION}.jsonl`);
  fs.writeFileSync(file, t.text_());
  const s = new TranscriptSession({ file, cwd: '/w/repo' });
  await s.refresh();
  assert.equal(s.turnState().open, false);
});
