'use strict';
// Tooltips of the tree rows: Markdown that is not trusted, escaped user text, one "Key: value" line per field in the hover's
// own font (no code block), empty fields left out.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createFake, installFake } = require('./fake-vscode');

/** The tooltips module bound to a fresh fake editor. */
function load() {
  const hook = installFake(createFake());
  return { tooltips: require('../../src/vscode/tooltips'), done: hook.uninstall };
}

const SID = '0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f';
const NOW = Date.UTC(2026, 11, 19, 3, 0, 0);

/** The text of a tooltip line with the fake appendText escapes undone: `&nbsp;` back to spaces, `\x` back to `x`. */
const plain = (line) => line.replace(/&nbsp;/g, ' ').replace(/\\(.)/g, '$1');

/** The field lines of a session tooltip (after the title), split on the Markdown hard breaks, as plain text. */
const fieldLines = (md) => md.value.split('\n\n').slice(1).join('\n\n').split('  \n').map(plain);

test('a session tooltip: bold title, then one "Key: value" line per field in the hover font, empty ones omitted', () => {
  const { tooltips, done } = load();
  try {
    const md = tooltips.session({
      kind: 'background', id: 'ab12cd34', sessionId: SID, name: 'Fix the login bug', cwd: '/w/repo', pid: 4242, state: 'done',
      lastActivity: NOW - 5 * 60000, firstPrompt: 'Please fix it', startedAt: NOW - 3600000,
    }, { now: NOW });
    assert.equal(md.isTrusted, false);
    assert.equal(md.supportHtml, false);
    const [head] = md.value.split('\n\n');
    assert.equal(head, '**Fix&nbsp;the&nbsp;login&nbsp;bug**');
    assert.doesNotMatch(md.value, /```|`/, 'no code block or span: the hover keeps its own font and size');
    const lines = fieldLines(md);
    assert.deepEqual(lines.map((l) => /^\*\*([^*]+):\*\* /.exec(l)[1]), ['State', 'Folder', 'Session id', 'Job id', 'Process', 'Last active', 'Started', 'Prompt']);
    assert.equal(lines[0], '**State:** Completed');
    assert.equal(lines[1], '**Folder:** /w/repo');
    assert.match(lines.find((l) => l.startsWith('**Last active:**')), /\(5m ago\)$/);
    assert.ok(lines.includes('**Process:** pid 4242'));
    assert.doesNotMatch(md.value, /Summary/, 'no summary, no row');
  } finally {
    done();
  }
});

test('a session without optional fields shows only what it has', () => {
  const { tooltips, done } = load();
  try {
    const md = tooltips.session({ sessionId: SID, name: 'Saved one' }, { now: NOW });
    const lines = fieldLines(md);
    assert.deepEqual(lines.map((l) => /^\*\*([^*]+):\*\*/.exec(l)[1]), ['State', 'Session id', 'Process']);
    assert.ok(lines.includes('**Process:** not running'));
    assert.doesNotMatch(md.value, /Folder|Started|Prompt|Job id|Last active/);
  } finally {
    done();
  }
});

test('an extra field (Window) comes last, cleaned to one line', () => {
  const { tooltips, done } = load();
  try {
    const md = tooltips.session({ sessionId: SID, name: 'x', inPanel: true }, { now: NOW, extra: [['Window', 'this\none']] });
    assert.equal(fieldLines(md).at(-1), '**Window:** this one');
  } finally {
    done();
  }
});

