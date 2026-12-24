'use strict';
// Only a small plain Mermaid diagram is drawn by itself (renderers/mermaid/auto-draw.js); everything else shows its source with a
// "Draw diagram" button. No cost is predicted from the text: a source either fits the one rule or waits for the reader.
const test = require('node:test');
const assert = require('node:assert/strict');
const { drawsOnDemand } = require('../../src/webview/renderers/mermaid/auto-draw');

const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const lines = (head, n, f) => [head, ...many(n, f)].join('\n');
const manual = (source, why) => assert.equal(drawsOnDemand(source), true, why || JSON.stringify(source.slice(0, 120)));
const auto = (source, why) => assert.equal(drawsOnDemand(source), false, why || JSON.stringify(source.slice(0, 120)));
const group = (p, n) => many(n, (i) => `${p}${i}`).join(' & ');

test('a small plain diagram of any other type is drawn by itself', () => {
  for (const source of [
    'flowchart LR\n  a[Read] --> b{OK?}\n  b -->|yes| c\n  %% a comment\n  c -.-> a', 'sequenceDiagram\n  A->>B: hi\n  B-->>A: ok', 'classDiagram\n  A <|-- B\n  A : +int x',
    'stateDiagram-v2\n  [*] --> S\n  S --> [*]', 'erDiagram\n  A ||--o{ B : has', 'pie\n  "a" : 125000', 'mindmap\n  root\n    a\n    b', 'flowchart LR\n  a & b --> c & d', '',
  ]) auto(source);
});

test('at the limit drawn, one over it waiting: lines, statements, characters, the longest line, links and ampersands', () => {
  auto(lines('flowchart TD', 49, (i) => `  n${i}`), '50 lines');
  manual(lines('flowchart TD', 50, (i) => `  n${i}`), '51 lines');
  manual(`flowchart TD; ${many(50, (i) => `n${i}`).join('; ')}`, 'statements on one line');
  const sized = (chars) => {
    const body = `pie\n${many(10, (i) => `"${'x'.repeat(280)}${i}" : 1`).join('\n')}`;
    return `${body}\n${' '.repeat(chars - body.length - 1)}`;
  };
  auto(sized(3000), '3000 characters');
  manual(sized(3001), '3001 characters');
  auto(`flowchart TD\n${'x'.repeat(300)}`, 'a line of 300');
  manual(`flowchart TD\n${'x'.repeat(301)}`, 'a line of 301');
  auto(`flowchart TD\n${many(4, () => `  a${'-->a'.repeat(20)}`).join('\n')}`, '80 links');
  manual(`flowchart TD\n${many(4, () => `  a${'-->a'.repeat(20)}`).join('\n')}\n  a-->a`, '81 links');
  auto(`flowchart TD\n  ${group('a', 5)} --> ${group('b', 5)}`, '8 ampersands');
  manual(`flowchart TD\n  ${group('a', 5)} --> ${group('b', 6)}`, '9 ampersands');
});

test('a source that is not plain waits, however small', () => {
  for (const source of [
    '%%{init: {"theme": "x"}}%%\nflowchart LR\n  a-->b', 'flowchart LR\n  a-->b %%{wrap}%%', '---\ntitle: x\n---\nflowchart LR\n  a-->b', '  \n\ufeff---\ntitle: x\n---\ngraph LR',
    'flowchart LR\n  A@{ shape: rect }', 'gantt\n  A :1d', '  GANTT\n  Excludes weekends', '\u00a0gantt\n  A :1d', 'packet-beta\n0-7: "a"', '%% c\npacket\n+8: "b"', 'block-beta\n  a b', 'block\n  a',
    ...['\u2028', '\u2029', '\u0000', '\u001b', '\u007f', '\u0085', '\u000b'].map((c) => `flowchart LR\n  a["x${c}y"]`),
  ]) manual(source);
});

