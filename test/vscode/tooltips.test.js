'use strict';
// Tooltips of the tree rows: Markdown that is not trusted, escaped user text, aligned fields, empty fields left out.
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

test('a session tooltip: bold title, then an aligned block of fields, empty ones omitted', () => {
  const { tooltips, done } = load();
  try {
    const md = tooltips.session({
      kind: 'background', id: 'ab12cd34', sessionId: SID, name: 'Fix the login bug', cwd: '/w/repo', pid: 4242, state: 'done',
      lastActivity: NOW - 5 * 60000, firstPrompt: 'Please fix it', startedAt: NOW - 3600000,
    }, { now: NOW });
    assert.equal(md.isTrusted, false);
    assert.equal(md.supportHtml, false);
    const [head, block] = md.value.split('\n\n');
    assert.equal(head, '**Fix&nbsp;the&nbsp;login&nbsp;bug**');
    const lines = block.split('\n').filter((l) => l && !l.startsWith('```'));
    assert.deepEqual(lines.map((l) => l.split(/\s{2,}/)[0]), ['State', 'Folder', 'Session id', 'Job id', 'Process', 'Last active', 'Started', 'Prompt']);
    const column = lines[0].indexOf('Completed');
    assert.ok(lines.every((l) => l.length > column && l[column - 1] === ' ' && l[column] !== ' '), 'values start in one column');
    assert.match(lines.find((l) => l.startsWith('Last active')), /\(5m ago\)$/);
    assert.match(md.value, /Process {2,}pid 4242/);
    assert.doesNotMatch(md.value, /Summary/, 'no summary, no row');
  } finally {
    done();
  }
});

test('a session without optional fields shows only what it has', () => {
  const { tooltips, done } = load();
  try {
    const md = tooltips.session({ sessionId: SID, name: 'Saved one' }, { now: NOW });
    assert.deepEqual(md.value.split('\n').filter((l) => /^[A-Z]/.test(l)).map((l) => l.split(/\s{2,}/)[0]), ['State', 'Session id', 'Process']);
    assert.match(md.value, /Process {2,}not running/);
    assert.doesNotMatch(md.value, /Folder|Started|Prompt|Job id|Last active/);
  } finally {
    done();
  }
});

test('Markdown in a title, a prompt or a folder name is escaped or neutralised; a backtick cannot end the code block', () => {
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
    const fences = md.value.split('\n').filter((l) => l.startsWith('```'));
    assert.equal(fences.length, 2, 'only the block\'s own fence lines');
    assert.match(md.value, /Folder {2,}\/w\/re'''/, 'backticks become quotes inside the block');
    assert.equal(md.supportHtml, false);
  } finally {
    done();
  }
});

test('long values are cut and control characters are gone', () => {
  const { tooltips, done } = load();
  try {
    const md = tooltips.session({ sessionId: SID, name: 'x', firstPrompt: `${'y'.repeat(300)}\u202e\u001b`, summary: 'z'.repeat(500) }, { now: NOW });
    const prompt = md.value.split('\n').find((l) => l.startsWith('Prompt'));
    assert.ok(prompt.length <= 'Prompt'.length + 2 + 120 + 8, prompt.length);
    assert.doesNotMatch(md.value, /[\u202e\u001b]/);
    assert.ok(md.value.split('\n').every((l) => l.length < 200));
  } finally {
    done();
  }
});

test('a folder tooltip: bold alias or name, the real path on its own line as code, then counts per state', () => {
  const { tooltips, done } = load();
  try {
    const md = tooltips.folder({ label: 'Billing', path: '/home/u/proj', states: [['working', 2], ['needs input', 1], ['done', 3]] });
    assert.equal(md.value, '**Billing**\n\n`/home/u/proj`\n\n2&nbsp;working&nbsp;·&nbsp;1&nbsp;needs&nbsp;input&nbsp;·&nbsp;3&nbsp;done');
    assert.equal(md.isTrusted, false);
    assert.equal(md.supportHtml, false);
    const none = tooltips.folder({ label: 'Unknown folder', path: '', states: [] });
    assert.equal(none.value, '**Unknown&nbsp;folder**\n\nSessions&nbsp;without&nbsp;a&nbsp;folder');
    const evil = tooltips.folder({ label: '*x*', path: '/w/a`b\u202e', states: [] });
    assert.match(evil.value, /^\*\*\\\*x\\\*\*\*\n\n`\/w\/a'b`$/);
  } finally {
    done();
  }
});
