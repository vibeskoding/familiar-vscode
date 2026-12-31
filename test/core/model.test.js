'use strict';
// Unit tests of model.js: node --test test/
const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('../../src/core/model');
const { relativeTime } = require('../../src/core/panel-history');
const path = require('path');

// Fixture folders in this platform's own form, as VS Code reports them: `/w/repo` is `/w/repo` on Linux and macOS and
// `<drive>:\w\repo` on Windows (a path without a drive is not absolute there). Fixed-form cases live in model-paths.test.js.
const P = (posix) => path.resolve(posix);

const SID = '0b3f1c52-8d4e-4a67-9c21-5e7a1d9f3b48';
const NOW = Date.UTC(2026, 11, 19, 0, 0, 0);
const MIN = 60000;
const DAY = 86400000;
const bg = (extra) => ({ kind: 'background', id: 'abc12345', sessionId: 'abc12345-u', cwd: P('/w/repo'), startedAt: NOW - 5 * MIN, ...extra });

test('stateOf covers panel, every background state, saved and broken input', () => {
  assert.equal(m.stateOf({ kind: 'interactive', inPanel: true }), 'panel');
  assert.equal(m.stateOf({ kind: 'interactive', inOtherWindow: true }), 'panel');
  assert.equal(m.stateOf(bg({ state: 'blocked', pid: 1 })), 'waiting');
  assert.equal(m.stateOf(bg({ status: 'waiting' })), 'waiting');
  assert.equal(m.stateOf(bg({ state: 'working', status: 'busy', pid: 1 })), 'working');
  assert.equal(m.stateOf(bg({ state: 'done', pid: 1 })), 'done');
  assert.equal(m.stateOf(bg({ state: 'done' })), 'done');
  assert.equal(m.stateOf(bg({ state: 'failed' })), 'stopped');
  assert.equal(m.stateOf(bg({ state: 'stopped' })), 'stopped');
  assert.equal(m.stateOf(bg({ state: 'new-thing', pid: 2 })), 'working');
  assert.equal(m.stateOf(bg({ state: 'new-thing' })), 'stopped');
  assert.equal(m.stateOf({ sessionId: 'x' }), 'saved');
  assert.equal(m.stateOf(null), 'saved');
});

test('stateOf maps only its own end states: inherited object keys fall back to saved', () => {
  for (const endState of ['done', 'waiting', 'interrupted']) assert.equal(m.stateOf({ kind: 'interactive', endState }), endState);
  assert.equal(m.stateOf({ kind: 'interactive', endState: 'failed' }), 'stopped');
  for (const endState of ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf', '', 'DONE', undefined, null, 5]) {
    assert.equal(m.stateOf({ kind: 'interactive', endState }), 'saved', String(endState));
    assert.doesNotThrow(() => m.iconNameOf({ kind: 'interactive', endState }), String(endState));
  }
});

test('keyOf and labelOf fall back in order', () => {
  assert.equal(m.keyOf({ sessionId: 's', id: 'i' }), 's');
  assert.equal(m.keyOf({ id: 'i' }), 'i');
  assert.equal(m.keyOf({ pid: 4 }), 'pid:4');
  assert.equal(m.labelOf({ name: 'n', title: 't' }), 'n');
  assert.equal(m.labelOf({ title: 't' }), 't');
  assert.equal(m.labelOf({ cwd: '/a/b' }), 'b');
  assert.equal(m.labelOf({}), 'session');
  // D1: a `cwd` of another type than string (a changed shape of Claude Code's data) must not throw.
  for (const cwd of [5, true, {}, [], ['/a/b'], null]) {
    assert.equal(m.labelOf({ name: 'n', cwd }), 'n', JSON.stringify(cwd));
    assert.equal(m.labelOf({ cwd }), 'session', JSON.stringify(cwd));
  }
});

test('firstLine and summaryOf follow the terminal agent view', () => {
  assert.equal(m.firstLine('\n **Saya** `x`\nnext'), 'Saya x');
  assert.equal(m.firstLine(undefined), '');
  assert.equal(m.firstLine('ünïcødé 名前'), 'ünïcødé 名前');
  assert.equal(m.summaryOf({ state: 'blocked', needs: 'Jawab A', detail: 'd' }), 'Jawab A');
  assert.equal(m.summaryOf({ state: 'done', detail: 'd', output: { result: 'Cleanup selesai\nx' } }), 'Cleanup selesai');
  assert.equal(m.summaryOf({ state: 'working', detail: 'build green' }), 'build green');
  assert.equal(m.summaryOf(null), '');
});

test('summaryOf shows the open question of a waiting row whatever the state file says (real files say working next to needs)', () => {
  const file = { state: 'working', needs: 'Jawab A', detail: 'd', output: { result: 'r' } };
  assert.equal(m.summaryOf(file, { waiting: true }), 'Jawab A', 'the listing says the row waits');
  assert.equal(m.summaryOf(file), 'd', 'not waiting: the detail, as before');
  assert.equal(m.summaryOf(file, { waiting: false }), 'd');
  assert.equal(m.summaryOf({ state: 'done', needs: 'Jawab A', detail: 'd', output: { result: 'r' } }, { waiting: true }), 'Jawab A', 'a waiting row asks even when the file says done');
  assert.equal(m.summaryOf({ state: 'working', detail: 'd' }, { waiting: true }), 'd', 'a waiting row without a question keeps the detail');
  assert.equal(m.summaryOf({ state: 'working', needs: '', detail: 'd' }, { waiting: true }), 'd', 'an empty question is no question');
  assert.equal(m.summaryOf({ state: 'blocked', needs: 'Jawab A', detail: 'd' }), 'Jawab A', 'the file says blocked: unchanged');
});

test('age and localStamp at their boundaries', () => {
  assert.equal(m.age(NOW - 59 * MIN, NOW), '59m');
  assert.equal(m.age(NOW - 60 * MIN, NOW), '1h');
  assert.equal(m.age(NOW - 48 * 60 * MIN, NOW), '2d');
  assert.equal(m.age(0, NOW), '');
  assert.equal(m.age(NOW + MIN, NOW), 'now');
  // The sidebar and the session picker give one age for one time.
  for (const seconds of [0, 29, 31, 59, 60, 119, 120, 3599, 3600]) assert.equal(m.age(NOW - seconds * 1000, NOW), relativeTime(NOW - seconds * 1000, NOW), `${seconds} s`);
  assert.deepEqual([59, 60].map((seconds) => m.age(NOW - seconds * 1000, NOW)), ['now', '1m']);
  const lastActive = (ms) => m.tooltipRows({ lastActivity: ms }, NOW).rows.find(([key]) => key === 'Last active')[1];
  assert.match(lastActive(NOW), /\(now\)$/);
  assert.match(lastActive(NOW - 5 * MIN), /\(5m ago\)$/);
  assert.match(m.localStamp(NOW), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} [+-]\d{2}:\d{2}$/);
});

test('recency prefers the transcript write, then the job update, then the start; busy is now', () => {
  assert.equal(m.recency({ updatedAt: 3, lastActivity: 2, startedAt: 1 }), 2);
  assert.equal(m.recency({ updatedAt: 3, startedAt: 1 }), 3);
  assert.equal(m.recency({ startedAt: 1 }), 1);
  assert.equal(m.recency({}), 0);
  assert.equal(m.lastActive({ status: 'busy', lastActivity: 1 }, NOW), NOW);
  assert.equal(m.lastActive({ state: 'working', lastActivity: 1 }, NOW), NOW);
  assert.equal(m.lastActive({ status: 'idle', lastActivity: 5 }, NOW), 5);
});