test('every source a review timed or slipped past a guard waits', () => {
  const bomb = ['---', 'x0: &a0 {flowchart: 1}', ...many(25, (i) => `x${i + 1}: &a${i + 1} {flowchart: *a${i}, sequence: *a${i}}`), 'config: *a25', '---', 'flowchart LR', '  a --> b'].join('\n');
  const tasks = many(200, (i) => `  T${i} :t${i}, 2026-01-01, 3000d`);
  for (const source of [
    bomb,
    // The library drops the last `;` of a line that reads like a style, which joins `@` and `{`.
    'flowchart LR\n  B["style:#"] --> A@;{ a: &x [1], label: [*x] }',
    'flowchart LR\n  B["classDef x:#"] --> A@;{ a: &x [1], label: [*x] }',
    'flowchart LR\n  a["mail@x.example"]',
    'flowchart LR\n  A@%%{wrap}%%{ a: &x [1], b: [*x] }',
    'flowchart LR\n  A@%%{a: b{ a: &x [1], b: [*x] }',
    '%%{init: {"a": "\u2028"}}%%\ngantt\n  excludes weekends',
    '%%{init: {"packet": {"bits\\u0050erRow": 1}}}%%\npacket-beta\n0-9999: "x"',
    'packet-beta\n0-\n200000: "x"',
    lines('packet-beta', 21, () => '+500: "f"'),
    ['gantt', '  excludes weekends', ...tasks].join('\n'),
    ['gantt', '  EXCLUDES weekends', ...tasks.slice(0, 10)].join('\n'),
    lines('sequenceDiagram', 299, (i) => `  A${i}->>B${i}:x`),
    ['graph LR', ...many(199, (i) => `  n${i} --> n${i + 1}`), ...many(300, (i) => `  n${i % 200} --> n${(i * 37 + 11) % 200}`)].join('\n'),
    `flowchart TD\n  ${group('a', 30)} --> ${group('b', 30)}`,
    `flowchart TD\n  ${group('a', 30).replace(/&/g, '&amp;')} --> b`,
    `flowchart TD\n  ${many(300, (i) => `n${i}`).join(' --> ')}`,
    `classDiagram\n  class A["${'word '.repeat(600)}"]`,
    lines('classDiagram', 300, (i) => `  C${i} <|-- C${i + 1}`),
    'block-beta\n  a space:100000 b',
  ]) manual(source);
});

test('any style statement waits, whatever it sets: the contents are not read', () => {
  const flow = 'flowchart LR\n  a[Read] --> b';
  for (const source of [
    `${flow}\n  style a font-size:300px`, `${flow}\n  classDef big font-size:300px\n  class a big`, `${flow}\n  classDef default FONT-SIZE : 12px`,
    `${flow}\n  linkStyle 0 font-size:300px`, `${flow}\n  style a fill:#fff,font:300px serif`, `${flow}; style a font-size:300px`,
    `${flow}\n  style a font-size/**/:300px`, `${flow}\n  style a font-size\\ :300px`, `${flow}\n  style a font-siz\\65 :300px`,
    `${flow}\n  style a f\\6f nt-size:300px`, `${flow}; classDef x f/**/ont-size:300px`, 'classDiagram\n  class A\n  style A font-size:300px',
    `${flow}\n  style a stroke-dash#97;rray:0.001,stroke-width:300px`, `${flow}\n  style a font-siz#101;:300px`,
    `${flow}\n  style a fill:#f9f,stroke-width:4px`, `${flow}\n  classDef hot stroke-dasharray: 5 5`, `${flow}\n  linkStyle 0 stroke:red`,
    `${flow}\n  STYLE a fill:red`, 'flowchart LR\n  subgraph s\n    a\n  end style a fill:red', 'C4Context\n  UpdateElementStyle(a, $bgColor="red")',
    ...['0.001 0.001', '.001', '5 0.001', '5\\,0.001', '1e-3', '0.001px', 'calc(1px / 900)', 'var(--x)', '0#46;001']
      .map((value) => `${flow}\n  classDef default stroke-width:300px,stroke-dasharray:${value}\n  class a default`),
  ]) manual(source);
});

