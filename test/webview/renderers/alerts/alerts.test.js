'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createRenderer } = require('../../../../src/webview/markdown');
const copy = require('../../../../src/core/render-strings/alerts');

const render = createRenderer((key) => copy[key] || key);

test('alerts: the five types, any case, with the marker gone and the body kept', () => {
  for (const [marker, title] of [['NOTE', 'Note'], ['tip', 'Tip'], ['Important', 'Important'], ['WARNING', 'Warning'], ['CAUTION', 'Caution']]) {
    const html = render(`> [!${marker}]\n> Read **this** é.\n>\n> - one`);
    assert.match(html, new RegExp(`^<div class="alert alert-${marker.toLowerCase()}" role="note"><p class="alert-title"><svg[\\s\\S]*<span>${title}</span></p>`), marker);
    assert.ok(!html.includes('[!'), html);
    assert.match(html, /<p>Read <strong>this<\/strong> é\.<\/p>\n<ul dir="auto">/);
  }
});

test('alerts: a body that is not a paragraph, or starts with bold', () => {
  assert.match(render('> [!NOTE]\n> - a'), /<\/p>\n<ul dir="auto">/);
  assert.match(render('> [!NOTE]\n> **Bold**'), /<p><strong>Bold<\/strong><\/p>/);
});

test('alerts: every other quote stays a quote', () => {
  for (const md of ['> plain', '> [!NOTE] title on the same line', '> [!OTHER]\n> x', '> \\[!NOTE]\n> x', '> x\n> [!NOTE]', '> [!NOTE]', '[!NOTE]\nx']) {
    assert.ok(!render(md).includes('class="alert'), md);
  }
});

test('alerts: the body is untrusted like any other Markdown', () => {
  const html = render('> [!NOTE]\n> <img src=x onerror=alert(1)> ![a](https://evil.example/p.png) [l](javascript:alert(1))');
  assert.ok(!/<img|href="javascript/i.test(html), html);
});

test('alerts: nested quotes are parsed once a level, with a marker that turns out not to be an alert too', () => {
  const nest = (depth, line) => Array.from({ length: depth }, (_, i) => `${'> '.repeat(i + 1)}${line}`).join('\n');
  for (const line of ['[!NOTE]', '[!NOTE] not alone', 'x']) {
    const started = performance.now();
    render(nest(24, line));
    render(`${'> '.repeat(30)}[!TIP]`);
    assert.ok(performance.now() - started < 1000, `${line}: ${performance.now() - started} ms`);
  }
});
