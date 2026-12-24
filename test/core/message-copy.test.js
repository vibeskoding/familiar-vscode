'use strict';
// Copy of a sent message: the words other programs get, the record that brings its files back on a paste, and the cut a rewind makes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('./helpers');
const { Transcript } = require('./transcript-fixture');
const messageCopy = require('../../src/core/message-copy');
const { TranscriptSession } = require('../../src/core/transcript-session');

test.after(cleanup);

test('the plain text holds the words, the names of files, missing ones noted, and no path', () => {
  const files = [{ kind: 'image', token: 1, name: 'a.png', path: '/secret/a.png' }, { kind: 'image', name: 'b.png', path: '/secret/b.png' }, { kind: 'file', name: 'n.txt', path: '/secret/n.txt' }, { kind: 'file', name: 'x.md', gone: true }];
  const plain = messageCopy.plainOf({ text: '> quoted\nsee [Image #1]', files });
  assert.equal(plain, '> quoted\nsee [Image #1]\n\n[Image #2]\n[File: n.txt]\n[File: x.md, missing]');
  assert.ok(!plain.includes('/secret'));
  assert.equal(messageCopy.plainOf({ text: '[Image #1]', files: [{ kind: 'image', token: 1, name: 'a', gone: true }] }), '[Image #1]\n\n[Image #1: missing]');
});

test('one picture and no words is copied as the picture; words, two pictures, a file or a missing one are not', () => {
  const picture = { kind: 'image', name: 'a.png' };
  assert.equal(messageCopy.isOnePicture({ text: '[Image #1]', files: [picture] }), true);
  assert.equal(messageCopy.isOnePicture({ text: '', files: [picture] }), true);
  assert.equal(messageCopy.isOnePicture({ text: 'look [Image #1]', files: [picture] }), false);
  assert.equal(messageCopy.isOnePicture({ text: '', files: [picture, picture] }), false);
  assert.equal(messageCopy.isOnePicture({ text: '', files: [{ kind: 'file', name: 'a' }] }), false);
  assert.equal(messageCopy.isOnePicture({ text: '', files: [{ ...picture, gone: true }] }), false);
});

test('a copied message is found again from the pasted words only, whatever the line ends, and kept private', async () => {
  const dir = path.join(tempDir('test-copy-'), 'attachments');
  const message = { text: 'hi', files: [{ kind: 'file', name: 'n', path: '/p/n' }] };
  await messageCopy.remember(dir, 'hi\n\n[File: n]', message);
  assert.deepEqual(await messageCopy.recall(dir, 'hi\r\n\r\n[File: n]\n'), message);
  assert.equal(await messageCopy.recall(dir, 'hi'), undefined);
  assert.equal(await messageCopy.recall(undefined, 'hi'), undefined);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, fs.readdirSync(dir)[0])).mode & 0o777, 0o600);
});

test('cutBefore drops the prompt and all after it; the next prompt then branches as after a rewind', async () => {
  const tr = new Transcript();
  tr.user('one');
  tr.text('a1');
  tr.user('two');
  tr.text('a2');
  const file = path.join(tempDir('test-cut-'), 's.jsonl');
  fs.writeFileSync(file, tr.text_());
  const session = new TranscriptSession({ file });
  await session.refresh();
  const facts = await session.rewindFacts(2, (a, b) => a === b);
  assert.deepEqual([facts.raw, facts.later, facts.sameLater, facts.edits], ['two', 0, 0, false]);
  assert.equal((await session.rewindFacts(0, () => true)).later, 1);
  assert.equal(await session.rewindFacts(1, () => true), undefined, 'a reply is no rewind point');
  const epoch = session.epoch;
  assert.equal(await session.cutBefore(facts.uuid), true);
  assert.equal(session.size, 2);
  assert.ok(session.epoch > epoch);
  assert.equal(await session.cutBefore(facts.uuid), false, 'already off the chain');
  assert.equal(await session.cutBefore('nope'), false);
});
