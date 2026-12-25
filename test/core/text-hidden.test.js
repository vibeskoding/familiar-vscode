'use strict';
// The hidden-character class of the editable views (src/core/text.js `showHidden`, `hasHidden`, `showHiddenProse`): built from Unicode properties
// (Cc, Cf, Zl, Zp, Default_Ignorable_Code_Point), as redact.js treats ignorables. Security review 2026-12-25: the hand-written list missed
// default-ignorable characters. Chat text does not use this class.
const test = require('node:test');
const assert = require('node:assert/strict');
const text = require('../../src/core/text');

test('default-ignorable characters the old list missed are found and shown as marks', () => {
  for (const [c, mark] of [['\u3164', '<U+3164>'], ['\ufe0f', '<U+FE0F>'], ['\u206a', '<U+206A>'], ['\u{e0100}', '<U+E0100>'], ['\u200b', '<U+200B>'], ['\u2028', '<U+2028>'], ['\u0085', '<U+0085>'], ['\u202e', '<U+202E>']]) {
    assert.equal(text.hasHidden(`a${c}b`), true, mark);
    assert.equal(text.showHidden(`a${c}b`), `a${mark}b`);
  }
  assert.equal(text.hasHidden('plain ünïcode 日本語 text'), false);
  assert.equal(text.showHidden('tab\there'), 'tab<U+0009>here');
});

test('prose keeps the variation selectors of an emoji; identifiers and commands do not', () => {
  assert.equal(text.showHiddenProse('Watch out \u26a0\ufe0f'), 'Watch out \u26a0\ufe0f');
  assert.equal(text.showHiddenProse('a\u200bb\u202ec'), 'a<U+200B>b<U+202E>c');
  assert.equal(text.showHidden('\u26a0\ufe0f'), '\u26a0<U+FE0F>');
});

test('chat text keeps emoji as it did: the chat cleaner is not this class', () => {
  assert.equal(text.cleanDisplay('ok \u26a0\ufe0f'), 'ok \u26a0\ufe0f');
});
