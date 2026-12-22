'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { diagramTitle, viewerHtml } = require('../../src/core/diagram-viewer');
const protocol = require('../../src/core/panel-protocol');

const NONCE = 'abcdef0123456789abcdef0123456789';

test('diagramTitle: the front matter or title line, else the diagram type, else Diagram', () => {
  assert.equal(diagramTitle('sequenceDiagram\nA->>B: x'), 'Sequence diagram');
  assert.equal(diagramTitle('flowchart TD\nA-->B'), 'Flowchart');
  assert.equal(diagramTitle('graph LR\nA-->B'), 'Flowchart');
  assert.equal(diagramTitle('classDiagram\nA <|-- B'), 'Class diagram');
  assert.equal(diagramTitle('stateDiagram-v2\n[*] --> A'), 'State diagram');
  assert.equal(diagramTitle('erDiagram\nA ||--o{ B : has'), 'ER diagram');
  assert.equal(diagramTitle('---\ntitle: Login flow\n---\nflowchart TD\nA-->B'), 'Login flow');
  assert.equal(diagramTitle('%%{init: {"theme":"dark"}}%%\npie title Pets\n"a": 1'), 'Pie chart');
  assert.equal(diagramTitle('gantt\ntitle Release plan\nsection A'), 'Release plan');
  assert.equal(diagramTitle('something new\nA-->B'), 'Diagram');
  assert.equal(diagramTitle(''), 'Diagram');
  assert.equal(diagramTitle(undefined), 'Diagram');
  assert.equal(diagramTitle('---\ntitle: "Quoted"\n---\ngraph TD'), 'Quoted');
  assert.ok(diagramTitle(`---\ntitle: ${'x'.repeat(500)}\n---\ngraph TD`).length <= protocol.MAX_TITLE_CHARS);
  assert.equal(diagramTitle('x'.repeat(1e6)), 'Diagram', 'a huge first line is read only at its head');
});

test('viewerHtml: the chat page\'s policy with img-src data: and nothing wider, nonce on every script and style, no inline handler, no remote address', () => {
  const html = viewerHtml({ cspSource: 'https://x.vscode-cdn.net', nonce: NONCE, scriptUri: 'https://x.vscode-cdn.net/s.js', styleUri: 'https://x.vscode-cdn.net/s.css', copy: {} });
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  assert.equal(csp, `default-src 'none'; style-src https://x.vscode-cdn.net 'nonce-${NONCE}'; script-src 'nonce-${NONCE}'; base-uri 'none'; form-action 'none'; img-src data:`);
  for (const bad of ['unsafe', 'connect-src', 'font-src', 'frame-src', 'blob:', 'https://evil']) assert.ok(!csp.includes(bad), bad);
  for (const tag of html.match(/<(script|style)\b[^>]*>/g)) assert.match(tag, new RegExp(`nonce="${NONCE}"|src=`), tag);
  assert.equal([...html.matchAll(/<script[^>]*>/g)].every((m) => m[0].includes(`nonce="${NONCE}"`)), true);
  assert.doesNotMatch(html, /\son[a-z]+=|style="|javascript:|<img|<iframe|<link[^>]+(?!stylesheet)http:/i);
  assert.match(html, /id="dgv-copy"/);
  assert.doesNotMatch(html, /#[0-9A-Fa-f]{6}\b(?![^<]*<\/style>)/, 'a literal colour only in the token block');
});

test('viewerHtml: a nonce, webview source or address that could leave its attribute is refused; the copy cannot close its script', () => {
  const ok = { cspSource: 'https://x.vscode-cdn.net', nonce: NONCE, scriptUri: 'https://x/s.js', styleUri: 'https://x/s.css', copy: {} };
  assert.throws(() => viewerHtml({ ...ok, nonce: 'short' }));
  assert.throws(() => viewerHtml({ ...ok, cspSource: "https://x 'unsafe-inline'" }));
  assert.throws(() => viewerHtml({ ...ok, scriptUri: 'https://x/s.js" onload="x' }));
  assert.throws(() => viewerHtml({ ...ok, styleUri: 'a b' }));
  assert.throws(() => viewerHtml({ ...ok, extraStyleUris: ['x" y'] }));
  assert.throws(() => viewerHtml({ ...ok, assetBase: 'x" y' }));
  const html = viewerHtml({ ...ok, copy: { 'dgv.x': '</script><script>alert(1)</script>' }, title: '<b>"t"</b>' });
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /<title>&lt;b&gt;&quot;t&quot;&lt;\/b&gt;<\/title>/);
});
