'use strict';
// The view model of the digest dialog and chip: chip states, ages, paging, the "N new" rule and the announcement rule.
const test = require('node:test');
const assert = require('node:assert/strict');
const view = require('../../src/core/digest-view');
const { COPY, pluralKey } = require('../../src/core/digest-copy');

const row = (key, extra = {}) => ({ key, kind: 'question', id: key.slice(2), text: `Q ${key}`, section: 'waiting', state: 'open', rev: 'r1', at: 1000, canSend: true, ...extra });

test('chip: waiting wins, then unseen decided, hidden at 0 and 0; bad input counts as 0', () => {
  assert.deepEqual(view.chipState({ waiting: 2, decided: 6 }), { hidden: false, kind: 'waiting', n: 2, waiting: 2, decided: 6 });
  assert.deepEqual(view.chipState({ waiting: 0, decided: 3 }), { hidden: false, kind: 'decided', n: 3, waiting: 0, decided: 3 });
  assert.equal(view.chipState({ waiting: 0, decided: 0 }).hidden, true);
  assert.equal(view.chipState(undefined).hidden, true);
  assert.equal(view.chipState({ waiting: -4, decided: 1.5 }).hidden, true);
});

test('announcement: only when the waiting count rises, never on the first value', () => {
  assert.equal(view.shouldAnnounce(undefined, 3), false);
  assert.equal(view.shouldAnnounce(0, 1), true);
  assert.equal(view.shouldAnnounce(2, 2), false);
  assert.equal(view.shouldAnnounce(3, 2), false);
});

test('age: now under 45 s, minutes, hours, days; a future time reads now; boundaries', () => {
  const at = 1_000_000_000_000;
  const parts = (ms) => view.ageParts(at, at + ms);
  assert.deepEqual(parts(0), { value: 0, unit: 'second' });
  assert.deepEqual(parts(44_999), { value: 0, unit: 'second' });
  assert.deepEqual(parts(45_000), { value: -1, unit: 'minute' });
  assert.deepEqual(parts(5 * view.MINUTE_MS), { value: -5, unit: 'minute' });
  assert.deepEqual(parts(view.HOUR_MS - 1), { value: -60, unit: 'minute' });
  assert.deepEqual(parts(3 * view.HOUR_MS), { value: -3, unit: 'hour' });
  assert.deepEqual(parts(2 * view.DAY_MS), { value: -2, unit: 'day' });
  assert.deepEqual(view.ageParts(at + 5000, at), { value: 0, unit: 'second' });
  const fmt = new Intl.RelativeTimeFormat('en', { numeric: 'auto', style: 'short' });
  assert.equal(view.formatAge(at, at, fmt), 'now');
  assert.match(view.formatAge(at, at + 3 * view.HOUR_MS, fmt), /3 hr\. ago/);
});

test('absolute time carries the UTC offset', () => {
  assert.match(view.absoluteTime(Date.UTC(2026, 11, 22, 12, 0, 0), 'en'), /GMT|UTC/);
});

test('hidden characters become chips: bidi, zero width, controls, tag characters; tab, newline, emoji and RTL letters stay text', () => {
  assert.deepEqual(view.splitHidden('plain'), [{ text: 'plain' }]);
  assert.deepEqual(view.splitHidden(''), []);
  assert.deepEqual(view.splitHidden('a\u202Eb'), [{ text: 'a' }, { hex: '202E' }, { text: 'b' }]);
  assert.deepEqual(view.splitHidden('\u200Bx\u0007'), [{ hex: '200B' }, { text: 'x' }, { hex: '0007' }]);
  assert.deepEqual(view.splitHidden('t\u{E0041}'), [{ text: 't' }, { hex: 'E0041' }]);
  assert.deepEqual(view.splitHidden('a\tb\nc'), [{ text: 'a\tb\nc' }]);
  assert.deepEqual(view.splitHidden('שלום 👍'), [{ text: 'שלום 👍' }]);
  assert.deepEqual(view.splitHidden('\u061C\u2066\u2069\uFEFF\u007F\u0085').map((p) => p.hex), ['061C', '2066', '2069', 'FEFF', '007F', '0085']);
  assert.deepEqual(view.splitHidden(undefined), []);
});