test('endStateOf classifies how a saved conversation ended: true and false cases', () => {
  const L = (...objs) => objs.map((o) => JSON.stringify(o)).join('\n');
  const a = (content, extra = {}) => ({ type: 'assistant', message: { content, stop_reason: 'end_turn' }, ...extra });
  const u = (content, extra = {}) => ({ type: 'user', message: { content }, ...extra });
  assert.equal(m.endStateOf(L(u('hai'), a([{ type: 'text', text: 'ok' }]))), 'done');
  assert.equal(m.endStateOf(L(u('hai'), a([{ type: 'text', text: 'ok' }]), { type: 'custom-title' }, { type: 'attachment' })), 'done');
  assert.equal(m.endStateOf(L(a([{ type: 'text', text: 'ok' }]), u('<command-name>/rename</command-name>'), u('x', { isMeta: true }))), 'done');
  assert.equal(m.endStateOf(L(u('hai'), a([{ type: 'tool_use', name: 'Bash' }]))), 'failed');
  assert.equal(m.endStateOf(L(a([{ type: 'tool_use', name: 'Bash' }]), u([{ type: 'tool_result' }]))), 'failed');
  assert.equal(m.endStateOf(L(a([{ type: 'text', text: 'ok' }]), u('next prompt'))), 'failed');
  assert.equal(m.endStateOf(L(u([{ type: 'text', text: '[Request interrupted by user]' }]))), 'interrupted');
  assert.equal(m.endStateOf(L(a([{ type: 'text', text: 'API Error' }], { isApiErrorMessage: true }))), 'failed');
  assert.equal(m.endStateOf(L(a([{ type: 'tool_use', name: 'AskUserQuestion' }]))), 'waiting');
  assert.equal(m.endStateOf(L(a([{ type: 'text', text: 'side' }], { isSidechain: true }))), undefined);
  assert.equal(m.endStateOf('{"cut json'), undefined);
  assert.equal(m.endStateOf(''), undefined);
  assert.equal(m.stateOf({ sessionId: 'x', endState: 'failed' }), 'stopped');
  assert.equal(m.stateOf({ sessionId: 'x', endState: 'done' }), 'done');
  assert.equal(m.stateOf({ sessionId: 'x' }), 'saved');
  assert.equal(m.stateOf({ kind: 'background', state: 'done', endState: 'failed' }), 'done');
});

test('relationOf words where a folder lies', () => {
  const f = [P('/w/repo')];
  assert.equal(m.relationOf({ cwd: P('/w/repo/x') }, f), 'inside');
  assert.equal(m.relationOf({ cwd: P('/w') }, f), 'overlap');
  assert.equal(m.relationOf({ cwd: P('/') }, f), 'overlap');
  assert.equal(m.relationOf({ cwd: P('/w/repo2') }, f), 'outside');
  assert.equal(m.relationOf({ cwd: P('/x') }, [P('/w/a'), P('/x/b')]), 'overlap');
  assert.equal(m.relationOf({ cwd: P('/w/repo2') }, []), 'inside');
});

test('sorting: natural name order by default, last active on request', () => {
  const a = { name: 'acme/finding: 20261115', lastActivity: 1 };
  const b = { name: 'acme/finding: 20261204', lastActivity: 9 };
  const c = { name: 'Aaa/tools', lastActivity: 5 };
  const d = { name: 'acme/finding: 9', lastActivity: 2 };
  assert.deepEqual([a, b, c, d].sort(m.comparator('name')).map((x) => x.name),
    ['Aaa/tools', 'acme/finding: 9', 'acme/finding: 20261115', 'acme/finding: 20261204']);
  assert.deepEqual([a, b, c, d].sort(m.comparator('lastActive')).map((x) => x.name),
    ['acme/finding: 20261204', 'Aaa/tools', 'acme/finding: 9', 'acme/finding: 20261115']);
  assert.equal(m.comparator(undefined), m.byName);
  assert.deepEqual([a, b, c, d].sort(m.comparator('nameDesc')).map((x) => x.name)[0], 'acme/finding: 20261204');
  assert.deepEqual([a, b, c, d].sort(m.comparator('timeAsc')).map((x) => x.name)[0], 'acme/finding: 20261115');
  assert.equal(m.sortKey('lastActive'), 'timeDesc');
  assert.equal(m.sortKey('name'), 'nameAsc');
  assert.equal(m.sortKey('bogus'), 'nameAsc');
  assert.equal(m.sortKey('timeAsc'), 'timeAsc');
  const st = [
    { name: 'z-done', kind: 'background', state: 'done', pid: 1 },
    { name: 'a-saved', sessionId: 's' },
    { name: 'b-wait', kind: 'background', state: 'blocked', pid: 1 },
    { name: 'a-fail', kind: 'background', state: 'failed' },
    { name: 'a-wait', kind: 'background', state: 'blocked', pid: 1 },
    { name: 'panel', kind: 'interactive', inPanel: true },
  ];
  assert.deepEqual([...st].sort(m.comparator('statusAsc')).map((x) => x.name), ['a-wait', 'b-wait', 'a-fail', 'z-done', 'a-saved', 'panel'], 'a chat-panel row sorts by its own status');
  assert.deepEqual([...st].sort(m.comparator('statusDesc')).map((x) => x.name)[0], 'panel');
});

test('the status sort: needs input, running, killed, done, idle, archived; the reverse, the menu labels, the setting and the counts say the same', () => {
  const rows = [
    { name: 'idle', sessionId: 'i' },
    { name: 'archived', sessionId: 'r', rewoundTo: SID },
    { name: 'done', kind: 'background', state: 'done', pid: 1 },
    { name: 'killed', kind: 'background', state: 'failed' },
    { name: 'running 10', kind: 'background', state: 'working', status: 'busy', pid: 1 },
    { name: 'running 9', kind: 'background', state: 'working', status: 'busy', pid: 1 },
    { name: 'needs input', kind: 'background', state: 'blocked', pid: 1 },
  ];
  const sorted = (key) => [...rows].sort(m.comparator(key)).map((x) => x.name);
  const wanted = ['needs input', 'running 9', 'running 10', 'killed', 'done', 'idle', 'archived'];
  assert.deepEqual(sorted('statusAsc'), wanted);
  assert.deepEqual(sorted('statusDesc'), [...wanted].reverse());
  assert.deepEqual(m.stateCounts(rows), [['needs input', 1], ['running', 2], ['killed', 1], ['done', 1], ['idle', 1], ['archived', 1]]);
  assert.equal(m.SORTS.statusAsc.label, 'Status: needs input → running → killed → done → idle → archived');
  assert.equal(m.SORTS.statusDesc.label, 'Status: archived → idle → done → killed → running → needs input');
  const { enum: keys, enumDescriptions } = require('../../package.json').contributes.configuration.properties['familiar.sortBy'];
  assert.equal(enumDescriptions[keys.indexOf('statusAsc')], 'Status: needs input, running, killed, done, idle, archived (then by name)');
});

test('describe and tooltip', () => {
  assert.equal(m.describe(bg({ summary: 'Cleanup selesai', updatedAt: NOW - 2 * MIN }), NOW), '· 2m');
  assert.equal(m.describe({ firstPrompt: 'hai', lastActivity: NOW - 3 * 60 * MIN }, NOW), '· 3h');
  assert.equal(m.describe({ status: 'busy', lastActivity: 1 }, NOW), '· now');
  assert.equal(m.describe({}, NOW), '');
});

