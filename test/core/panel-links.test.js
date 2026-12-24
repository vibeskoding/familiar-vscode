'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { safeUrl, MAX_URL_CHARS } = require('../../src/core/panel-links');

test('safeUrl: http, https and mailto links are normalised and kept', () => {
  assert.equal(safeUrl('https://example.test/a?b=1#c'), 'https://example.test/a?b=1#c');
  assert.equal(safeUrl('http://example.test'), 'http://example.test/');
  assert.equal(safeUrl('mailto:someone@example.test'), 'mailto:someone@example.test');
  assert.equal(safeUrl('HTTPS://EXAMPLE.test/%41'), 'https://example.test/%41');
});

test('safeUrl: every other scheme is refused', () => {
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<b>', 'file:///etc/passwd', 'vscode://anthropic.claude-code/open', 'command:workbench.action.reloadWindow', 'blob:https://a.test/1', 'ftp://a.test/x', 'x-evil:1', 'ssh://a.test']) {
    assert.equal(safeUrl(bad), undefined, bad);
  }
});

test('safeUrl: credentials in a web address, a missing host, whitespace, control and bidi characters and bad types are refused', () => {
  for (const bad of ['https://bank.test@evil.test/', 'https://user:pw@evil.test/', 'https://', 'https://a.test/x y', 'https://a.test/\u0000', 'https://a.test/\u202e', 'https://a.test/\u200b', ' https://a.test', 'https://a.test/\n', '', 'relative/path', '//a.test/x', null, undefined, 5, {}]) {
    assert.equal(safeUrl(bad), undefined, JSON.stringify(bad));
  }
});

test('safeUrl: the length limit, at the boundary', () => {
  const base = 'https://a.test/';
  assert.ok(safeUrl(base + 'x'.repeat(MAX_URL_CHARS - base.length)));
  assert.equal(safeUrl(base + 'x'.repeat(MAX_URL_CHARS - base.length + 1)), undefined);
});

test('scanUrls: http and https addresses in code, without the sentence punctuation or an unopened bracket; hostile and unsafe ones are left alone', () => {
  const { scanUrls } = require('../../src/core/panel-links');
  const found = (text) => scanUrls(text).map((u) => text.slice(u.start, u.end));
  assert.deepEqual(found("see https://a.test/x_(y)). and ('http://b.test/p?q=1&r=2'), <https://c.test/>;"), ['https://a.test/x_(y)', 'http://b.test/p?q=1&r=2', 'https://c.test/']);
  assert.deepEqual(found('https://[::1]:8080/a] https://d.test/...'), ['https://[::1]:8080/a', 'https://d.test/']);
  for (const no of ['', 'http://', 'xhttps://a.test', 'ftp://a.test', 'javascript:alert(1)', 'https://user@evil.test/', 'https://a.test/\u202e']) assert.deepEqual(found(no), [], no);
  const started = Date.now();
  scanUrls(`https://a.test/${')'.repeat(200000)}`);
  scanUrls('http://'.repeat(100000));
  assert.ok(Date.now() - started < 1000, 'linear');
});
