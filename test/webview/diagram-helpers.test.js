'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { themeOf, errorLine, nodeCount, MAX_NODES, MAX_ERROR_CHARS } = require('../../src/webview/diagram');
const { languageFor, LANGUAGES, ALIASES } = require('../../src/webview/languages');

const body = (...classes) => ({ classList: { contains: (c) => classes.includes(c) } });

test('themeOf: dark and high-contrast dark use the dark theme, light and high-contrast light the default', () => {
  assert.equal(themeOf(body('vscode-dark')), 'dark');
  assert.equal(themeOf(body('vscode-high-contrast')), 'dark');
  assert.equal(themeOf(body('vscode-light')), 'default');
  assert.equal(themeOf(body('vscode-high-contrast-light')), 'default');
  assert.equal(themeOf(body()), 'default');
});

test('errorLine: the first non-empty line of the parser message, cut at 140 characters; odd input gives an empty line', () => {
  assert.equal(errorLine(new Error('\n  Parse error on line 2\nExpecting X')), 'Parse error on line 2');
  assert.equal(errorLine('plain string').length, 12);
  assert.equal(errorLine(new Error('x'.repeat(MAX_ERROR_CHARS + 20))).length, MAX_ERROR_CHARS);
  assert.equal(errorLine(undefined), '');
  assert.equal(errorLine(new Error('')), 'Error');
});

test('nodeCount: the size of the first database getter that answers (Map or object), else the number of non-empty lines; the gate is above 200', () => {
  assert.equal(nodeCount({ db: { getVertices: () => new Map([['a', 1], ['b', 2]]) } }, 'x'), 2);
  assert.equal(nodeCount({ db: { getActors: () => ({ a: 1, b: 2, c: 3 }) } }, 'x'), 3);
  assert.equal(nodeCount({ db: { getVertices: () => new Map() } }, 'graph TD\n\nA-->B\n'), 2, 'an empty answer falls back to the line count');
  assert.equal(nodeCount(undefined, 'a\nb\n\nc'), 3);
  assert.equal(MAX_NODES, 200);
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
