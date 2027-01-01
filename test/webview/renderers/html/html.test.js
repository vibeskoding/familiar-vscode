'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const detectHtml = require('../../../../src/webview/renderers/html/detect');
const { deviceFor, deviceSubject } = require('../../../../src/webview/renderers/html/frame');
const { framed } = require('../../../../src/webview/renderers/html/document');
const { normalise } = require('../../../../src/webview/renderers/detect-input');
const { unusualShape, MAX_DEPTH, MAX_ATTRIBUTES } = require('../../../../src/webview/renderers/html/shape');

const kindOf = (input) => (detectHtml(normalise(input)) || {}).kind;

test('HTML is found by its fence word, its file name, its type or its opening; other markup and prose are not', () => {
  for (const input of [{ lang: 'HTML' }, { lang: 'xhtml' }, { name: 'a/b.HTM' }, { name: 'x.xht' }, { mime: 'text/html; charset=utf-8' }, { head: '  <!DOCTYPE html>' }, { head: '<html>' }]) assert.equal(kindOf(input), 'html', JSON.stringify(input));
  for (const input of [{}, { lang: 'xml', head: '<html>' }, { lang: 'htmlx' }, { name: 'a.html.bak' }, { head: '<htmlish>' }, { head: 'see <html>' }, { head: '<svg xmlns="x">' }, { head: '' }]) assert.equal(kindOf(input), undefined, JSON.stringify(input));
});

test('a tab of 640 px or more starts at the desktop layout', () => {
  assert.deepEqual([320, 639, 640, 641].map(deviceFor), ['mobile', 'mobile', 'desktop', 'desktop']);
});

test('the framed page is fitted to the width of the tab, never enlarged, at its real layout width', () => {
  const frame = { style: {} };
  const node = { firstElementChild: frame, style: {} };
  const subject = deviceSubject(node);
  assert.equal(subject.fit({ width: 640, height: 10 }), 0.5);
  assert.equal(subject.fit({ width: 4000 }), 1);
  subject.setDevice('mobile');
  assert.equal(subject.fit({ width: 900 }), 1);
  assert.equal(subject.fit({ width: 206 }), 0.5);
  subject.paint(0.5);
  assert.deepEqual([node.style.width, frame.style.width, frame.style.height, frame.style.transform], ['206px', '412px', '200%', 'scale(0.5)']);
});

test('behind the frame\'s head and policy, what connects past a policy is renamed in the text; other markup and prose stay as they read', () => {
  const head = framed('', 'n0nce');
  assert.match(head, /^<!DOCTYPE html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-n0nce'; img-src data:; base-uri 'none'; form-action 'none'">/);
  const body = (source) => framed(source, 'n0nce').slice(head.length);
  assert.equal(body('<LINK/rel=preconnect href=u><link>'), '<meta data-was-link/rel=preconnect &#104;ref=u><meta data-was-link>');
  assert.equal(body('<iframe src=u></iframe><Frame><object data=u><embed><portal><fencedframe>'), '<x-iframe src=u></iframe><x-Frame><x-object data=u><x-embed><x-portal><x-fencedframe>');
  assert.equal(body('<a href="u"ping="v" PING = w/attributionsrc=x>'), '<a &#104;ref="u"&#112;ing="v" &#80;ING = w/&#97;ttributionsrc=x>');
  assert.equal(body('<a href="http://u">x</a><area HREF=u><a\nhref = \'//u\'><use xlink:href="u.svg#a">'), '<a &#104;ref="http://u">x</a><area &#72;REF=u><a\n&#104;ref = \'//u\'><use xlink:&#104;ref="u.svg#a">');
  assert.equal(body('<a href="data:text/html,x"><a href=u#f>'), '<a &#104;ref="data:text/html,x"><a &#104;ref=u#f>');
  for (const same of ['<linked><iframes>', '<input name="shipping" value=1>', 'Send a ping to the host, mapping=1', '&lt;link&gt; and <a data-ping="u">',
    '<a href="#top">x</a><a href = " #top">x</a><use xlink:href="#a"/><image href="data:image/png;base64,AA=="/>', 'a[href^="http"] { color: red } <a data-href="u">']) assert.equal(body(same), same);
});

test('a shape no real page has is told apart from a large or sloppy one, whatever its size', () => {
  const attributes = (n) => `<p ${Array.from({ length: n }, (_, i) => `on${i}=1`).join(' ')}>x</p>`;
  assert.equal(unusualShape(attributes(MAX_ATTRIBUTES)), undefined);
  assert.deepEqual(unusualShape(attributes(MAX_ATTRIBUTES + 1)), { reason: 'attributes', limit: MAX_ATTRIBUTES });
  assert.equal(unusualShape(Array.from({ length: MAX_ATTRIBUTES + 1 }, (_, i) => `<body a${i}>`).join('')).reason, 'attributes', 'body tags add up on one element');
  assert.equal(unusualShape('<b>'.repeat(MAX_DEPTH)), undefined);
  assert.deepEqual(unusualShape('<b>'.repeat(MAX_DEPTH + 1)), { reason: 'nested', limit: MAX_DEPTH });
  assert.equal(unusualShape('<B></i>'.repeat(MAX_DEPTH + 1)).reason, 'nested', 'an end tag of another name closes nothing');
  assert.equal(unusualShape('<div/>'.repeat(MAX_DEPTH + 1)).reason, 'nested', 'outside a drawing a slash closes nothing');
  const many = MAX_DEPTH * 3;
  for (const fine of [
    '<p>open'.repeat(many), '<ul><li>a</ul>'.repeat(many), '<div><span></div>'.repeat(many), '<br><img src=x>'.repeat(many), `<svg>${'<path/>'.repeat(many)}</svg>`,
    `<!--${'<b>'.repeat(many)}-->`, `<script>${'"<b>"'.repeat(many)}</script>`, `<style>${'<b>'.repeat(many)}</STYLE >`, `<p title="${'<b>'.repeat(many)}">`, 'x < 2 <= y '.repeat(many), '<', '',
  ]) assert.equal(unusualShape(fine), undefined, fine.slice(0, 40));
});
