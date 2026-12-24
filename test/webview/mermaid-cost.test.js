'use strict';
// Which Mermaid sources are drawn at once and which wait for the reader's button (renderers/mermaid/cost.js). The limits come from timings in
// headless Chrome: everything drawn at once takes well under a second.
const test = require('node:test');
const assert = require('node:assert/strict');
const { drawsOnDemand } = require('../../src/webview/renderers/mermaid/cost');

const lines = (head, n, f) => [head, ...Array.from({ length: n }, (_, i) => f(i))].join('\n');
const edge = (i) => `  N${i} --> N${i + 1}`;

test('a small diagram of any type is drawn at once', () => {
  for (const source of [lines('flowchart TD', 40 - 1, edge), lines('classDiagram', 30, (i) => `  C${i} <|-- C${i + 1}`), lines('sequenceDiagram', 90, (i) => `  A->>B: ${i}`),
    lines('gantt', 100, (i) => `  Task ${i} :2026-12-01, 3d`), 'flowchart LR\n  a & b & c --> d & e & f', '', 'not a diagram']) {
    assert.equal(drawsOnDemand(source), false, source.slice(0, 60));
  }
});

test('every type with many statements waits, at the limit and one over it', () => {
  for (const head of ['flowchart TD', 'graph LR', 'classDiagram', 'stateDiagram-v2', 'erDiagram', 'mindmap', 'block-beta', 'C4Context', 'kanban', 'requirementDiagram', 'architecture-beta', 'somethingNew']) {
    assert.equal(drawsOnDemand(lines(head, 39, (i) => `  item${i}`)), false, `${head}: 40 statements`);
    assert.equal(drawsOnDemand(lines(head, 40, (i) => `  item${i}`)), true, `${head}: 41 statements`);
  }
  for (const head of ['gantt', 'pie', 'journey', 'timeline', 'gitGraph', 'quadrantChart', 'sankey-beta', 'xychart-beta', 'packet-beta', 'radar-beta', 'treemap-beta']) {
    assert.equal(drawsOnDemand(lines(head, 149, (i) => `  item ${i}`)), false, `${head}: 150 statements`);
    assert.equal(drawsOnDemand(lines(head, 150, (i) => `  item ${i}`)), true, `${head}: 151 statements`);
  }
  assert.equal(drawsOnDemand(`---\ntitle: x\n---\n%% note\n${lines('gantt', 100, (i) => `  T${i} :1d`)}`), false, 'the type is read after front matter and comments');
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

const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));

test('the shapes a review timed at many seconds all wait', () => {
  assert.equal(drawsOnDemand(lines('sequenceDiagram', 299, (i) => `  A${i}->>B${i}:x`)), true, '299 messages between 598 participants: 17.7 s');
  assert.equal(drawsOnDemand(lines('gantt\n  excludes weekends', 200, (i) => `  T${i} :t${i}, 2026-01-01, 3000d`)), true, '200 long tasks with excluded days: 8.3 s');
  const graph = ['graph LR', ...many(199, (i) => `  n${i} --> n${i + 1}`), ...many(300, (i) => `  n${i % 200} --> n${(i * 37 + 11) % 200}`)].join('\n');
  assert.equal(drawsOnDemand(graph), true, 'a chain with cross links: up to 40 s');
});

test('a sequence diagram with many participants waits sooner than one with few; a gantt with excluded days by the days it covers; a packet by its bits', () => {
  assert.equal(drawsOnDemand(lines('sequenceDiagram', 99, (i) => `  A${i}->>B${i}:x`)), false);
  assert.equal(drawsOnDemand(lines('sequenceDiagram', 100, (i) => `  A${i}->>B${i}:x`)), true);
  const gantt = (tasks, length, head = 'gantt\n  dateFormat YYYY-MM-DD\n  excludes weekends') => lines(head, tasks, (i) => `  T${i} :t${i}, 2026-01-01, ${length}`);
  assert.equal(drawsOnDemand(gantt(10, '1000d')), false, '10000 days');
  assert.equal(drawsOnDemand(gantt(10, '1001d')), true);
  assert.equal(drawsOnDemand(gantt(3, '600w')), true, 'weeks');
  assert.equal(drawsOnDemand(gantt(3, '12y')), true, 'years');
  assert.equal(drawsOnDemand(gantt(5, '2036-01-01')), true, 'an end date: the days between');
  assert.equal(drawsOnDemand(gantt(10, '3000d', 'gantt\n  dateFormat YYYY-MM-DD')), false, 'no excluded days: the length costs nothing');
  assert.equal(drawsOnDemand(gantt(2, '1600d', 'gantt\n  tickInterval 1day')), true, 'a tick per day over years');
  assert.equal(drawsOnDemand(gantt(1, '30d', 'gantt\n  tickInterval 1week')), false);
  assert.equal(drawsOnDemand('packet-beta\n0-9999: "x"'), false);
  assert.equal(drawsOnDemand('packet-beta\n0-200000: "x"'), true);
});

test('a packet is measured by the bits of all its fields together', () => {
  assert.equal(drawsOnDemand(lines('packet-beta', 20, () => '+500: "f"')), false, '10000 bits');
  assert.equal(drawsOnDemand(lines('packet-beta', 21, () => '+500: "f"')), true);
  assert.equal(drawsOnDemand(`packet-beta\n0-9000: "a"\n+1001: "b"`), true, 'a range and then more');
  assert.equal(drawsOnDemand('packet-beta\n0-15: "port 80000"'), false, 'a number in a label is not a bit');
  assert.equal(drawsOnDemand('%%{init: {"packet": {"bitsPerRow": 1}}}%%\npacket-beta\n0-9999: "x"'), true, 'a row for every bit');
});

test('the words of a gantt chart count however they are written, and a source that cannot be read surely waits', () => {
  const tasks = Array.from({ length: 10 }, (_, i) => `  T${i} :t${i}, 2026-01-01, 3000d`);
  for (const head of ['Excludes weekends', 'EXCLUDES WEEKENDS', 'TickInterval 1day', 'DateFormat DD-MM-YYYY\n  excludes weekends']) {
    assert.equal(drawsOnDemand(['gantt', `  ${head}`, ...tasks].join('\n')), true, head);
  }
  const excludes = ['gantt', '  excludes weekends', ...tasks].join('\n');
  assert.equal(drawsOnDemand(`%%{init: {"theme": "x"}}%% ${excludes}`), true, 'a directive on the line of the type');
  assert.equal(drawsOnDemand(`%%{init:\n{"theme": "x"}\n}%%\n${excludes}`), true, 'a directive over several lines');
  assert.equal(drawsOnDemand('%%{init: {"theme": "x"}}%%\nflowchart LR\n  a-->b'), false, 'a plain directive changes nothing');
  assert.equal(drawsOnDemand('%%{wrap}%%\nsequenceDiagram\n  A->>B: x'), false);
  for (const odd of ['%%{a: b gantt\nflowchart LR\n  a-->b', '%%{a: b }%%\nflowchart LR\n  a-->b', '%%{init: {"gantt": {"tickInterval": "1day"}}}%%\ngantt\n  T :2026-01-01, 30d']) {
    assert.equal(drawsOnDemand(odd), true, odd);
  }
  const from = performance.now();
  drawsOnDemand(`${'%%{wrap}%%'.repeat(50000)}\npacket-beta\n${'"'.repeat(100001)}`);
  drawsOnDemand('%%{a: {'.repeat(50000));
  assert.ok(performance.now() - from < 500, 'linear');
});
