'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isDark } = require('../../src/webview/renderers/mermaid/view');
const { errorLine, MAX_ERROR_CHARS } = require('../../src/webview/renderers/shell');
const { naturalSize } = require('../../src/webview/diagram-zoom');
const { languageFor, LANGUAGES, ALIASES } = require('../../src/webview/languages');

const body = (...classes) => ({ classList: { contains: (c) => classes.includes(c) } });

test('isDark: dark and high-contrast dark are dark, light and high-contrast light are not', () => {
  assert.equal(isDark(body('vscode-dark')), true);
  assert.equal(isDark(body('vscode-high-contrast')), true);
  assert.equal(isDark(body('vscode-light')), false);
  assert.equal(isDark(body('vscode-high-contrast-light')), false);
  assert.equal(isDark(body('vscode-high-contrast', 'vscode-high-contrast-light')), false, 'the editor gives a light contrast theme both classes');
  assert.equal(isDark(body()), false);
});

test('errorLine: the first non-empty line of the parser message, cut at 140 characters; odd input gives an empty line', () => {
  assert.equal(errorLine(new Error('\n  Parse error on line 2\nExpecting X')), 'Parse error on line 2');
  assert.equal(errorLine('plain string').length, 12);
  assert.equal(errorLine(new Error('x'.repeat(MAX_ERROR_CHARS + 20))).length, MAX_ERROR_CHARS);
  assert.equal(errorLine(undefined), '');
  assert.equal(errorLine(new Error('')), 'Error');
});

test('naturalSize: the viewBox of the drawing gives its size; no viewBox, a cut escape or a zero size give nothing', () => {
  const url = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  assert.deepEqual(naturalSize(url('<svg width="100%" viewBox="0 0 231.5 118">')), { width: 231.5, height: 118 });
  assert.deepEqual(naturalSize(url('<svg viewBox="-8, -8, 50 60">')), { width: 50, height: 60 });
  assert.equal(naturalSize(url('<svg width="10">')), undefined);
  assert.equal(naturalSize(url('<svg viewBox="0 0 0 5">')), undefined);
  assert.equal(naturalSize('data:image/svg+xml;charset=utf-8,%3Csvg%20viewBox%3D%220%200%2010%2020%22%3E').width, 10);
  assert.equal(naturalSize('data:image/svg+xml;charset=utf-8,%E0%A4%A'), undefined);
});

test('languages: every build-list entry resolves to itself, every alias to a built language, unknown words to nothing', () => {
  for (const name of LANGUAGES) assert.equal(languageFor(name), name);
  for (const [alias, target] of Object.entries(ALIASES)) assert.ok(LANGUAGES.includes(target), `${alias} -> ${target}`);
  assert.equal(languageFor('JS'), 'javascript');
  assert.equal(languageFor('c++'), 'cpp');
  assert.equal(languageFor('brainfuck'), undefined);
  assert.equal(languageFor(''), undefined);
  assert.equal(languageFor(undefined), undefined);
  assert.equal(languageFor('__proto__'), undefined);
  assert.equal(languageFor('constructor'), undefined);
});
