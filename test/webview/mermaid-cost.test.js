'use strict';
// Which Mermaid sources are drawn at once and which wait for the reader's button (renderers/mermaid/cost.js). The limits come from timings in
// headless Chrome: everything drawn at once takes well under a second.
const test = require('node:test');
const assert = require('node:assert/strict');
const { drawsOnDemand } = require('../../src/webview/renderers/mermaid/cost');

const lines = (head, n, f) => [head, ...Array.from({ length: n }, (_, i) => f(i))].join('\n');
const edge = (i) => `  N${i} --> N${i + 1}`;

test('a small diagram of any type is drawn at once', () => {
  for (const source of [lines('flowchart TD', 40 - 1, edge), lines('classDiagram', 30, (i) => `  C${i} <|-- C${i + 1}`), lines('sequenceDiagram', 140, (i) => `  A->>B: ${i}`),
    lines('gantt', 100, (i) => `  Task ${i} :2026-12-01, 3d`), 'flowchart LR\n  a & b & c --> d & e & f', '', 'not a diagram']) {
    assert.equal(drawsOnDemand(source), false, source.slice(0, 60));
  }
});

test('every type with many statements waits, at the limit and one over it', () => {
  for (const head of ['flowchart TD', 'graph LR', 'classDiagram', 'stateDiagram-v2', 'erDiagram', 'mindmap', 'block-beta', 'C4Context', 'kanban', 'requirementDiagram', 'architecture-beta', 'somethingNew']) {
    assert.equal(drawsOnDemand(lines(head, 39, (i) => `  item${i}`)), false, `${head}: 40 statements`);
    assert.equal(drawsOnDemand(lines(head, 40, (i) => `  item${i}`)), true, `${head}: 41 statements`);
  }
  for (const head of ['sequenceDiagram', 'gantt', 'pie', 'journey', 'timeline', 'gitGraph', 'quadrantChart', 'sankey-beta', 'xychart-beta', 'packet-beta', 'radar-beta', 'treemap-beta']) {
    assert.equal(drawsOnDemand(lines(head, 149, (i) => `  item ${i}`)), false, `${head}: 150 statements`);
    assert.equal(drawsOnDemand(lines(head, 150, (i) => `  item ${i}`)), true, `${head}: 151 statements`);
  }
  assert.equal(drawsOnDemand(`---\ntitle: x\n---\n%% note\n${lines('sequenceDiagram', 100, (i) => `  A->>B: ${i}`)}`), false, 'the type is read after front matter and comments');
});

test('few lines with much work wait: joined statements, chains, products of groups, long lines and long sources', () => {
  assert.equal(drawsOnDemand(`flowchart TD; ${Array.from({ length: 60 }, (_, i) => `a${i}-->b${i}`).join('; ')}`), true, 'statements on one line');
  assert.equal(drawsOnDemand(`flowchart TD\n  ${Array.from({ length: 90 }, (_, i) => `n${i}`).join(' --> ')}`), true, 'one chain');
  const group = (p, n) => Array.from({ length: n }, (_, i) => `${p}${i}`).join(' & ');
  assert.equal(drawsOnDemand(`flowchart TD\n  ${group('a', 8)} --> ${group('b', 10)}`), false, '80 links');
  assert.equal(drawsOnDemand(`flowchart TD\n  ${group('a', 9)} --> ${group('b', 9)}`), true, '81 links');
  assert.equal(drawsOnDemand(`flowchart TD\n  ${group('a', 9)} --> ${group('b', 9)}`.replace(/&/g, '&amp;')), true, 'the same written as character references');
  assert.equal(drawsOnDemand(`classDiagram\n  class A["${'x'.repeat(900)}"]`), true, 'one long line');
  assert.equal(drawsOnDemand(lines('flowchart TD', 30, (i) => `  a${i}["${'word '.repeat(25)}"]`)), true, 'a long source');
  assert.equal(drawsOnDemand(lines('flowchart TD', 200, () => `  %% ${'word '.repeat(19)}`)), false, 'comments are not drawn');
});

test('the decision is linear in a hostile source', () => {
  const source = `flowchart TD\n${'&'.repeat(200000)}-->${'-'.repeat(200000)}\n${'; '.repeat(100000)}\n---\n${'\n'.repeat(100000)}`;
  const from = performance.now();
  assert.equal(drawsOnDemand(source), true);
  drawsOnDemand(`---\n${'x\n'.repeat(200000)}`);
  assert.ok(performance.now() - from < 500);
});
