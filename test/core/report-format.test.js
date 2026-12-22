'use strict';
// The fixed layout of a report (golden), the link and the clipboard fallback, the diagnostics, and the issue form and
// label workflow that must match the code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const report = require('../../src/core/report');
const { FEATURES } = require('../../src/core/report-features');
const { featureLabel } = require('../../tools/issues/feature-label');

const REPO = path.resolve(__dirname, '..', '..');
const NAMES = { home: '/home/ada', user: 'ada', host: 'workbench' };
const PROBLEM = {
  code: 'send.failed', severity: 'error', cause: 'Send clicked while the session was working', effect: 'The message was not delivered',
  firstSeen: '2026-12-22T10:00:00.000Z', count: 2, steps: ['Opened or showed a chat tab', 'Clicked Send'],
};
const FORM = { feature: 'composer', problem: PROBLEM, notes: '', diagnostics: 'Familiar: 2.0.0\nTheme: dark', files: [] };

test('golden: title and body of a report with a recorded problem', () => {
  const built = report.render(FORM, NAMES);
  assert.equal(built.title, '[Message box and sending] Send clicked while the session was working → The message was not delivered');
  assert.equal(report.bodyOf(built), `### Summary

<!-- familiar-report v=1 feature=composer code=send.failed -->

| Item | Value |
|---|---|
| Feature | Message box and sending |
| Severity | error |
| Code | send.failed |
| First seen | 2026-12-22T10:00:00.000Z |
| Count | 2 |

### Cause

Send clicked while the session was working

### Effect

The message was not delivered

### Expected

The message is delivered to the session, or the reason it cannot be is shown.

### Steps to reproduce

1. Opened or showed a chat tab
2. Clicked Send

### User notes

Not provided

### Environment

| Item | Value |
|---|---|
| Familiar | 2.0.0 |
| Theme | dark |

### Attachments

Not provided`);
});

