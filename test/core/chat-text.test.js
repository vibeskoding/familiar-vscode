'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { messageOf } = require('../../src/core/chat-text');
const { E } = require('../../src/core/transcript-index');

const userText = (content) => messageOf(E.USER, { message: { role: 'user', content } }).text;

test('a prompt loses only the line breaks around it, picture marks included', () => {
  assert.equal(userText('\n\r\n  a\n\nb  \r\n\n'), '  a\n\nb  ');
  assert.equal(userText('\n\n'), '');
  assert.equal(userText('[Image #1]\nhi'), 'hi');
});

test('a long run of line breaks inside a prompt does not block', () => {
  const start = process.hrtime.bigint();
  const text = userText(`a${'\n'.repeat(40000)}b\n`);
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  assert.ok(ms < 1000, `took ${ms} ms`);
  assert.equal(text.length, 40002);
});
