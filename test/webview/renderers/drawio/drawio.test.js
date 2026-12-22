'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const { parseXml, decodeEntities } = require('../../../../src/webview/renderers/drawio/xml');
const { pagesOf, mxfileFromPng } = require('../../../../src/webview/renderers/drawio/source');
const { drawPage } = require('../../../../src/webview/renderers/drawio/svg');
const { labelLines, wrap } = require('../../../../src/webview/renderers/drawio/labels');
const { shapeName, outline, SHAPES } = require('../../../../src/webview/renderers/drawio/shapes');
const { parseStyle } = require('../../../../src/webview/renderers/drawio/model');
const { detect } = require('../../../../src/webview/renderers/detect');
const s = require('./sample');

const svgOf = async (source, page = 0, options) => drawPage(await (await pagesOf(source))[page].load(), options).svg;

test('XML: entities, CDATA, comments, DOCTYPE; entity definitions are never expanded', () => {
  const root = parseXml('<?xml version="1.0"?><!DOCTYPE a [<!ENTITY x "boom">]><!-- c --><a k="&lt;&amp;&#65;&#x42;&x;"><![CDATA[<b>]]></a>');
  assert.equal(root.attrs.k, '<&AB&x;');
  assert.equal(root.text, '<b>');
  assert.equal(decodeEntities('&#x110000; &nope; &toString;'), '&#x110000; &nope; &toString;');
});

test('XML: broken documents throw; a deeply nested one does not overflow', () => {
  for (const bad of ['', 'text', '<a>', '<a></b>', '<a x="1>', '<a/><b/>']) assert.throws(() => parseXml(bad), /invalid XML/, JSON.stringify(bad));
  const deep = parseXml(`${'<a>'.repeat(100000)}${'</a>'.repeat(100000)}`);
  assert.equal(deep.name, 'a');
});

test('pages: plain, compressed with Unicode names, bare model, not draw.io', async () => {
  assert.deepEqual((await pagesOf(s.PAGES)).map((p) => p.name), ['Flow', 'Ünïcode 図']);
  assert.match(await svgOf(s.PAGES, 1), /retries/);
  assert.match(await svgOf(s.PLAIN), /Read database/);
  assert.match(await svgOf(s.FLOWCHART), /Read database/);
  assert.equal(await pagesOf('<html/>'), undefined);
  assert.equal(await pagesOf('<mxfile/>'), undefined);
  await assert.rejects(async () => (await pagesOf('<mxfile><diagram>!!!notbase64</diagram></mxfile>'))[0].load());
});

test('pages: an empty page and an empty model draw', async () => {
  assert.match(await svgOf('<mxfile><diagram name="e"></diagram></mxfile>'), /<svg/);
  assert.match(await svgOf('<mxGraphModel/>'), /viewBox/);
});

test('.drawio.svg and .drawio.png carry the file', async () => {
  const escaped = s.PLAIN.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  assert.match(await svgOf(`<svg xmlns="http://www.w3.org/2000/svg" content="${escaped}"/>`), /Read database/);
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length);
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, data, Buffer.alloc(4)]);
  };
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const text = Buffer.from(encodeURIComponent(s.PLAIN), 'latin1');
  for (const [type, data] of [['tEXt', Buffer.concat([Buffer.from('mxfile\0'), text])], ['zTXt', Buffer.concat([Buffer.from('mxfile\0\0'), zlib.deflateSync(text)])], ['iTXt', Buffer.concat([Buffer.from('mxfile\0\0\0\0\0'), text])]]) {
    const png = Buffer.concat([signature, chunk(type, data), chunk('IEND', Buffer.alloc(0))]);
    assert.match(await svgOf(`data:image/png;base64,${png.toString('base64')}`), /Read database/, type);
  }
  assert.equal(await mxfileFromPng(new Uint8Array(signature)), undefined);
  assert.equal(await mxfileFromPng(new Uint8Array([1, 2, 3])), undefined);
});

test('hostile content: no markup, script, handler or remote address reaches the drawing', async () => {
  const bad = s.model([
    s.vertex('a', '&lt;img src=x onerror=alert(1)&gt;&lt;script&gt;alert(2)&lt;/script&gt;Hi', 'html=1;fillColor=url(http://evil/x);strokeColor=&quot; onload=&quot;x;fontFamily=url(http://evil);', 0, 0, 80, 40),
    s.vertex('b', '&quot;/&gt;&lt;script&gt;', 'shape=image;image=http://evil/a.png;', 100, 0, 40, 40),
    s.vertex('c', '', 'shape=image;image=data:text/html,&lt;script&gt;;link=javascript:alert(1);', 200, 0, 40, 40),
  ]);
  const svg = await svgOf(bad);
  assert.doesNotMatch(svg, /<script|onerror=|onload=|http:\/\/evil|javascript:|<img|<a[\s>]|<foreignObject/i);
  assert.equal(svg.match(/<image/g), null);
  assert.match(svg, /alert\(2\)Hi/);
});

test('data: images are kept, a style-embedded data URL gets its base64 marker back', async () => {
  const svg = await svgOf(s.model([s.vertex('a', '', 'shape=image;image=data:image/png,iVBORw0KGgo=;', 0, 0, 40, 40)]));
  assert.match(svg, /href="data:image\/png;base64,iVBORw0KGgo="/);
});