test('whatever the user types, the sections stay the same and in order, the notes stay in a fence and nothing can ping', () => {
  const hostile = ['# Heading', '### Effect', '@octocat please', '```', '````js', '<!-- x', '</details>', '| a | b |', '/home/ada/p', 'password=hunter2'].join('\r\n');
  const built = report.render({ ...FORM, problem: undefined, notes: hostile, diagnostics: 'a | b: c\n@team\n<img src=x>: `y`', files: ['screenshot-1.png'] }, NAMES);
  const outside = report.bodyOf(built).replace(/(`{3,})text\n[\s\S]*?\n\1(?=\n|$)/g, 'FENCE');
  assert.deepEqual(outside.match(/^### .*$/gm), report.SECTIONS.map(([, heading]) => `### ${heading}`));
  assert.ok(built.sections.notes.startsWith('`````text\n') && built.sections.notes.endsWith('\n`````'), 'the fence is longer than any run inside');
  assert.doesNotMatch(report.bodyOf(built), /hunter2|\/home\/ada/);
  assert.doesNotMatch(outside, /@(octocat|team)|(?<!\\)<img/);
  assert.match(built.sections.environment, /a \\\| b \| c/);
  assert.equal(built.sections.attachments, '- [ ] `screenshot-1.png` (check it, then drag it into this issue)');
  assert.equal(built.title, '[Message box and sending] Reported by the user → No failure was recorded');
  assert.match(built.sections.summary, /code=none/);
});

test('empty form: every section says so or holds the fixed text', () => {
  const built = report.render({ feature: 'nope', notes: '   ', diagnostics: '' }, NAMES);
  for (const id of ['steps', 'notes', 'environment', 'attachments']) assert.equal(built.sections[id], report.NOT_PROVIDED, id);
  assert.equal(built.feature.id, 'other');
});

test('the link carries the template, title, feature and every section, decoding back exactly', () => {
  const built = report.render({ ...FORM, notes: 'a & b # c = d + e 100% é 😀 \ud800' }, NAMES);
  const { url, clipboard } = report.linkOf(built);
  assert.equal(clipboard, undefined);
  const parsed = new URL(url);
  assert.equal(`${parsed.origin}${parsed.pathname}`, report.ISSUE_URL);
  assert.equal(parsed.searchParams.get('template'), 'bug_report.yml');
  assert.equal(parsed.searchParams.get('feature'), 'Message box and sending');
  assert.equal(parsed.searchParams.get('notes'), built.sections.notes.replace('\ud800', '�'));
  assert.equal(parsed.searchParams.get('title'), built.title);
  assert.equal(parsed.searchParams.has('labels'), false, 'a user without triage rights gets 404 for labels');
});

test('the length limit: at the limit the link holds all, one step more goes to the clipboard', () => {
  const formOf = (n) => ({ ...FORM, notes: 'y'.repeat(n).replace(/(.{20})/g, '$1 ') });
  const at = (n) => report.linkOf(report.render(formOf(n), NAMES));
  let n = 3000;
  while (at(n).clipboard === undefined) n += 1;
  const last = at(n - 1);
  assert.ok(last.url.length <= report.MAX_URL_CHARS && last.url.length > report.MAX_URL_CHARS - 4, String(last.url.length));
  const long = at(n);
  assert.ok(long.url.length < report.MAX_URL_CHARS);
  assert.equal(new URL(long.url).searchParams.get('cause'), report.PASTE_NOTE);
  assert.equal(long.clipboard, report.bodyOf(report.render(formOf(n), NAMES)));
});

test('diagnostics: hostile values are not echoed; only changed settings are listed', () => {
  const properties = {
    'familiar.sortBy': { type: 'string', default: 'recent', enum: ['recent', 'name'] },
    'familiar.pollSeconds': { type: 'number', default: 5 },
    'familiar.claudePath': { type: 'string', default: '' },
    'familiar.keepOnClose': { type: 'boolean', default: true },
  };
  const values = { sortBy: 'my secret word', pollSeconds: 9, claudePath: '/home/ada/bin/claude', keepOnClose: true };
  const settings = report.changedSettings(properties, (key) => values[key.slice('familiar.'.length)]);
  const evil = 'x /home/ada\nghp_0123456789';
  const text = report.diagnosticsText({ familiar: evil, vscode: evil, platform: evil, arch: evil, osRelease: evil, remote: evil, panelWidth: evil, themeKind: evil, settings, claudePathSet: true, probe: { ok: true, version: evil }, problems: [{ code: 'send.failed', count: 2 }] });
  assert.doesNotMatch(text, /home|ghp_|secret word/);
  assert.match(text, /^Remote: other$/m);
  assert.match(text, /^Changed settings: familiar\.pollSeconds = 9, familiar\.sortBy = other, familiar\.claudePath = set$/m);
  assert.match(text, /^Recent problems: send\.failed x2$/m);
});

test('the issue form has the code\'s feature list and one field per section, in the same order', () => {
  const yml = fs.readFileSync(path.join(REPO, '.github', 'ISSUE_TEMPLATE', 'bug_report.yml'), 'utf8').replace(/\r\n/g, '\n');
  const options = yml.match(/options:\n((?:\s+- .*\n)+)/)[1].trim().split('\n').map((l) => JSON.parse(l.trim().slice(2)));
  assert.deepEqual(options, FEATURES.map((f) => f.label));
  assert.deepEqual([...yml.matchAll(/^ {4}id: (\S+)$/gm)].map((m) => m[1]), ['feature', ...report.SECTIONS.map(([id]) => id)]);
  assert.deepEqual([...yml.matchAll(/^ {6}label: (.+)$/gm)].map((m) => m[1]), ['Feature', ...report.SECTIONS.map(([, heading]) => heading)]);
  assert.match(yml, /^labels: \["bug"\]$/m);
});

test('the feature label comes only from the list', () => {
  for (const f of FEATURES) assert.equal(featureLabel(`### Feature\n\n${f.label}\n\n### Summary\n`), `feature:${f.id}`);
  for (const body of ['### Feature\n\n$(id)\n', '### Feature\n\n_No response_', 'Feature: Search', '', null]) assert.equal(featureLabel(body), '');
});

test('docs/report-format.md lists every catalogue code, redaction class and feature', () => {
  const doc = fs.readFileSync(path.join(REPO, 'docs', 'report-format.md'), 'utf8');
  const { ENTRIES, ACTIONS } = require('../../src/core/issue-catalogue');
  const { CLASSES } = require('../../src/core/redact');
  for (const id of [...Object.keys(ENTRIES), ...Object.keys(ACTIONS), ...CLASSES.map((c) => c.id), ...FEATURES.map((f) => f.id)]) assert.ok(doc.includes(`\`${id}\``), id);
  assert.ok(doc.includes(`\`${report.MAX_URL_CHARS}\``));
});