test('tooltipRows: a title and aligned fields in a fixed order; empty fields are left out', () => {
  const full = m.tooltipRows(bg({
    name: 'acme/research: claude', pid: 7, inOtherWindow: true, state: 'working', startedAt: NOW - 90 * MIN, updatedAt: NOW - 2 * MIN,
    lastActivity: NOW - 5 * MIN, firstPrompt: '  Fix the login\nsecond line', summary: 'Checking the tests',
  }), NOW);
  assert.equal(full.title, 'acme/research: claude');
  assert.deepEqual(full.rows.map(([k]) => k), ['State', 'Claude Code panel', 'Folder', 'Session id', 'Job id', 'Process', 'Last active', 'Started', 'Prompt', 'Summary']);
  const by = Object.fromEntries(full.rows);
  assert.equal(by.State, 'Running', 'open in another window: the row shows its own status');
  assert.equal(by['Claude Code panel'], 'open');
  assert.equal(by.Folder, P('/w/repo'));
  assert.equal(by.Process, 'pid 7 (another VS Code window)');
  assert.match(by['Last active'], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} [+-]\d{2}:\d{2} \(now\)$/, 'working = now');
  assert.match(by.Started, /^\d{4}-\d{2}-\d{2} /);
  assert.equal(by.Prompt, 'Fix the login');
  const bare = m.tooltipRows({ sessionId: SID, name: 'x' }, NOW);
  assert.deepEqual(bare.rows, [['State', 'Idle: saved conversation'], ['Session id', SID], ['Process', 'not running']], 'no folder, job id, times, prompt or summary');
  assert.deepEqual(m.tooltipRows({}, NOW).rows.map(([k]) => k), ['State', 'Process']);
});

test('stateCounts: per state, most urgent first, absent states left out', () => {
  assert.deepEqual(m.stateCounts([]), []);
  const rows = [bg({ state: 'done' }), bg({ state: 'working' }), bg({ state: 'done' }), bg({ state: 'blocked', pid: 1 }), { sessionId: 's' }, { kind: 'interactive', inPanel: true }, bg({ state: 'failed' })];
  assert.deepEqual(m.stateCounts(rows), [['needs input', 1], ['running', 1], ['killed', 1], ['done', 2], ['idle', 2]]);
});

test('isInside and canOpenInPanel: true and false positives', () => {
  assert.equal(m.isInside(P('/w/repo/a'), [P('/w/repo')]), true);
  assert.equal(m.isInside(P('/w/repo2'), [P('/w/repo')]), false);
  assert.equal(m.isInside(undefined, [P('/w/repo')]), false);
  assert.equal(m.canOpenInPanel({ sessionId: 'u', cwd: P('/w/repo') + path.sep }, [P('/w/repo')]), true);
  assert.equal(m.canOpenInPanel({ sessionId: 'u', cwd: P('/w/repo/sub') }, [P('/w/repo')]), false);
  assert.equal(m.canOpenInPanel({ cwd: P('/w/repo') }, [P('/w/repo')]), false);
  assert.equal(m.canOpenInPanel(null, [P('/w/repo')]), false);
});

test('panelUri with and without a session', () => {
  assert.equal(m.panelUri('vscode'), 'vscode://anthropic.claude-code/open');
  assert.equal(m.panelUri('vscode', SID), `vscode://anthropic.claude-code/open?session=${SID}`);
  for (const bad of ['a b&c', '../x', SID.slice(1), `${SID}&x=1`, '', null, 42]) assert.equal(m.panelUri('vscode', bad), 'vscode://anthropic.claude-code/open', String(bad));
});