test('labels: HTML lines, plain text, wrap of long and wide words', () => {
  assert.deepEqual(labelLines('<div>a</div><div><b>b</b>&nbsp;c</div>', true), ['a', 'b c']);
  assert.deepEqual(labelLines('<b>x</b>\n y ', false), ['<b>x</b>', 'y']);
  assert.deepEqual(labelLines('', true), []);
  assert.deepEqual(wrap(['aa bb cc'], 40, 12), ['aa bb', 'cc']);
  assert.ok(wrap(['x'.repeat(100)], 40, 12).length > 10);
  assert.ok(wrap(['漢'.repeat(20)], 40, 12).every((l) => [...l].length <= 3));
  assert.deepEqual(wrap(['a'], 0, 12), ['a']);
});

test('shapes: every shape draws finite paths; aliases and unknown stencils', () => {
  for (const name of Object.keys(SHAPES)) {
    const shape = outline(name, { x: 0, y: 0, width: 100, height: 60 }, {});
    assert.doesNotMatch(`${shape.d} ${shape.lines || ''}`, /NaN|undefined/, name);
    assert.doesNotMatch(outline(name, { x: 0, y: 0, width: 0, height: 0 }, {}).d, /NaN/, name);
  }
  assert.deepEqual(shapeName(parseStyle('shape=mxgraph.flowchart.decision;')), { name: 'rhombus', known: true });
  assert.equal(shapeName(parseStyle('ellipse;shape=cloud;')).name, 'cloud');
  assert.equal(shapeName(parseStyle('shape=mxgraph.aws4.lambda;')).known, false);
});

test('a stencil that is not bundled is captioned with its name', async () => {
  assert.match(await svgOf(s.CLASSES), />lambda</);
});

test('edges, waypoints, edge labels, dangling ends and cycles of parents draw without NaN', async () => {
  const geo = '<mxGeometry relative="1" as="geometry"><mxPoint x="0" y="0" as="sourcePoint"/><mxPoint x="200" y="100" as="targetPoint"/><Array as="points"><mxPoint x="50" y="90"/></Array></mxGeometry>';
  const svg = await svgOf(s.model([
    `<mxCell id="e" value="mid" style="curved=1;startArrow=diamond;" edge="1" parent="1">${geo}</mxCell>`,
    `<mxCell id="l" value="near end" style="edgeLabel;" vertex="1" connectable="0" parent="e"><mxGeometry x="0.8" y="10" relative="1" as="geometry"/></mxCell>`,
    '<mxCell id="d" edge="1" parent="1" source="nope" target="nope"><mxGeometry relative="1" as="geometry"/></mxCell>',
    '<mxCell id="x" vertex="1" parent="y"><mxGeometry width="10" height="10" as="geometry"/></mxCell><mxCell id="y" vertex="1" parent="x"><mxGeometry width="10" height="10" as="geometry"/></mxCell>',
  ]));
  assert.doesNotMatch(svg, /NaN|Infinity/);
  assert.match(svg, />near end</);
});

test('layers and collapsed containers hide their contents; UserObject labels', async () => {
  const svg = await svgOf(s.model([
    '<mxCell id="hid" parent="0" visible="0"/><mxCell id="h" value="hidden-layer" vertex="1" parent="hid"><mxGeometry width="50" height="20" as="geometry"/></mxCell>',
    s.vertex('g', 'box', 'swimlane;collapsed=1', 0, 0, 100, 30).replace('vertex="1"', 'vertex="1" collapsed="1"'),
    '<mxCell id="in" value="inside-collapsed" vertex="1" parent="g"><mxGeometry width="50" height="20" as="geometry"/></mxCell>',
    '<UserObject label="from object" id="u"><mxCell vertex="1" parent="1"><mxGeometry y="100" width="90" height="30" as="geometry"/></mxCell></UserObject>',
  ]));
  assert.match(svg, />from object</);
  assert.doesNotMatch(svg, /hidden-layer|inside-collapsed/);
});

test('a dark page inverts the paper; the drawing has a viewBox the viewer reads', async () => {
  assert.match(await svgOf(s.PLAIN, 0, { dark: true }), /filter="url\(#dark\)"/);
  assert.doesNotMatch(await svgOf(s.PLAIN), /filter=/);
});

test('a large page is drawn in linear time', async () => {
  const cells = Array.from({ length: 20000 }, (_, i) => s.vertex(`n${i}`, `n${i}`, 'rounded=1;whiteSpace=wrap;', (i % 100) * 130, Math.floor(i / 100) * 60, 120, 40));
  const t = Date.now();
  await svgOf(s.model(cells));
  assert.ok(Date.now() - t < 5000);
});

test('detection: the fence, the file name and mxfile inside xml', () => {
  assert.equal(detect({ lang: 'drawio' }).kind, 'drawio');
  assert.equal(detect({ name: 'a.drawio' }).kind, 'drawio');
  assert.equal(detect({ lang: 'xml', head: s.PAGES }).kind, 'drawio');
});