test('accessible name: one line, hidden characters spelled out, cut at 160 characters, short text untouched', () => {
  assert.equal(view.nameOf('Allow  a\nhook?'), 'Allow a hook?');
  assert.equal(view.nameOf('a\u202Eb'), 'aU+202Eb');
  assert.equal(view.nameOf('x'.repeat(160)), 'x'.repeat(160));
  assert.equal(view.nameOf('x'.repeat(161)), `${'x'.repeat(159)}…`);
  assert.equal(view.nameOf(undefined), '');
  assert.equal(view.nameOf('x'.repeat(300000)).length, 160);
});

test('long text: more than 6 lines or more than 300 characters; boundaries', () => {
  assert.equal(view.isLong(''), false);
  assert.equal(view.isLong('a\n'.repeat(5) + 'a'), false, '6 lines');
  assert.equal(view.isLong('a\n'.repeat(6) + 'a'), true, '7 lines');
  assert.equal(view.isLong('a'.repeat(300)), false);
  assert.equal(view.isLong('a'.repeat(301)), true);
  assert.equal(view.isLong(undefined), false);
});

test('draft option: the recommended safe one, else the first safe one, else none', () => {
  const o = (label, rec, safe = true) => ({ label, rec, safe });
  assert.equal(view.draftOption({ options: [o('a', false), o('b', true)] }), 1);
  assert.equal(view.draftOption({ options: [o('a', false, false), o('b', false), o('c', true, false)] }), 1);
  assert.equal(view.draftOption({ options: [o('a', true, false)] }), undefined);
  assert.equal(view.draftOption({}), undefined);
});

test('hidden characters: exactly the host\'s unsafe class, except line feed and tab; a CRLF is one line break', () => {
  const { UNSAFE_RE } = require('../../src/core/digest-schema');
  for (let code = 0; code < 0x10000; code += 1) {
    const char = String.fromCharCode(code);
    const hidden = view.splitHidden(char).some((p) => p.hex !== undefined);
    assert.equal(hidden, UNSAFE_RE.test(char) && code !== 9 && code !== 10, `U+${code.toString(16)}`);
  }
  assert.deepEqual(view.splitHidden('a\u00adb'), [{ text: 'a' }, { hex: '00AD' }, { text: 'b' }], 'soft hyphen');
  assert.deepEqual(view.splitHidden('a\r\nb'), [{ text: 'a\nb' }]);
  assert.deepEqual(view.splitHidden('a\rb').map((p) => p.hex), [undefined, '000D', undefined]);
});

test('sections keep the host order and leave out an unknown section', () => {
  const rows = [row('q:a'), row('d:1', { kind: 'decision', section: 'decided' }), row('q:b', { section: 'earlier' }), row('q:c', { section: 'nope' }), row('q:d')];
  const out = view.bySection(rows);
  assert.deepEqual(out.waiting.map((r) => r.key), ['q:a', 'q:d']);
  assert.deepEqual(out.decided.map((r) => r.key), ['d:1']);
  assert.deepEqual(out.earlier.map((r) => r.key), ['q:b']);
});

test('paging: pages of 50 drop nothing, 50 + 1 shows a more control, the last page is exact', () => {
  const rows = Array.from({ length: 120 }, (_, i) => row(`q:${i}`));
  let p = view.page(rows, view.SECTION_PAGE);
  assert.equal(p.shown.length, 50);
  assert.equal(p.more, 70);
  p = view.page(rows, view.nextLimit(100, view.SECTION_PAGE, rows.length));
  assert.equal(p.shown.length, 120);
  assert.equal(p.more, 0);
  assert.equal(view.page(rows.slice(0, 50), 50).more, 0);
  assert.equal(view.page(rows.slice(0, 51), 50).more, 1);
  assert.equal(view.page([], 50).shown.length, 0);
  const many = { options: Array.from({ length: 1000 }, (_, i) => ({ label: `o${i}` })) };
  assert.equal(view.optionsPage(many, view.OPTION_PAGE).shown.length, 12);
  assert.equal(view.optionsPage(many, 1000).more, 0);
  assert.deepEqual(view.optionsPage({}, 12), { shown: [], more: 0 });
});

