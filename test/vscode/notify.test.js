'use strict';
// Every message and dialog goes through notify.js, which cleans user-sourced text; nothing else may call show*Message.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createFake, installFake, REPO } = require('./fake-vscode');

function load() {
  const fake = createFake();
  const hook = installFake(fake);
  return { fake, notify: require('../../src/vscode/notify'), done: hook.uninstall };
}

test('no source file of the extension shows a message except through notify.js', () => {
  const dir = path.join(REPO, 'src', 'vscode');
  const offenders = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js') && f !== 'notify.js')) {
    fs.readFileSync(path.join(dir, file), 'utf8').split('\n').forEach((line, i) => {
      if (/\.show(Information|Warning|Error)Message\s*\(/.test(line)) offenders.push(`${file}:${i + 1}`);
    });
  }
  assert.deepEqual(offenders, [], 'use notify.info, notify.warn or notify.error');
});

test('a message loses control and bidi characters and cannot form a Markdown link; buttons are kept', () => {
  const t = load();
  try {
    t.notify.info('"[open](command:workbench.action.reloadWindow)" a\u202eb\u001b[31m failed: [x](https://e.example)', 'Open');
    t.notify.warn('plain');
    t.notify.error(new Error('boom').message);
    const [info, warn, error] = t.fake.state.messages;
    assert.equal(info.message, '"[open] (command:workbench.action.reloadWindow)" ab[31m failed: [x] (https://e.example)');
    assert.deepEqual(info.items, ['Open']);
    assert.deepEqual([info.level, warn.level, error.level], ['info', 'warning', 'error']);
    assert.doesNotMatch(info.message, /\]\(/);
  } finally {
    t.done();
  }
});

test('a modal keeps its structure: the detail is cleaned line by line, the options and the button stay', async () => {
  const t = load();
  try {
    t.fake.state.answers.push('Do it');
    const choice = await t.notify.warn('Delete "[a](command:x)"?', { modal: true, detail: 'From: /w/\u202erepo\nTo: [b](command:y)\n\nlast' }, 'Do it');
    assert.equal(choice, 'Do it');
    const m = t.fake.state.messages[0];
    assert.equal(m.message, 'Delete "[a] (command:x)"?');
    assert.equal(m.detail, 'From: /w/repo\nTo: [b] (command:y)\n\nlast');
  } finally {
    t.done();
  }
});

test('long messages are cut at 1000 characters and a missing or non-string message is empty text', () => {
  const t = load();
  try {
    t.notify.info('x'.repeat(5000));
    t.notify.info(undefined);
    assert.equal(t.fake.state.messages[0].message.length, 1000);
    assert.equal(t.fake.state.messages[1].message, '');
  } finally {
    t.done();
  }
});
