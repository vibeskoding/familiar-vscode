'use strict';
// The pure parts of the plan card: which file a request may make the host read (core/card-plan-file.js), the record of how plans were
// answered (core/card-outcomes.js) and the words for it (core/card-plan-story.js). Files live under <repo>/.cache.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const { namedPlanFile, readPlanFile } = require('../../src/core/card-plan-file');
const { PlanOutcomes, KEEP_MS, SLACK_MS } = require('../../src/core/card-outcomes');
const { planStory } = require('../../src/core/card-plan-story');
const { COPY } = require('../../src/core/panel-copy');

test.after(() => h.cleanup());

const CONFIG = path.resolve('/home/u/.cfg');
const named = (planFilePath, configDir = CONFIG) => namedPlanFile({ toolInput: { plan: 'p', planFilePath } }, configDir);

test('the named file: none named is none; a plain .md in the plans folder may be edited; any other plain path is only read', () => {
  for (const nothing of [undefined, null, '']) assert.equal(named(nothing), undefined);
  assert.equal(namedPlanFile({ toolInput: {} }, CONFIG), undefined);
  const inside = path.join(CONFIG, 'plans', 'a.md');
  assert.deepEqual(named(inside), { file: inside, editable: true });
  for (const other of [path.join(CONFIG, 'plans', 'sub', 'a.md'), path.join(CONFIG, 'plans', 'a.txt'), path.join(CONFIG, 'a.md'), path.resolve('/work/plans/a.md')]) assert.deepEqual(named(other), { file: other, editable: false }, other);
  assert.deepEqual(named(inside, null), { file: inside, editable: false }, "no config folder");
  for (const odd of ['a.md', `${CONFIG}/plans/../a.md`, 7, {}]) assert.deepEqual(named(odd), { file: undefined, editable: false }, String(odd));
});

test('reading it: text, no text to be had, or not a file that is read', { skip: process.platform === 'win32' && 'approval cards do not exist on Windows' }, async () => {
  const dir = h.tempDir('test-plan-file-');
  const at = (name) => path.join(dir, name);
  fs.writeFileSync(at('a.md'), 'Rencana \u{1F680}');
  fs.writeFileSync(at('empty.md'), '');
  fs.writeFileSync(at('closed.md'), 'x', { mode: 0 });
  fs.symlinkSync(at('a.md'), at('soft.md'));
  fs.writeFileSync(at('two.md'), 'x');
  fs.linkSync(at('two.md'), at('hard.md'));
  fs.mkdirSync(at('folder.md'));
  assert.deepEqual(await readPlanFile(at('a.md')), { text: 'Rencana \u{1F680}' });
  assert.deepEqual(await readPlanFile(at('empty.md')), { text: '' });
  for (const name of ['none.md', 'a.md/x.md']) assert.deepEqual(await readPlanFile(at(name)), { gone: true }, name);
  if (process.getuid() !== 0) assert.deepEqual(await readPlanFile(at('closed.md')), { gone: true });
  for (const name of ['soft.md', 'hard.md', 'two.md', 'folder.md']) assert.deepEqual(await readPlanFile(at(name)), { unsafe: true }, name);
});

test('reading it: only a Markdown file is opened, and never more than the bound plus one byte, whatever the size says', async () => {
  const never = { constants: fs.constants, promises: { lstat: () => assert.fail('looked at'), open: () => assert.fail('opened') } };
  for (const name of ['notes.txt', 'id_rsa', 'a.md.bak', 'A.MD']) assert.deepEqual(await readPlanFile(path.resolve('/work', name), never), { unsafe: true }, name);

  const dir = h.tempDir('test-plan-bound-');
  const file = path.join(dir, 'a.md');
  fs.writeFileSync(file, 'x'.repeat(200000));
  assert.deepEqual(await readPlanFile(file, fs, 200000), { text: 'x'.repeat(200000) }, 'the bound itself');
  assert.deepEqual(await readPlanFile(file, fs, 199999), { unsafe: true }, 'one byte past it');

  // A file that says it is empty and keeps giving bytes: the read still ends at the bound.
  let given = 0;
  let closed = false;
  const endless = {
    constants: fs.constants,
    promises: {
      lstat: async () => ({ isSymbolicLink: () => false }),
      open: async () => ({
        stat: async () => ({ isFile: () => true, nlink: 1, size: 0 }),
        read: async (buffer, offset, length) => { given += length; return { bytesRead: length }; },
        close: async () => { closed = true; },
      }),
    },
  };
  assert.deepEqual(await readPlanFile(file, endless, 100000), { unsafe: true });
  assert.deepEqual([given, closed], [100001, true]);
});

const SID = '44444444-4444-4444-8444-444444444444';