test('Markdown in a title, a prompt or a folder name is escaped or neutralised; nothing can open a code block or a link', () => {
  const { tooltips, done } = load();
  try {
    const md = tooltips.session({
      sessionId: SID, name: '**bold** [link](command:x) <b>', cwd: '/w/re```\n# po', firstPrompt: '```\n[x](command:evil)\n```', state: 'done',
    }, { now: NOW });
    const [head] = md.value.split('\n\n');
    assert.doesNotMatch(head, /(^|[^\\])\*\*bold/, 'the title is escaped');
    assert.match(head, /\\\*\\\*bold\\\*\\\*/);
    assert.match(head, /\\\[link\\\]\\\(command:x\\\)/);
    assert.match(head, /&lt;|\\>|<b/, 'angle brackets cannot become an element');
    assert.doesNotMatch(md.value, /(^|[^\\])`/m, 'every backtick is escaped');
    assert.doesNotMatch(md.value, /(^|[^\\])\[x\]/, 'no link can form');
    assert.ok(md.value.split('\n').every((l) => !/^#/.test(l)), 'no line becomes a heading');
    assert.ok(fieldLines(md).includes('**Folder:** /w/re``` # po'), 'the folder is one line of text');
    assert.equal(md.supportHtml, false);
  } finally {
    done();
  }
});

test('long values are cut and control characters are gone', () => {
  const { tooltips, done } = load();
  try {
    const md = tooltips.session({ sessionId: SID, name: 'x', firstPrompt: `${'y'.repeat(300)}\u202e\u001b`, summary: 'z'.repeat(500) }, { now: NOW });
    const prompt = fieldLines(md).find((l) => l.startsWith('**Prompt:**'));
    assert.ok(prompt.length <= '**Prompt:** '.length + 120, prompt.length);
    assert.doesNotMatch(md.value, /[\u202e\u001b]/);
    assert.ok(md.value.split('\n').every((l) => l.length < 200));
  } finally {
    done();
  }
});

test('a folder tooltip: bold alias or name, the real path on its own line as text, then counts per state', () => {
  const { tooltips, done } = load();
  try {
    const md = tooltips.folder({ label: 'Billing', path: '/home/u/proj', states: [['working', 2], ['needs input', 1], ['done', 3]] });
    assert.equal(md.value, '**Billing**\n\n/home/u/proj\n\n2&nbsp;working&nbsp;·&nbsp;1&nbsp;needs&nbsp;input&nbsp;·&nbsp;3&nbsp;done');
    assert.equal(md.isTrusted, false);
    assert.equal(md.supportHtml, false);
    const none = tooltips.folder({ label: 'Unknown folder', path: '', states: [] });
    assert.equal(none.value, '**Unknown&nbsp;folder**\n\nSessions&nbsp;without&nbsp;a&nbsp;folder');
    const evil = tooltips.folder({ label: '*x*', path: '/w/a`b\u202e', states: [] });
    assert.equal(evil.value, '**\\*x\\***\n\n/w/a\\`b', 'escaped text: the backtick cannot open a code span');
  } finally {
    done();
  }
});

// ---------- width and length: Familiar wraps every line itself ----------

/** The visible lines of a tooltip: Markdown breaks and paragraphs split, escapes and bold markers removed. */
const visibleLines = (md) => md.value.split(/ {2}\n|\n\n/).map((l) => plain(l).replace(/\*\*/g, ''));

test('no tooltip line is wider than 60 characters, whatever the field holds (long path, long words, a run without spaces)', () => {
  const { tooltips, done } = load();
  try {
    const md = tooltips.session({
      kind: 'background', id: 'ab12cd34', sessionId: SID, state: 'done', pid: 4242,
      name: `A title that goes on and on ${'and on '.repeat(20)}`,
      cwd: `/home/someone/${'very-long-folder-name/'.repeat(8)}project`,
      firstPrompt: 'y'.repeat(300),
      summary: `https://example.com/${'segment'.repeat(30)}?query=${'x'.repeat(80)}`,
    }, { now: NOW, extra: [['Window', 'w'.repeat(200)]] });
    const lines = visibleLines(md);
    const { text } = require('../../src/core');
    assert.ok(lines.every((l) => text.displayWidth(l) <= tooltips.WIDTH), JSON.stringify(lines.filter((l) => text.displayWidth(l) > tooltips.WIDTH)));
    assert.equal(tooltips.WIDTH, 60);
  } finally {
    done();
  }
});

test('a title takes at most two lines and a field at most three; a cut ends in an ellipsis', () => {
  const { tooltips, done } = load();
  try {
    const md = tooltips.session({ sessionId: SID, name: 'word '.repeat(60), cwd: `/${'a'.repeat(400)}`, firstPrompt: 'p'.repeat(300) }, { now: NOW });
    const [title, body] = md.value.split('\n\n');
    const titleLines = title.split('  \n');
    assert.equal(titleLines.length, 2);
    assert.ok(plain(titleLines[1]).replace(/\*\*$/, '').endsWith('…'), 'the cut title ends in an ellipsis');
    const fields = body.split(/ {2}\n(?=\*\*)/);
    const folder = fields.find((f) => f.startsWith('**Folder:**'));
    assert.ok(folder.split('  \n').length <= 3, folder);
    assert.ok(plain(folder).endsWith('…'), 'the folder was cut');
  } finally {
    done();
  }
});

test('a long path wraps after its separators, so each piece still reads as part of the path', () => {
  const { tooltips, done } = load();
  try {
    const cwd = '/home/someone/Developer/vibeskoding/familiar-vscode/.cache/test-vscode-abcdef/proj-a';
    const md = tooltips.folder({ label: 'proj-a', path: cwd, states: [] });
    const lines = md.value.split('\n\n')[1].split('  \n').map(plain);
    assert.ok(lines.length > 1);
    assert.equal(lines.join(''), cwd, 'joined again it is the whole path');
    assert.ok(lines.slice(0, -1).every((l) => /[/\-_.]$/.test(l)), JSON.stringify(lines));
  } finally {
    done();
  }
});

test('a sentence tooltip (search hit, error row, Chat Panel group) wraps too and is capped', () => {
  const { tooltips, done } = load();
  try {
    const md = tooltips.sentence(`You: ${'z'.repeat(500)}`);
    const lines = md.value.split('  \n').map(plain);
    assert.equal(lines.length, 4);
    assert.ok(lines.every((l) => Array.from(l).length <= 60));
    assert.ok(lines[3].endsWith('…'));
    assert.equal(tooltips.sentence(`e ${'r'.repeat(500)}`, { maxLines: 6 }).value.split('  \n').length, 6);
    assert.equal(tooltips.sentence('short').value, 'short');
  } finally {
    done();
  }
});

test('a wrapped line that starts with "=", "<" or "|" cannot turn into a heading, an HTML block or a table', () => {
  const { tooltips, done } = load();
  try {
    const divider = tooltips.sentence(`Assistant: here is a divider ${'='.repeat(80)}`);
    const [, second] = divider.value.split('  \n');
    assert.ok(second.startsWith('\\='), `escaped: ${second.slice(0, 10)}`);
    // 'Prompt: ' leaves 52 cells on the first line, so '<div' starts the second one.
    const html = tooltips.session({ sessionId: SID, name: 'x', firstPrompt: `${'a'.repeat(52)} <div then more text`, summary: 'still here' }, { now: NOW });
    const lines = html.value.split('  \n');
    assert.ok(lines.some((l) => l.startsWith('\\<div')), `the line is escaped: ${JSON.stringify(lines)}`);
    assert.ok(!lines.some((l) => l.startsWith('<')), 'no line starts with a bare "<"');
    assert.match(html.value, /\*\*Summary:\*\* still/, 'the fields after it are still there');
    const table = tooltips.sentence(`${'b '.repeat(29)}|---|---|`);
    assert.ok(table.value.split('  \n').slice(1).every((l) => !l.startsWith('|')));
  } finally {
    done();
  }
});
