'use strict';
// A raw copy key (`trn.send.queued`) once showed on the page where its text belonged. Every key the page scripts and the host name must have a
// string in the catalogue, and a key a page script uses must reach that page: composer.js gets `webviewCopy`, the transcript scripts `transcriptCopy`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const copy = require('../../src/core/panel-copy');
const cardCopy = require('../../src/core/card-copy');

/** The catalogues a page or the host reads: the panel's and the cards'. */
const has = (key) => Object.prototype.hasOwnProperty.call(copy.COPY, key) || Object.prototype.hasOwnProperty.call(cardCopy.COPY, key);

const ROOT = path.resolve(__dirname, '..', '..');
const KEY = /^[a-z][a-z0-9]*(\.[a-zA-Z0-9]+)+$/;
const CALL = /\b(?:t|copy|note|fill)\(\s*'([^'$`]+)'/g;

function filesIn(dir) {
  return fs.readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith('.js')).map((f) => path.join(dir, f));
}

function keysUsed(file) {
  const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
  return [...source.matchAll(CALL)].map((m) => m[1]).filter((k) => KEY.test(k));
}

test('every key a page script or the host names has a string in the catalogue', () => {
  const files = [...filesIn('src/webview'), ...filesIn('media/panel'), ...filesIn('src/vscode'), ...filesIn('src/core')];
  const missing = [];
  for (const file of files) for (const key of keysUsed(file)) if (!has(key)) missing.push(`${file}: ${key}`);
  assert.deepEqual(missing, []);
});

test('a key the composer page uses is in the strings that page receives; a key a transcript script uses is in the transcript strings', () => {
  const composer = copy.webviewCopy();
  const transcript = copy.transcriptCopy().strings;
  const lost = [];
  for (const key of keysUsed('media/panel/composer.js')) if (!(key in composer)) lost.push(`composer.js: ${key}`);
  for (const file of ['src/webview/transcript.js', 'src/webview/render.js']) for (const key of keysUsed(file)) if (!(key in transcript)) lost.push(`${file}: ${key}`);
  assert.deepEqual(lost, []);
});

test('the transcript strings hold the delivery lines and the queue words', () => {
  const strings = copy.transcriptCopy().strings;
  for (const key of ['trn.send.sending', 'trn.send.queued', 'trn.send.failed', 'trn.retry', 'trn.attach.n']) assert.equal(typeof strings[key], 'string', key);
});
