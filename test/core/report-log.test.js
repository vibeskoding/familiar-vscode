'use strict';
// The local problem log: catalogue codes only, bounded by count and age.
const test = require('node:test');
const assert = require('node:assert/strict');
const catalogue = require('../../src/core/issue-catalogue');
const { IssueLog, framesOf, STORE_KEY, MAX_ENTRIES, MAX_AGE_MS } = require('../../src/core/issue-log');
const panelCopy = require('../../src/core/panel-copy');
const { FEATURE_IDS } = require('../../src/core/report-features');

const memento = (seed) => {
  const store = new Map(seed ? [[STORE_KEY, seed]] : []);
  return { store, get: (k) => store.get(k), update: async (k, v) => store.set(k, v) };
};

test('every entry of the catalogue names a real feature and a severity', () => {
  for (const [code, [feature, severity]] of Object.entries(catalogue.ENTRIES)) {
    assert.ok(FEATURE_IDS.includes(feature), code);
    assert.ok(['error', 'warning'].includes(severity), code);
  }
});

test('a message selects its entry and nothing of it is kept; an unlisted or look-alike message is only "an error"', () => {
  const pick = (m) => catalogue.codeOfMessage(m, catalogue.UNLISTED_ERROR);
  assert.equal(pick('Could not move "Payroll /home/ada": EACCES'), 'move.failed');
  assert.equal(pick('"Secret" cannot open: its folder /srv/x is not available (gone). Make it available again, for example by mounting its drive.'), 'open.folder');
  assert.equal(pick(panelCopy.copy('err.load')), 'panel.load');
  assert.equal(pick(panelCopy.copy('smn.dismiss.refused', { title: 'T', reason: 'R' })), 'background.dismiss');
  assert.equal(pick('claude stop failed: boom'), 'cli.command');
  assert.equal(pick('Could not move the thing'), catalogue.UNLISTED_ERROR);
  assert.equal(pick(''), catalogue.UNLISTED_ERROR);
  assert.equal(catalogue.entryOf('cmp.note.failed').feature, 'composer');
  for (const code of ['__proto__', 'constructor', 'cmp.note.nope', 'hdr.dir', 3]) assert.equal(catalogue.entryOf(code), undefined);
});

test('cause, effect, severity, count, first seen and the steps before it', () => {
  let now = Date.parse('2026-12-22T10:00:00Z');
  const log = new IssueLog({ clock: () => now });
  log.step('ready');
  log.step('composer.send');
  log.step('command:familiar.stop');
  log.step('type the password');
  log.add('send.failed', { during: 'working' });
  now += 120000;
  log.add('send.failed', { during: 'working' });
  now += 59999;
  log.add('send.failed', { during: 'working' });
  assert.deepEqual([log.list()[0].count, log.list()[0].time], [2, '2026-12-22T10:02:00.000Z'], 'a repeat within a minute is the same occurrence');
  const [p, ...rest] = log.list();
  assert.equal(rest.length, 0);
  assert.equal(p.cause, 'Send clicked while the session was working');
  assert.equal(p.effect, 'The message was not delivered');
  assert.deepEqual([p.feature, p.severity, p.count], ['composer', 'error', 2]);
  assert.deepEqual([p.firstSeen, p.time], ['2026-12-22T10:00:00.000Z', '2026-12-22T10:02:00.000Z']);
  assert.deepEqual(p.steps, ['Opened or showed a chat tab', 'Clicked Send', 'Ran the command familiar.stop']);
});

test('bounded by count and by age, and cleared', () => {
  let now = 1e12;
  const store = memento();
  const log = new IssueLog({ memento: store, clock: () => now });
  for (let i = 0; i < MAX_ENTRIES + 5; i += 1) log.add('cli.failed', { cli: `EXIT_${i}` });
  assert.equal(log.list().length, MAX_ENTRIES);
  now += MAX_AGE_MS;
  assert.equal(log.list().length, MAX_ENTRIES, 'exactly at the age limit');
  now += 1;
  assert.equal(log.list().length, 0);
  log.add('cli.failed');
  log.clear();
  assert.deepEqual(store.store.get(STORE_KEY), []);
});

test('a stored log is checked field by field: unknown codes, free text and foreign keys do not come back', () => {
  const log = new IssueLog({ clock: () => 1000, memento: memento([
    { at: 1000, code: 'send.failed', message: 'ghp_secret', during: 'at /home/ada', cli: 'token abc', frames: ['/home/ada/x.js:1', 'SECRET (dist/extension.js:4)', 'dist/secret.js:1', 'dist/extension.js:4'], steps: ['composer.send', 'free text', 'command:familiar.x y'] },
    { at: 1000, code: 'whoami' }, { at: 'x', code: 'send.failed' }, null, 'text',
  ]) });
  const list = log.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].effect, 'The message was not delivered at dist/extension.js:4');
  assert.deepEqual(list[0].steps, ['Clicked Send']);
  assert.doesNotMatch(JSON.stringify(list), /ghp_|home|free text/);
});

test('frames: only our own files, relative, with no path, query or message', () => {
  const root = '/home/ada/.vscode/extensions/vibeskoding.familiar-2.0.0';
  const stack = [
    'Error: password=hunter2 at /home/ada/secret.txt',
    `    at Panel.send (${root}/dist/extension.js:12:34)`,
    `    at async open (${root}/dist/webview/transcript.js?v=1:5:6)`,
    '    at other (/home/ada/project/dist/extension.js:1:1)',
    `    at ${root}/media/panel/cards.js:7:8`,
    `    at x (${root}-evil/dist/a.js:1:1)`,
  ].join('\n');
  assert.deepEqual(framesOf(stack, root), ['dist/extension.js:12', 'dist/webview/transcript.js:5', 'media/panel/cards.js:7']);
  const forged = `Error: x\n    at PAYROLL (${root}/dist/payroll.js:1:1)\n    at PAYROLL (${root}/dist/extension.js:2:2)`;
  assert.deepEqual(framesOf(forged, root), ['dist/extension.js:2'], 'no planted name or file');
  assert.deepEqual(framesOf(stack, ''), []);
  assert.deepEqual(framesOf(undefined, root), []);
});