test('"font" or an entity anywhere waits, also outside a style statement', () => {
  for (const source of [
    'flowchart LR\n  a["pick a font size"] --> b', 'flowchart LR\n  a["FontAwesome"] --> b', 'flowchart LR\n  a["x#35;y"] --> b',
    'flowchart LR\n  a["#quot;x#quot;"] --> b', 'sequenceDiagram\n  A->>B: font#45;size', 'flowchart LR\n  a --> b\n  st#121;le a fill:red',
  ]) manual(source);
  for (const source of [
    'flowchart LR\n  a["issue #12"] --> b["C:\\temp"]\n  b --> c["C# code; more"]', 'sequenceDiagram\n  A->>B: the stylesheet of the lifestyles page\n  B-->>A: ok',
  ]) auto(source);
});

test('a few tags or line breaks in labels are drawn, more wait: 10 drawn, 11 waiting', () => {
  const labelled = (mark, n) => `flowchart LR\n  a["${`x${mark}`.repeat(n)}"] --> b`;
  for (const mark of ['<br>', '<BR/>', '<br />', '<b>', '</i>', '<<br>', '\\n']) {
    auto(labelled(mark, 10), `10 of ${mark}`);
    manual(labelled(mark, 11), `11 of ${mark}`);
  }
  manual(`sequenceDiagram\n${many(11, () => '  A->>B: one<br/>two').join('\n')}`);
  auto(`flowchart TD\n${many(8, (i) => `  n${i}["Step ${i}<br/>detail"] --> n${i + 1}`).join('\n')}`, 'an ordinary two-line labelled chart');
  auto('classDiagram\n  class A {\n    <<interface>>\n  }\n  A <|-- B\n  C <--> D\n  E : List~int~ x\n  F : a < b', 'arrows are not tags, and an annotation or two is within the few');
});

test('the rule is linear in a hostile source', () => {
  const from = performance.now();
  for (const source of ['\n'.repeat(1000000), ' '.repeat(1000000), `${' \n'.repeat(1000)}${'-'.repeat(900)}`, '%%'.repeat(1000000)]) drawsOnDemand(source);
  assert.ok(performance.now() - from < 500);
});

test('many names on a few lines wait for the button, up to 400 words draw by themselves', () => {
  const { drawsOnDemand } = require('../../src/webview/renderers/mermaid/auto-draw');
  const states = (perLine) => `stateDiagram-v2\n${Array.from({ length: 10 }, (_, l) => Array.from({ length: perLine }, (_, i) => `s${l}_${i}`).join(' ')).join('\n')}`;
  require('node:assert').strictEqual(drawsOnDemand(states(20)), false);
  require('node:assert').strictEqual(drawsOnDemand(states(93)), true);
  require('node:assert').strictEqual(drawsOnDemand(`stateDiagram-v2\n${Array.from({ length: 10 }, () => Array.from({ length: 90 }, (_, i) => '!'.repeat(1 + (i % 3))).join(' ')).join('\n')}`), true);
});

test('maths in a label waits for the button, a lone price does not', () => {
  const { drawsOnDemand } = require('../../src/webview/renderers/mermaid/auto-draw');
  const assert = require('node:assert');
  assert.strictEqual(drawsOnDemand('sequenceDiagram\n  A->>B: $$\\frac{1}{2}$$'), true);
  assert.strictEqual(drawsOnDemand('flowchart TD\n  a["$<script></script>$ x $<b></b>$"]'), true);
  assert.strictEqual(drawsOnDemand('flowchart TD\n  a["cost $5"] --> b["$10"]'), false);
});

test('a character reference waits for the button', () => {
  const { drawsOnDemand } = require('../../src/webview/renderers/mermaid/auto-draw');
  const assert = require('node:assert');
  assert.strictEqual(drawsOnDemand('classDiagram\n  class A["&dollar;&dollar;x&dollar;&dollar;<b></b>"]'), true);
  assert.strictEqual(drawsOnDemand('flowchart TD\n  a["&#36;&#36;x&#x24;&#x24;"]'), true);
  assert.strictEqual(drawsOnDemand('flowchart TD\n  a["&#36&#36x&#36&#36<b></b>"]'), true);
  assert.strictEqual(drawsOnDemand('flowchart TD\n  a["this & that; then"] --> b'), false);
});
