'use strict';
// The one widening of the script rule (WebAssembly for Graphviz) and nothing more.
const test = require('node:test');
const assert = require('node:assert/strict');
const { policy } = require('../../src/core/panel-html');
const { renderCsp } = require('../../src/core/render-csp');

const NONCE = 'abcdef0123456789';
const SOURCE = 'https://x.vscode-cdn.net';

test('the chat page compiles WebAssembly and gains no other script source', () => {
  const csp = policy(SOURCE, NONCE, renderCsp());
  assert.match(csp, new RegExp(`script-src 'nonce-${NONCE}' 'wasm-unsafe-eval';`));
  assert.doesNotMatch(csp, /'unsafe-eval'|'unsafe-inline'|connect-src|worker-src/);
  assert.equal(csp.match(/script-src/g).length, 1);
});

test('script-src takes no other widening', () => {
  for (const sources of [["'unsafe-eval'"], ["'unsafe-inline'"], ["'wasm-unsafe-eval'", "'unsafe-eval'"], ["'self'"], ['data:'], [], "'wasm-unsafe-eval'"]) {
    assert.throws(() => policy(SOURCE, NONCE, { 'script-src': sources }), /cannot be widened/, JSON.stringify(sources));
  }
  assert.throws(() => policy(SOURCE, NONCE, { 'img-src': ["'wasm-unsafe-eval'"] }), /cannot be widened/);
});