test('panelUri pre-fills a prompt: &prompt= after a session, ?prompt= without one, every special character encoded', () => {
  const base = 'vscode://anthropic.claude-code/open';
  assert.equal(m.panelUri('vscode', SID, 'Continue.'), `${base}?session=${SID}&prompt=Continue.`);
  assert.equal(m.panelUri('vscode', undefined, 'Continue.'), `${base}?prompt=Continue.`);
  assert.equal(m.panelUri('vscode', 'not a session', 'Continue.'), `${base}?prompt=Continue.`);
  const cases = ['a b', 'a&b=c', 'tag #1', '100% sure', 'say "hi" and \'bye\'', 'caf\u00e9 \u65e5\u672c\u8a9e \u{1F600}', 'a+b?c/d', '<b>&amp;</b>'];
  for (const prompt of cases) {
    const uri = m.panelUri('vscode', SID, prompt);
    assert.match(uri, /^vscode:\/\/anthropic\.claude-code\/open\?session=[0-9a-f-]+&prompt=[A-Za-z0-9._~%'!*()-]+$/, `only unreserved characters and escapes in ${prompt}`);
    const parsed = new URL(uri);
    assert.deepEqual([...parsed.searchParams.keys()], ['session', 'prompt'], `no parameter smuggled by ${prompt}`);
    assert.equal(parsed.searchParams.get('prompt'), prompt, prompt);
    assert.equal(parsed.hash, '', `no fragment from ${prompt}`);
  }
});

test('panelUri keeps a prompt on one line (whitespace runs, newlines included, become one space) and drops a blank or non-string one', () => {
  const base = `vscode://anthropic.claude-code/open?session=${SID}`;
  assert.equal(new URL(m.panelUri('vscode', SID, ' one\ntwo\r\n\r\nthree\t four  ')).searchParams.get('prompt'), 'one two three four');
  assert.doesNotMatch(m.panelUri('vscode', SID, 'a\nb'), /%0A|%0D|\n/i);
  for (const blank of ['', ' ', '\n\t\r\n', undefined, null, 42, {}, ['x']]) assert.equal(m.panelUri('vscode', SID, blank), base, String(JSON.stringify(blank)));
  assert.equal(m.panelUri('vscode', undefined, '\n'), 'vscode://anthropic.claude-code/open');
});

test('panelUri does not throw on a lone surrogate: it is replaced, the rest stays', () => {
  const uri = m.panelUri('vscode', SID, 'a\ud800b');
  assert.equal(new URL(uri).searchParams.get('prompt'), 'a\ufffdb');
});

test('backgroundForTab and dedupeBySession', () => {
  const s = bg({ name: 'n', pid: 9 });
  assert.equal(m.backgroundForTab([s], 'n', [P('/w/repo')]), s);
  assert.equal(m.backgroundForTab([s, { ...s, sessionId: 'v' }], 'n', [P('/w/repo')]), undefined);
  assert.equal(m.backgroundForTab([{ ...s, pid: undefined }], 'n', [P('/w/repo')]), undefined);
  assert.equal(m.backgroundForTab([], 'n', [P('/w/repo')]), undefined);
  const stopped = bg({ sessionId: 'u', state: 'stopped' });
  const panel = { kind: 'interactive', sessionId: 'u', pid: 3 };
  assert.deepEqual(m.dedupeBySession([stopped, panel]), [panel]);
  assert.deepEqual(m.dedupeBySession([stopped]), [stopped]);
});

test('argv builders never let text become a flag', () => {
  assert.deepEqual(m.newSessionArgs('-x', ' n '), ['--bg', '--name=n', '--', '-x']);
  assert.deepEqual(m.newSessionArgs('--dangerously-skip-permissions'), ['--bg', '--', '--dangerously-skip-permissions']);
  assert.deepEqual(m.newSessionArgs(), ['--bg'], 'no prompt: the session starts idle and waits for its first message');
  assert.deepEqual(m.newSessionArgs('', 'n'), ['--bg', '--name=n', '--', ''], 'an empty text keeps the separator (corpus empty-prompt-keeps-separator)');
  assert.deepEqual(m.newSessionArgs(undefined, undefined), ['--bg']);
  assert.deepEqual(m.moveToBackgroundArgs({ sessionId: SID, name: 'n' }), ['--resume', SID, '--bg', '--name=n']);
  assert.deepEqual(m.moveToBackgroundArgs({ sessionId: SID }, 'go'), ['--resume', SID, '--bg', '--', 'go']);
  assert.deepEqual(m.renameArgs(SID, '  acme/billing:\n ap '), ['--resume', SID, '--bg', '--', '/rename acme/billing: ap']);
  assert.deepEqual(m.renameArgs(SID, '--dangerously-skip-permissions'), ['--resume', SID, '--bg', '--', '/rename --dangerously-skip-permissions']);
});

test('argv builders pass a name that starts with a dash or holds = as one --name= element, whole, and reject ids that are not UUIDs', () => {
  assert.deepEqual(m.newSessionArgs('p', '--dangerously-skip-permissions'), ['--bg', '--name=--dangerously-skip-permissions', '--', 'p']);
  assert.deepEqual(m.newSessionArgs('p', '  -p'), ['--bg', '--name=-p', '--', 'p']);
  assert.deepEqual(m.moveToBackgroundArgs({ sessionId: SID, name: '-x=y' }), ['--resume', SID, '--bg', '--name=-x=y']);
  const long = 'x'.repeat(5000);
  assert.deepEqual(m.newSessionArgs('p', long), ['--bg', `--name=${long}`, '--', 'p']);
  assert.deepEqual(m.renameArgs(SID, long), ['--resume', SID, '--bg', '--', `/rename ${long}`]);
  for (const blank of ['', '   ', '\n', null, undefined, '\u202e\u0007']) {
    assert.deepEqual(m.newSessionArgs('p', blank), ['--bg', '--', 'p'], JSON.stringify(blank));
    assert.deepEqual(m.moveToBackgroundArgs({ sessionId: SID, name: blank }), ['--resume', SID, '--bg'], JSON.stringify(blank));
    assert.throws(() => m.renameArgs(SID, blank), /name cannot be empty/, JSON.stringify(blank));
  }
  assert.throws(() => m.renameArgs('u', ''), /session id/, 'the session id is checked before the name');
  for (const bad of ['u', '-p', '../x', `${SID} --x`, undefined]) {
    assert.throws(() => m.moveToBackgroundArgs({ sessionId: bad }), /session id/, String(bad));
    assert.throws(() => m.renameArgs(bad, 'n'), /session id/, String(bad));
  }
});

test('cleanName: one clean line, never cut', () => {
  assert.equal(m.cleanName('\n'), '');
  assert.equal(m.cleanName('a\u001b[31m\r\nb\u202ec'), 'a[31m bc');
  assert.equal(m.cleanName('x'.repeat(200)).length, 200);
  assert.equal(m.cleanName('x'.repeat(201)).length, 201);
  assert.equal(m.cleanName('x'.repeat(5000)).length, 5000);
  assert.equal(m.cleanName('😀'.repeat(150)), '😀'.repeat(150));
  assert.equal(m.cleanName('--dangerously-skip-permissions'), '--dangerously-skip-permissions');
  assert.equal(m.cleanName(null), '');
  assert.equal(m.cleanName('日本語 \u0007 テスト'), '日本語 テスト');
});

test('attachIdFrom reads the short id printed by claude --bg', () => {
  assert.equal(m.attachIdFrom('note: woke session\n  claude attach 99ee0aa8    open in this terminal'), '99ee0aa8');
  assert.equal(m.attachIdFrom('claude attach'), undefined);
  assert.equal(m.attachIdFrom(undefined), undefined);
});

test('isExtensionHost', () => {
  assert.equal(m.isExtensionHost('node\0--max-old\0--type=extensionHost\0--transformURIs'), true);
  assert.equal(m.isExtensionHost('node --type=extensionHost --x'), true);
  assert.equal(m.isExtensionHost('node --type=extensionHostX'), false);
  assert.equal(m.isExtensionHost('zsh'), false);
  assert.equal(m.isExtensionHost(undefined), false);
});

test('project dir encoding and matching: true and false positives', () => {
  const root = '/home/u/project/app/service';
  assert.equal(m.encodeProjectDir(root), '-home-u-project-app-service');
  const names = ['-home-u-project-app-service', '-home-u-project-app-service--cache-x',
    '-home-u-project-app-servicex', '-home-u-other'];
  assert.deepEqual(m.projectDirsUnder(names, root, path.posix), names.slice(0, 2));
  assert.deepEqual(m.projectDirsUnder([], root, path.posix), []);
  // The platform's own path module: the encoding of the resolved root (with its drive on Windows) and its subfolders match.
  const native = m.encodeProjectDir(P(root));
  assert.deepEqual(m.projectDirsUnder([native, `${native}--cache-x`, `${native}x`], P(root)), [native, `${native}--cache-x`]);
});

test('extractCwds and cwdForProjectDir pick the folder whose encoding matches', () => {
  const text = '{"cwd":"/w/repo"}\n{"cwd":"/w/repo/.cache/x_y"}\n{"cwd":"/w/repo"}\n{"cwd":"C:\\\\Users\\\\x"}\n{"cwd":"/cut';
  assert.deepEqual(m.extractCwds(text), ['/w/repo', '/w/repo/.cache/x_y', 'C:\\Users\\x']);
  assert.equal(m.cwdForProjectDir('-w-repo--cache-x-y', m.extractCwds(text)), '/w/repo/.cache/x_y');
  assert.equal(m.cwdForProjectDir('-w-repo', m.extractCwds(text)), '/w/repo');
  assert.equal(m.cwdForProjectDir('-w-other', m.extractCwds(text)), undefined);
  assert.deepEqual(m.extractCwds(undefined), []);
});

test('parseAgents', () => {
  assert.deepEqual(m.parseAgents('[]'), []);
  assert.throws(() => m.parseAgents('{}'), /array/);
});

test('isArchived: manual, automatic by age, unarchive window, live and off', () => {
  const old = bg({ sessionId: 'o', state: 'done', updatedAt: NOW - 20 * DAY });
  const fresh = bg({ sessionId: 'f', state: 'done', updatedAt: NOW - 2 * DAY });
  assert.equal(m.isArchived(old, {}, 14, NOW), true);
  assert.equal(m.isArchived(fresh, {}, 14, NOW), false);
  assert.equal(m.isArchived({ ...old, pid: 3 }, {}, 14, NOW), false);
  assert.equal(m.isArchived(old, {}, 0, NOW), false);
  assert.equal(m.isArchived(old, { unarchivedAt: { o: NOW - DAY } }, 14, NOW), false);
  assert.equal(m.isArchived(old, { unarchivedAt: { o: NOW - 15 * DAY } }, 14, NOW), true);
  assert.equal(m.isArchived(fresh, { archived: { f: NOW } }, 14, NOW), true);
  assert.equal(m.isArchived(bg({ sessionId: 'z', updatedAt: 0, startedAt: 0 }), {}, 14, NOW), false);
});

test('groupBackground: stored order, Ungrouped last, empty groups kept, sorted by name', () => {
  const a = bg({ sessionId: 'a', name: 'zeta', state: 'done', updatedAt: 1 });
  const b = bg({ sessionId: 'b', name: 'alpha', state: 'blocked', updatedAt: 0 });
  const c = bg({ sessionId: 'c', name: 'mid', state: 'done', updatedAt: 5 });
  const store = { groups: ['billing', 'empty'], assign: { a: 'billing', b: 'billing', c: 'gone' } };
  const out = m.groupBackground([a, b, c], store);
  assert.deepEqual(out.map((g) => g.name), ['billing', 'empty', 'Ungrouped']);
  assert.deepEqual(out[0].sessions.map((s) => s.sessionId), ['b', 'a']);
  assert.deepEqual(m.groupBackground([a, b], { groups: ['g'], assign: { a: 'g', b: 'g' } }, m.byLastActive)[0].sessions.map((s) => s.sessionId), ['a', 'b']);
  assert.deepEqual(out[2].sessions.map((s) => s.sessionId), ['c']);
  assert.deepEqual(m.groupBackground([], {}), []);
});

test('buildProjectTree nests folders, compacts empty chains, skips outside paths', () => {
  const root = P('/w/repo');
  const s1 = { sessionId: '1', title: 'b', cwd: P('/w/repo'), lastActivity: 2 };
  const s0 = { sessionId: '0', title: 'a', cwd: P('/w/repo'), lastActivity: 1 };
  const s2 = { sessionId: '2', cwd: P('/w/repo/.cache/research/x'), lastActivity: 1 };
  const s3 = { sessionId: '3', cwd: P('/w/repo/.cache/research/y'), lastActivity: 3 };
  const s4 = { sessionId: '4', cwd: P('/elsewhere') };
  const tree = m.buildProjectTree(root, [s1, s0, s2, s3, s4]);
  assert.equal(tree.name, 'repo');
  assert.deepEqual(tree.sessions.map((s) => s.sessionId), ['0', '1']);
  assert.equal(tree.folders.length, 1);
  assert.equal(tree.folders[0].name, '.cache/research');
  assert.deepEqual(tree.folders[0].folders.map((f) => f.name), ['x', 'y']);
  assert.equal(m.countSessions(tree), 4);
  assert.equal(m.countSessions(m.buildProjectTree(root, [])), 0);
});

test('buildProjectTree puts a session without a folder at the top, and sessions that share a folder share its node, in the order of the input folders', () => {
  const root = P('/w/repo');
  const many = Array.from({ length: 5 }, (_, i) => ({ sessionId: `a${i}`, cwd: P('/w/repo/a'), lastActivity: i }));
  const tree = m.buildProjectTree(root, [{ sessionId: 'n' }, ...many, { sessionId: 'b', cwd: P('/w/repo/b') }, { sessionId: 'out', cwd: P('/w/repo-other') }]);
  assert.deepEqual(tree.sessions.map((s) => s.sessionId), ['n']);
  assert.deepEqual(tree.folders.map((f) => [f.name, f.sessions.length]), [['a', 5], ['b', 1]]);
  assert.equal(m.countSessions(tree), 7);
});

test('L-2: names, summaries and tooltip values are clean single lines', () => {
  const evil = 'a\u202eb\u001b[31m\nc';
  assert.equal(m.labelOf({ name: evil }), 'ab[31m c');
  assert.equal(m.labelOf({ title: evil }), 'ab[31m c');
  assert.equal(m.labelOf({ name: '\u202e\u0007' , id: undefined, cwd: '/w/repo' }), 'repo');
  assert.equal(m.labelOf({ name: 'x'.repeat(500) }).length, 200);
  assert.equal(m.summaryOf({ state: 'blocked', needs: `Which one?${evil}` }), 'Which one?ab[31m', 'first line only');
  assert.equal(m.summaryOf({ state: 'done', output: { result: `Done\u202e${'y'.repeat(300)}` } }).length, 200);
  assert.equal(m.summaryOf({ detail: '\u001b[2J\u0007' }), '[2J');
  const tip = m.tooltipRows(bg({ name: evil, summary: `s\u202e${'z'.repeat(400)}`, firstPrompt: '\u001b[1mhello\u001b[0m\nsecond', cwd: '/w/re\u202epo' }), NOW);
  const shown = [tip.title, ...tip.rows.flat()].join('\n');
  assert.ok(!/[\u202a-\u202e\u2066-\u2069\u001b\u0007]/.test(shown), 'no control or bidi character survives');
  assert.equal(tip.title, 'ab[31m c');
  const by = Object.fromEntries(tip.rows);
  assert.equal(by.Prompt, '[1mhello[0m');
  assert.equal(by.Folder, '/w/repo');
  assert.equal(by.Summary.length, 120, 'long text is cut to 120 characters');
  assert.ok(tip.rows.every(([, v]) => !v.includes('\n')), 'one line per value');
});

test('isElsewhere: a session whose folder is not exactly an open one, and only with an id, a folder and an open folder', () => {
  const folders = [P('/w/repo'), P('/w/other')];
  assert.equal(m.isElsewhere({ sessionId: SID, cwd: P('/w/repo') }, folders), false, 'an open folder');
  assert.equal(m.isElsewhere({ sessionId: SID, cwd: P('/w/other') }, folders), false, 'the second open folder');
  assert.equal(m.isElsewhere({ sessionId: SID, cwd: P('/w/repo/src') }, folders), true, 'a subfolder of an open folder');
  assert.equal(m.isElsewhere({ sessionId: SID, cwd: P('/w') }, folders), true, 'a parent folder');
  assert.equal(m.isElsewhere({ sessionId: SID, cwd: P('/w/repo2') }, folders), true, 'same prefix, another folder');
  assert.equal(m.isElsewhere({ sessionId: SID, cwd: P('/x/y') }, folders), true);
  assert.equal(m.isElsewhere({ sessionId: SID, cwd: P('/x/y') }, []), false, 'no folder open: nothing to move into');
  assert.equal(m.isElsewhere({ cwd: P('/x/y') }, folders), false, 'no session id');
  assert.equal(m.isElsewhere({ sessionId: SID }, folders), false, 'no folder');
  assert.equal(m.isElsewhere(undefined, folders), false);
});

test('isElsewhere: Windows paths compare without case and with either separator', () => {
  const folders = ['C:\\w\\repo'];
  assert.equal(m.isElsewhere({ sessionId: SID, cwd: 'c:\\W\\REPO' }, folders, path.win32), false);
  assert.equal(m.isElsewhere({ sessionId: SID, cwd: 'C:/w/repo' }, folders, path.win32), false);
  assert.equal(m.isElsewhere({ sessionId: SID, cwd: 'C:\\w\\repo\\src' }, folders, path.win32), true);
});

test('isLiveJob and runsElsewhere: a working or blocked background job is alive with or without a pid', () => {
  assert.equal(m.isLiveJob(bg({ state: 'working' })), true);
  assert.equal(m.isLiveJob(bg({ state: 'blocked' })), true);
  for (const state of ['done', 'failed', 'stopped', 'new-thing', undefined]) assert.equal(m.isLiveJob(bg({ state })), false, String(state));
  assert.equal(m.isLiveJob({ kind: 'interactive', state: 'working' }), false, 'only a background job');
  assert.equal(m.isLiveJob(undefined), false);
  assert.equal(m.runsElsewhere(bg({ pid: 99, state: 'done' }), 10), true, 'another process id');
  assert.equal(m.runsElsewhere(bg({ pid: 10, state: 'working' }), 10), false, 'the process that just ended');
  assert.equal(m.runsElsewhere(bg({ state: 'working' }), 10), true, 'working, no pid in the listing');
  assert.equal(m.runsElsewhere(bg({ state: 'blocked' }), undefined), true);
  assert.equal(m.runsElsewhere(bg({ state: 'done' }), 10), false);
  assert.equal(m.runsElsewhere(bg({}), 10), false);
});

test('backgroundIds and movedToPanel: a background session that is now in a panel, once per listing pair', () => {
  const rows = [bg({ sessionId: 'a' }), bg({ sessionId: 'b', pid: 1 }), { kind: 'interactive', sessionId: 'c', inPanel: true }, { kind: 'background', id: 'no-session' }];
  assert.deepEqual([...m.backgroundIds(rows)].sort(), ['a', 'b']);
  assert.deepEqual(m.backgroundIds([]), new Set());
  const before = m.backgroundIds(rows);
  const now = [
    { kind: 'interactive', sessionId: 'a', inPanel: true },
    { kind: 'interactive', sessionId: 'b', inOtherWindow: true },
    { kind: 'interactive', sessionId: 'c', inPanel: true },
    { kind: 'interactive', sessionId: 'd', pid: 5 },
    bg({ sessionId: 'e' }),
  ];
  assert.deepEqual(m.movedToPanel(before, now).map((s) => s.sessionId), ['a', 'b'], 'c was never in Background; d and e are not in a panel');
  assert.deepEqual(m.movedToPanel(m.backgroundIds(now), now), [], 'the next pair has nothing to report');
  assert.deepEqual(m.movedToPanel(new Set(), now), []);
  assert.deepEqual(m.movedToPanel(before, []), []);
});

test('sameFolder: a trailing separator, sibling prefixes and Windows paths', () => {
  assert.equal(m.sameFolder(P('/w/repo'), P('/w/repo') + path.sep), true);
  assert.equal(m.sameFolder(P('/w/repo/sub'), P('/w/repo')), false);
  assert.equal(m.sameFolder(P('/w/repo'), P('/w/repo/sub')), false);
  assert.equal(m.sameFolder(P('/w/repo2'), P('/w/repo')), false, 'a sibling that shares a prefix');
  assert.equal(m.sameFolder('c:\\W\\Repo', 'C:\\w\\repo\\', path.win32), true, 'case and trailing separator on Windows');
  assert.equal(m.sameFolder('C:/w/repo', 'C:\\w\\repo', path.win32), true);
  assert.equal(m.sameFolder('D:\\w\\repo', 'C:\\w\\repo', path.win32), false);
  assert.equal(m.sameFolder(undefined, P('/w/repo')), false);
  assert.equal(m.sameFolder('rel', 'rel'), false, 'relative paths are never a folder');
});

test('isRunningJob: a process id, or a working or blocked state without one, on a background row only', () => {
  assert.equal(m.isRunningJob(bg({ pid: 5, state: 'done' })), true);
  assert.equal(m.isRunningJob(bg({ state: 'working' })), true);
  assert.equal(m.isRunningJob(bg({ state: 'blocked' })), true);
  assert.equal(m.isRunningJob(bg({ state: 'done' })), false);
  assert.equal(m.isRunningJob({ kind: 'interactive', pid: 5 }), false);
  assert.equal(m.isRunningJob(undefined), false);
});

test('isWorkingJob: only a running background row whose live state is working, whatever the panel flags say', () => {
  assert.equal(m.isWorkingJob(bg({ state: 'working' })), true);
  assert.equal(m.isWorkingJob(bg({ pid: 5, state: 'working', inPanel: true })), true, 'a row open in a panel still works');
  assert.equal(m.isWorkingJob(bg({ pid: 5, status: 'busy' })), true);
  assert.equal(m.isWorkingJob(bg({ state: 'blocked' })), false, 'waiting is not working');
  assert.equal(m.isWorkingJob(bg({ pid: 5, state: 'done' })), false);
  assert.equal(m.isWorkingJob(bg({ state: 'done' })), false);
  assert.equal(m.isWorkingJob({ kind: 'interactive', pid: 5, state: 'working' }), false, 'a saved or interactive row is not a live job');
  assert.equal(m.isWorkingJob(undefined), false);
});

test('isArchived never archives a job that is working or blocked, even without a process id', () => {
  const old = { updatedAt: NOW - 400 * DAY, startedAt: NOW - 400 * DAY };
  assert.equal(m.isArchived(bg({ ...old, state: 'done' }), {}, 14, NOW), true);
  assert.equal(m.isArchived(bg({ ...old, state: 'working' }), {}, 14, NOW), false);
  assert.equal(m.isArchived(bg({ ...old, state: 'blocked' }), {}, 14, NOW), false);
  assert.equal(m.isArchived(bg({ ...old, state: 'working', sessionId: 'x' }), { archived: { x: 1 } }, 14, NOW), true, 'a manual mark still archives');
});

test('stateWord: needs input and failed in words; other states none', () => {
  assert.equal(m.stateWord(bg({ state: 'blocked', pid: 1 })), 'needs input');
  assert.equal(m.stateWord(bg({ state: 'failed' })), 'failed');
  assert.equal(m.stateWord({ sessionId: 's', endState: 'failed' }), 'failed');
  assert.equal(m.stateWord({ sessionId: 's', endState: 'waiting' }), 'needs input');
  for (const s of [bg({ state: 'working', pid: 1 }), bg({ state: 'done' }), bg({ state: 'stopped' }), { sessionId: 's' }, { inPanel: true }]) assert.equal(m.stateWord(s), '', JSON.stringify(s));
});

test('agoWords: minutes, hours and days in words, singular at one', () => {
  assert.equal(m.agoWords(NOW - 59000, NOW), 'now');
  assert.match(m.accessibleLabel(bg({ lastActivity: NOW }), { now: NOW }), /, last active now$/);
  assert.match(m.accessibleLabel(bg({ lastActivity: NOW - MIN }), { now: NOW }), /, last active 1 minute ago$/);
  assert.equal(m.agoWords(NOW - 1 * MIN, NOW), '1 minute');
  assert.equal(m.agoWords(NOW - 5 * MIN, NOW), '5 minutes');
  assert.equal(m.agoWords(NOW - 59 * MIN, NOW), '59 minutes');
  assert.equal(m.agoWords(NOW - 60 * MIN, NOW), '1 hour');
  assert.equal(m.agoWords(NOW - 23 * 60 * MIN, NOW), '23 hours');
  assert.equal(m.agoWords(NOW - DAY, NOW), '1 day');
  assert.equal(m.agoWords(NOW - 3 * DAY, NOW), '3 days');
  assert.equal(m.agoWords(0, NOW), '');
  assert.equal(m.agoWords(undefined, NOW), '');
});

test('accessibleLabel starts with the visible label and names state, process, folder relation, sub-folder and age', () => {
  const s = bg({ name: 'Fix login bug', state: 'blocked', pid: 7, cwd: P('/x/y'), updatedAt: NOW - 5 * MIN });
  assert.equal(m.accessibleLabel(s, { folders: [P('/w/repo')], subpath: 'src/api', now: NOW }), 'Fix login bug, needs input, process running, folder not open in this window, in src/api, last active 5 minutes ago');
  assert.equal(m.accessibleLabel(bg({ name: 'A', state: 'done', cwd: P('/w/repo') }), { folders: [P('/w/repo')], now: NOW }), 'A, done, no process, last active 5 minutes ago');
  assert.match(m.accessibleLabel(bg({ name: 'B', state: 'done', cwd: P('/w') }), { folders: [P('/w/repo')], now: NOW }), /^B, done, no process, parent folder of this window's folder, last active 5 minutes ago$/);
  assert.equal(m.accessibleLabel({ sessionId: 's', name: 'C' }, { now: NOW }), 'C, idle, no process');
});

test('tooltip values longer than 120 characters end in an ellipsis and stay 120 long', () => {
  const rows = Object.fromEntries(m.tooltipRows({ sessionId: 's', name: 'x', summary: 'z'.repeat(500), firstPrompt: 'p'.repeat(121) }, NOW).rows);
  assert.equal(rows.Summary.length, 120);
  assert.ok(rows.Summary.endsWith('…'));
  assert.equal(rows.Prompt.length, 120);
  const exact = Object.fromEntries(m.tooltipRows({ sessionId: 's', name: 'x', firstPrompt: 'p'.repeat(120) }, NOW).rows);
  assert.equal(exact.Prompt, 'p'.repeat(120), 'exactly 120: unchanged');
});

test('an archive mark is cleared by use: a transcript newer than the mark (beyond the clock slack) un-archives the session', () => {
  const mark = NOW - 10 * DAY;
  const s = (lastActivity) => bg({ sessionId: 'm', lastActivity });
  const store = { archived: { m: mark } };
  assert.equal(m.isArchived(s(mark - DAY), store, 14, NOW), true, 'older than the mark');
  assert.equal(m.isArchived(s(mark + 1000), store, 14, NOW), true, 'within the 2 s slack');
  assert.equal(m.isArchived(s(mark + 2001), store, 14, NOW), false, 'used after it was archived');
  assert.equal(m.isArchived(bg({ sessionId: 'm' }), store, 14, NOW), true, 'no transcript time: the mark stands');
});

test('dedupeBySession keeps the most recent of several stopped jobs; withHiddenJobs names the hidden ones', () => {
  const a = { kind: 'background', id: 'aaaaaaaa', sessionId: 's', state: 'stopped', updatedAt: 1 };
  const b = { kind: 'background', id: 'bbbbbbbb', sessionId: 's', state: 'done', updatedAt: 5 };
  const c = { kind: 'background', id: 'cccccccc', sessionId: 's', state: 'done', updatedAt: 3 };
  const other = { kind: 'background', id: 'dddddddd', sessionId: 't', state: 'done' };
  const all = [a, b, c, other];
  const kept = m.dedupeBySession(all);
  assert.deepEqual(kept.map((r) => r.id), ['bbbbbbbb', 'dddddddd']);
  assert.deepEqual(m.withHiddenJobs(all, kept).map((r) => r.hiddenJobs), [['aaaaaaaa', 'cccccccc'], undefined]);
  assert.deepEqual(m.dedupeBySession([{ ...a, pid: 4 }, b, c]).map((r) => r.id), ['aaaaaaaa'], 'a running job hides the stopped ones');
});

test('panelChatWithLabel finds another chat open in a panel with the same title, never the session itself', () => {
  const rows = [{ sessionId: 'x', name: 'T', inPanel: true }, { sessionId: 'y', name: 'T', inOtherWindow: true }, { sessionId: 'z', name: 'T' }];
  assert.equal(m.panelChatWithLabel(rows, 'T', 'x').sessionId, 'y');
  assert.equal(m.panelChatWithLabel(rows, 'T', 'q').sessionId, 'x');
  assert.equal(m.panelChatWithLabel(rows, 'U', 'q'), undefined);
  assert.equal(m.panelChatWithLabel([rows[2]], 'T', 'q'), undefined, 'a row that is not in a panel');
});

test('isLiveJob reads state, status and waitingFor, as the list does', () => {
  for (const f of [{ state: 'working' }, { state: 'blocked' }, { status: 'busy' }, { status: 'waiting' }, { waitingFor: 'input' }]) assert.equal(m.isLiveJob(bg(f)), true, JSON.stringify(f));
  for (const f of [{ state: 'done' }, { state: 'stopped' }, { state: 'failed' }, {}]) assert.equal(m.isLiveJob(bg(f)), false, JSON.stringify(f));
});

test('isArchived treats archiveAfterDays below 0 or not a number as never; a numeric string counts as its number', () => {
  const old = bg({ sessionId: 'o', state: 'done', updatedAt: NOW - 400 * DAY });
  for (const bad of [-1, NaN, 'abc', undefined, null, 0]) assert.equal(m.isArchived(old, {}, bad, NOW), false, String(bad));
  assert.equal(m.isArchived(old, {}, '14', NOW), true);
});

test('a job working or waiting without a process id is running: it hides stopped duplicates whatever their recency', () => {
  const working = { kind: 'background', id: 'aaaaaaaa', sessionId: 's', state: 'working', updatedAt: 1 };
  const stopped = { kind: 'background', id: 'bbbbbbbb', sessionId: 's', state: 'stopped', updatedAt: 9 };
  assert.deepEqual(m.dedupeBySession([stopped, working]).map((r) => r.id), ['aaaaaaaa']);
  const waiting = { kind: 'background', id: 'cccccccc', sessionId: 's', status: 'waiting', updatedAt: 1 };
  assert.deepEqual(m.dedupeBySession([stopped, waiting]).map((r) => r.id), ['cccccccc']);
});

test('clearedArchiveMarks names the marks whose session was used after them', () => {
  const store = { archived: { a: 1000, b: 1000, c: 1000 } };
  const sessions = [{ sessionId: 'a', lastActivity: 1000 + 5000 }, { sessionId: 'b', lastActivity: 1000 }, { sessionId: 'c' }, { sessionId: 'd', lastActivity: 9e9 }];
  assert.deepEqual(m.clearedArchiveMarks(sessions, store), ['a']);
  assert.deepEqual(m.clearedArchiveMarks(sessions, {}), []);
});

test('B3: an interrupt is its own end state, never failed; ordinary prompts and API errors stay failed', () => {
  const L = (...o) => o.map((x) => JSON.stringify(x)).join('\n');
  const u = (c, extra = {}) => ({ type: 'user', message: { role: 'user', content: c }, ...extra });
  const a = (c, extra = {}) => ({ type: 'assistant', message: { role: 'assistant', content: c }, ...extra });
  const text = (t) => [{ type: 'text', text: t }];
  assert.equal(m.endStateOf(L(u(text('[Request interrupted by user]')))), 'interrupted');
  assert.equal(m.endStateOf(L(u(text('[Request interrupted by user for tool use]')))), 'interrupted');
  assert.equal(m.endStateOf(L(u('[Request interrupted by user]'))), 'interrupted', 'string content');
  assert.equal(m.endStateOf(L(u(text('  [Request interrupted by user]\n')))), 'interrupted', 'surrounding whitespace');
  assert.equal(m.endStateOf(L(a(text('ok')), u(text('[Request interrupted by user]')))), 'interrupted', 'after a finished reply');
  assert.equal(m.endStateOf(L(a([{ type: 'tool_use', name: 'Bash' }]), u([{ type: 'tool_result', content: 'x' }]), u(text('[Request interrupted by user for tool use]')))), 'interrupted');
  // false positives: text that only mentions or extends the marker is a prompt
  assert.equal(m.endStateOf(L(u(text('please explain "[Request interrupted by user]"')))), 'failed');
  assert.equal(m.endStateOf(L(u(text('[Request interrupted by user] and more')))), 'failed');
  assert.equal(m.endStateOf(L(u(text('[Request interrupted by user for tool use')))), 'failed', 'a truncated marker');
  assert.equal(m.endStateOf(L(u([...text('[Request interrupted by user]'), ...text('and a second block')]))), 'failed', 'two text blocks');
  assert.equal(m.endStateOf(L(u([{ type: 'text', text: 42 }]))), 'failed', 'non-string text');
  assert.equal(m.endStateOf(L(u([null, { type: 'tool_result', content: '[Request interrupted by user]' }]))), 'failed', 'a tool result is not the marker');
  assert.equal(m.endStateOf(L(u('next prompt'))), 'failed');
  assert.equal(m.endStateOf(L(u(null))), 'failed');
  assert.equal(m.endStateOf(L(a(text('API Error: 529'), { isApiErrorMessage: true }))), 'failed');
  assert.equal(m.endStateOf(L(a(text('[Request interrupted by user]')))), 'done', 'an assistant record is never an interrupt');
});

test('B3: interrupted and rewound across STATES, bullet, state word, labels, counts and the status sort', () => {
  const folders = [P('/w/repo')];
  const interrupted = { sessionId: 'i', cwd: P('/w/repo'), endState: 'interrupted', name: 'b-int' };
  const failed = { sessionId: 'f', cwd: P('/w/repo'), endState: 'failed', name: 'a-fail' };
  const rewound = { sessionId: 'r', cwd: P('/w/repo'), endState: 'failed', rewoundTo: SID, name: 'c-rew' };
  const saved = { sessionId: 's', cwd: P('/w/repo'), name: 'd-saved' };
  assert.equal(m.stateOf(interrupted), 'interrupted');
  assert.equal(m.stateOf(rewound), 'rewound', 'rewound wins over the old end state');
  assert.equal(m.stateOf({ ...rewound, inPanel: true }), 'panel', 'open in a panel wins');
  assert.equal(m.stateOf({ ...rewound, rewoundTo: '' }), 'stopped', 'an empty mark is no mark');
  assert.equal(m.stateOf({ kind: 'background', state: 'failed', rewoundTo: SID }), 'stopped', 'only saved conversations are rewound');
  const icon = (s) => m.iconNameOf(s, { folders });
  assert.equal(icon(interrupted), 'root-idle');
  assert.equal(icon(rewound), 'root-archived');
  assert.notEqual(icon(interrupted), icon(failed));
  assert.equal(m.stateWord(interrupted), 'interrupted');
  assert.equal(m.stateWord(rewound), 'rewound');
  assert.equal(m.stateWord(failed), 'failed');
  assert.equal(m.stateWord(saved), '');
  assert.match(m.accessibleLabel(interrupted, { folders, now: NOW }), /^b-int, idle, interrupted, no process/);
  assert.match(m.accessibleLabel(rewound, { folders, now: NOW }), /^c-rew, archived, rewound, no process/);
  assert.deepEqual(m.tooltipRows(rewound, NOW).rows[0], ['State', `Archived: rewound or forked into a newer chat (${SID.slice(0, 8)})`]);
  assert.deepEqual(m.tooltipRows(interrupted, NOW).rows[0], ['State', 'Idle: interrupted by you']);
  assert.deepEqual(m.tooltipRows(failed, NOW).rows[0], ['State', 'Killed: failed']);
  const rows = [saved, rewound, interrupted, failed];
  assert.deepEqual(m.stateCounts(rows), [['killed', 1], ['idle', 2], ['archived', 1]]);
  assert.deepEqual([...rows].sort(m.comparator('statusAsc')).map((x) => x.name), ['a-fail', 'b-int', 'd-saved', 'c-rew']);
  assert.deepEqual([...rows].sort(m.comparator('statusDesc')).map((x) => x.name), ['c-rew', 'd-saved', 'b-int', 'a-fail']);
  assert.deepEqual(Object.keys(m.STATUSES).sort(), [...m.STATUS_ORDER].sort(), 'every status has a place in the sort');
});

test('shared corpus: a field of the wrong type counts as absent, and only objects are agent rows', () => {
  const sup = { kind: 'background', sessionId: 'old', state: 'stopped', rewoundTo: 'new', continued: true };
  assert.equal(m.stateOf(sup), 'rewound');
  for (const continued of [1, 'true', 'yes', {}, []]) assert.equal(m.stateOf({ ...sup, continued }), 'stopped', JSON.stringify(continued));
  for (const rewoundTo of [5, '', null, {}, ['new']]) assert.equal(m.stateOf({ ...sup, rewoundTo }), 'stopped', JSON.stringify(rewoundTo));
  assert.deepEqual(m.parseAgents('[{"id":"a"},[],[{"id":"b"}],null,1,"x",true]'), [{ id: 'a' }]);
});

test('a blocked job whose process is gone is finished, not waiting for the user: idle, no state word, no notice (stateOf keeps the corpus value)', () => {
  const exited = { kind: 'background', sessionId: 's', state: 'blocked' };
  assert.equal(m.stateOf(exited), 'waiting');
  assert.equal(m.needsUser(exited), false);
  assert.equal(m.statusOf(exited), 'idle');
  assert.equal(m.stateWord(exited), '');
  for (const live of [{ ...exited, pid: 7 }, { ...exited, status: 'waiting' }, { ...exited, waitingFor: 'input needed' }]) {
    assert.deepEqual([m.needsUser(live), m.statusOf(live), m.stateWord(live)], [true, 'input', 'needs input'], JSON.stringify(live));
  }
});

// The CLI lists some jobs `state: working` with `status: idle` (seen on a job only renamed, never prompted): no turn runs.
test('an idle process is not working, unless a background task of the session still runs', () => {
  const idle = bg({ state: 'working', status: 'idle', pid: 4, lastActivity: NOW - 3 * DAY });
  assert.equal(m.stateOf(idle), 'done');
  assert.equal(m.statusOf(idle), 'idle', 'the CLI never said the turn is done, so no Done mark');
  assert.equal(m.isWorkingJob(idle), false);
  assert.equal(m.isLiveJob(idle), true, 'its job is not finished: guards treat it as live');
  assert.equal(m.isRunningJob(idle), true, 'its process still runs');
  assert.equal(m.lastActive(idle, NOW), NOW - 3 * DAY, 'not active now');
  assert.equal(m.isIdleWorking(idle), true);
  assert.equal(m.stateOf(bg({ status: 'idle', pid: 4 })), 'done', 'no state at all');
  assert.equal(m.stateOf(bg({ state: 'new-thing', status: 'idle', pid: 4 })), 'done');
  for (const pendingTasks of [0, -1, '2', true]) assert.equal(m.stateOf({ ...idle, pendingTasks }), 'done', String(pendingTasks));
  const busyElsewhere = { ...idle, pendingTasks: 1 };
  assert.equal(m.stateOf(busyElsewhere), 'working');
  assert.equal(m.statusOf(busyElsewhere), 'running');
  assert.equal(m.isWorkingJob(busyElsewhere), true);
  assert.equal(m.lastActive(busyElsewhere, NOW), NOW);
  assert.equal(m.isIdleWorking(busyElsewhere), false);
});

test('an idle status changes no other state', () => {
  const at = (extra) => m.stateOf(bg({ status: 'idle', pid: 4, ...extra }));
  assert.equal(at({ state: 'blocked' }), 'waiting');
  assert.equal(at({ state: 'working', waitingFor: 'dialog' }), 'waiting');
  assert.equal(at({ state: 'failed' }), 'stopped');
  assert.equal(at({ state: 'stopped' }), 'stopped');
  assert.equal(m.statusOf(bg({ state: 'done', status: 'idle', pid: 4 })), 'done');
  assert.equal(m.stateOf(bg({ state: 'working', pid: 4 })), 'working', 'no status is not idle');
  assert.equal(m.stateOf(bg({ state: 'working', status: 'busy', pid: 4 })), 'working');
  assert.equal(m.isIdleWorking(bg({ state: 'done', status: 'idle', pid: 4 })), false);
  assert.equal(m.isIdleWorking(bg({ status: 'idle', pid: 4 })), true, 'no state: not reported done, so the stop guard keeps it');
  assert.equal(m.isIdleWorking({ kind: 'interactive', status: 'idle', state: 'working', pid: 4 }), false);
});

test('an idle job the CLI never reported done is still live without a process, so Delete and Move do not treat it as finished', () => {
  for (const extra of [{ state: 'working' }, {}, { state: 'working', continued: true, rewoundTo: SID }]) {
    const row = bg({ status: 'idle', ...extra });
    assert.equal(m.isLiveJob(row), true, JSON.stringify(extra));
    assert.equal(m.isRunningJob(row), true);
    assert.equal(m.isWorkingJob(row), false, 'live is not working');
  }
  for (const state of ['done', 'failed', 'stopped']) assert.equal(m.isLiveJob(bg({ state, status: 'idle' })), false, state);
});