test('dialog: a new key is counted, not inserted; pressing show adopts it; rows never move', () => {
  const model = new view.DialogModel();
  model.reset([row('q:b'), row('q:a')]);
  const changed = model.update([row('q:c'), row('q:b'), row('q:a')]);
  assert.deepEqual(changed, []);
  assert.equal(model.pending, 1);
  assert.deepEqual(model.shown.map((r) => r.key), ['q:b', 'q:a']);
  assert.deepEqual(model.summary(), { waiting: 3, decided: 0 });
  model.reset([row('q:c'), row('q:b'), row('q:a')]);
  assert.equal(model.pending, 0);
  assert.deepEqual(model.shown.map((r) => r.key), ['q:c', 'q:b', 'q:a']);
});

test('dialog: an answer patches the row in place and keeps its section and position', () => {
  const model = new view.DialogModel();
  model.reset([row('q:b'), row('q:a')]);
  const changed = model.update([row('q:b', { state: 'answered', section: 'earlier', answer: 'b: yes', canSend: false }), row('q:a')]);
  assert.equal(changed.length, 1);
  assert.equal(model.shown[0].state, 'answered');
  assert.equal(model.shown[0].section, 'waiting');
  assert.equal(model.pending, 0);
  assert.deepEqual(model.summary(), { waiting: 1, decided: 0 });
});

test('dialog: a newer revision freezes the shown row as superseded (no button) and counts as new', () => {
  const model = new view.DialogModel();
  model.reset([row('q:a', { options: [{ label: 'yes', rec: true, safe: true }], sends: ['a: yes'] })]);
  const changed = model.update([row('q:a', { rev: 'r2', text: 'Changed text', options: [{ label: 'other', rec: false, safe: true }], sends: ['a: other'] })]);
  assert.equal(changed.length, 1);
  assert.equal(model.shown[0].state, 'superseded');
  assert.equal(model.shown[0].frozen, true);
  assert.equal(model.shown[0].text, 'Q q:a', 'the text the user was reading stays');
  assert.equal(model.shown[0].sends[0], 'a: yes');
  assert.equal(model.pending, 1);
  const again = model.update([row('q:a', { rev: 'r2' })]);
  assert.deepEqual(again, [], 'frozen once, not on every update');
});

test('dialog: a row that leaves the host list (rewind) is frozen, not removed under the pointer', () => {
  const model = new view.DialogModel();
  model.reset([row('q:a'), row('q:b')]);
  const changed = model.update([row('q:b')]);
  assert.deepEqual(changed.map((r) => r.key), ['q:a']);
  assert.equal(model.shown.length, 2);
  assert.equal(model.shown[0].frozen, true);
});

test('dialog: an unchanged update changes nothing; a linear pass over 100,000 rows', () => {
  const rows = Array.from({ length: 100000 }, (_, i) => row(`q:${i}`));
  const model = new view.DialogModel();
  model.reset(rows);
  const start = process.hrtime.bigint();
  assert.deepEqual(model.update(rows), []);
  assert.ok(Number(process.hrtime.bigint() - start) / 1e6 < 1000);
  assert.equal(model.pending, 0);
});

test('copy: every key starts with digest. or setting., plural keys exist, the undo text is plain', () => {
  for (const key of Object.keys(COPY)) assert.match(key, /^(digest\.|setting\.answerMode$)/);
  assert.equal(COPY['digest.undo.text'], 'undo #{n}');
  assert.equal(pluralKey('digest.live', 1, 'en'), 'digest.live.one');
  assert.equal(pluralKey('digest.live', 2, 'en'), 'digest.live');
  assert.equal(pluralKey('digest.chip.waiting', 1, 'en'), 'digest.chip.waiting', 'no .one key: the plain key');
  assert.equal(pluralKey('digest.live', 0, 'en'), 'digest.live');
});

test('copy lint: no string names the terminal as the only place to answer', () => {
  for (const [key, text] of Object.entries(COPY)) assert.doesNotMatch(text, /terminal/i, key);
});