test('outcomes: a card\'s answer is found by its plan and time and wins over a hook line; a withdrawn one is gone; other windows read it', async () => {
  const dir = h.tempDir('test-outcomes-');
  let now = 1000000;
  const mine = new PlanOutcomes({ dir, now: () => now });
  await mine.add(SID, { by: 'you', plan: 'k1', mode: 'auto', ref: 'r1' });
  now += 100;
  await mine.add(SID, { by: 'hook', plan: 'k1', call: 'toolu_1', asked: true });
  await mine.add(SID, { by: 'you', plan: 'k2', ref: 'r2' });
  await mine.withdraw(SID, 'r2');
  const other = new PlanOutcomes({ dir, now: () => now });
  assert.equal(other.find(SID, { call: 'toolu_1', plan: 'k1' }), undefined, 'nothing before a read');
  await other.load(SID);
  const find = (use) => other.find(SID, use);
  assert.deepEqual(find({ call: 'toolu_1', plan: 'k1' }), { by: 'you', mode: 'auto' });
  assert.deepEqual(find({ call: 'toolu_1', plan: 'else' }), { by: 'hook', asked: true }, 'by the call alone');
  assert.equal(find({ call: 't', plan: 'k2' }), undefined, 'withdrawn');
  assert.deepEqual(find({ call: 't', plan: 'k1', from: 1000000 + SLACK_MS, to: 1000000 - SLACK_MS }), { by: 'you', mode: 'auto' }, 'at the edges of the clock room');
  assert.equal(find({ call: 't', plan: 'k1', from: now + SLACK_MS + 1 }), undefined, 'an answer given before the call is of another one');
  assert.equal(find({ call: 't', plan: 'k1', to: 1000000 - SLACK_MS - 1 }), undefined, 'and one given after its result');
  assert.equal(other.find('55555555-5555-4555-8555-555555555555', { call: 'toolu_1', plan: 'k1' }), undefined);
});

test('outcomes: a torn line, a bad session id and an unwritable folder lose nothing else; old files are swept', async () => {
  const dir = h.tempDir('test-outcomes-');
  const store = new PlanOutcomes({ dir });
  await store.add('../escape', { by: 'you', plan: 'k' });
  assert.deepEqual(fs.readdirSync(dir), []);
  await store.add(SID, { by: 'you', plan: 'k' });
  fs.appendFileSync(path.join(dir, `${SID}.jsonl`), '{"by":\n[]\n{"by":"nobody","plan":"k","at":1}\n');
  const again = new PlanOutcomes({ dir });
  await again.load(SID);
  assert.deepEqual(again.find(SID, { plan: 'k' }), { by: 'you' });
  const blocked = new PlanOutcomes({ dir: path.join(dir, `${SID}.jsonl`) });
  await blocked.add(SID, { by: 'you', plan: 'k' });
  assert.deepEqual(blocked.find(SID, { plan: 'k' }), { by: 'you' }, 'kept for as long as the window lives');
  await store.sweep();
  assert.equal(fs.readdirSync(dir).length, 1);
  const later = new PlanOutcomes({ dir, now: () => Date.now() + KEEP_MS + 60000 });
  await later.sweep();
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('the words: by a hook only when a record says so, the mode of an approval, sent back with its text, and the edited mark', () => {
  const of = (outcome, more) => planStory(outcome, more);
  assert.deepEqual(of(undefined), { key: 'tool.plan.waiting' });
  assert.deepEqual(of('approved'), { key: 'tool.plan.ok' });
  assert.deepEqual(of('rejected'), { key: 'tool.plan.revise' });
  assert.deepEqual(of('rejected', { feedback: 'f' }), { key: 'tool.plan.sent' });
  assert.deepEqual(of('failed', { story: { by: 'hook' } }), { key: 'tool.plan.failed' }, 'refused by the CLI: no one answered it');
  assert.ok(COPY['tool.plan.failed']);
  for (const [mode, key] of [['default', 'ask'], ['auto', 'auto'], ['acceptEdits', 'edits'], ['bypassPermissions', 'bypass']]) assert.deepEqual(of('approved', { story: { by: 'you', mode } }), { key: `tool.plan.ok.${key}` });
  assert.deepEqual(of('approved', { story: { by: 'hook' } }), { key: 'tool.plan.hook.ok' });
  assert.deepEqual(of('rejected', { story: { by: 'hook', asked: true } }), { key: 'tool.plan.hook.revise.asked' });
  assert.deepEqual(of('approved', { edited: true }), { key: 'tool.plan.ok', edited: 'tool.plan.edited' });
  assert.deepEqual(of('approved', { edited: true, story: { by: 'you', mode: 'auto', edited: 'you' } }), { key: 'tool.plan.ok.auto', edited: 'tool.plan.edited.you' });
  assert.deepEqual(of('rejected', { edited: true }), { key: 'tool.plan.revise' });
  for (const key of ['ok', 'revise'].flatMap((k) => [`tool.plan.hook.${k}`, `tool.plan.hook.${k}.asked`])) assert.ok(COPY[key], key);
});
