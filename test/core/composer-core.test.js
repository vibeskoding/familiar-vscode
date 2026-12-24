'use strict';
// The composer's data modules: protocol schemas and the saved draft, the command menu, the footer payload, @ mention ranking,
// attachments, the markup and the icons. No `vscode`, no files outside .cache.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const { tempDir, cleanup } = require('./helpers');
const protocol = require('../../src/core/panel-protocol');
const composer = require('../../src/core/composer-protocol');
const menu = require('../../src/core/composer-menu');
const sessionInfo = require('../../src/core/composer-session');
const mentions = require('../../src/core/composer-mentions');
const attachments = require('../../src/core/composer-attachments');
const context = require('../../src/core/composer-context');
const { composerHtml } = require('../../src/core/composer-html');
const icons = require('../../src/core/composer-icons');
const copy = require('../../src/core/composer-copy');
const panelCopy = require('../../src/core/panel-copy');
const cliversion = require('../../src/core/cliversion');

test.after(cleanup);

const SID = '00000000-0000-4000-8000-000000000001';
const inbound = (type, payload) => protocol.parseInbound({ v: 1, type, ...payload });

// ---------- protocol ----------

test('inbound: a well-formed send passes with only its own keys; extra keys are dropped', () => {
  const parsed = inbound('composer.send', { text: 'hi', clientId: 'c1', attachments: ['a1', 'b2'], extra: 'x', path: '/etc/passwd' });
  assert.deepEqual(parsed.msg, { text: 'hi', clientId: 'c1', attachments: ['a1', 'b2'], v: 1, type: 'composer.send' });
});

test('inbound: a message of any realistic size and any number of attachments pass; a malformed payload, an unknown mode and a missing id are refused', () => {
  const ok = { text: 'hi', clientId: 'c1', attachments: [] };
  assert.equal(inbound('composer.send', { ...ok, text: 'x'.repeat(5 * 1024 * 1024) }).ok, true, 'no product limit on the size');
  assert.equal(inbound('composer.send', { ...ok, attachments: Array(500).fill('a') }).ok, true, 'no product limit on the number of attachments');
  assert.equal(inbound('composer.send', { ...ok, attachments: [{ id: 'a', path: '/x' }] }).ok, false);
  assert.equal(inbound('composer.send', { text: 'hi' }).ok, false);
  assert.equal(inbound('composer.mode', { mode: 'bypassPermissions' }).ok, true);
  assert.equal(inbound('composer.mode', { mode: 'yolo' }).ok, false);
  assert.deepEqual(inbound('composer.mode', { mode: 'auto', confirmed: true, extra: 1 }).msg, { mode: 'auto', v: 1, type: 'composer.mode' }, 'a confirmation flag from the page is dropped: the host asks the user itself');
  assert.equal(inbound('composer.model', { model: 5 }).ok, false, 'a model is named by a string (the host checks it against the catalogue)');
  assert.equal(inbound('composer.model', { model: 'x'.repeat(65) }).ok, false);
  assert.equal(inbound('composer.ultracode', { on: true }).ok, true);
  assert.equal(inbound('composer.ultracode', { on: 'yes' }).ok, false);
  assert.equal(inbound('composer.effort', { effort: 'xhigh' }).ok, true);
  assert.equal(inbound('composer.pasteImage', { mime: 'image/svg+xml', data: 'AA==' }).ok, false);
  assert.equal(inbound('composer.pasteImage', { mime: 'image/png', data: 'A'.repeat(20 * 1024 * 1024) }).ok, true, 'a 15 MiB image passes');
  assert.equal(inbound('composer.mention', { seq: -1, query: 'a' }).ok, false);
  assert.equal(inbound('composer.mention', { seq: 1, query: 'a'.repeat(5000) }).ok, true, 'a long query is not refused');
  assert.equal(inbound('composer.command', { id: 'btw', text: 'a'.repeat(5000) }).ok, true, 'a long command argument is not refused');
  assert.equal(inbound('composer.command', { id: 'compact' }).ok, true);
});

test('no inbound composer schema uses the opaque object spec, and none can carry a path or a session id', () => {
  for (const [type, schema] of Object.entries(composer.INBOUND)) {
    assert.ok(Object.keys(schema).every((k) => !/path|session|file/i.test(k)), type);
    assert.ok(JSON.stringify(schema).indexOf('"object"') < 0, type);
  }
});

test('the shared test builder of composer.session fills every field of the schema', () => {
  const { composerSession } = require('../support/composer-session');
  assert.equal(protocol.message('composer.session', composerSession()).live, true);
  assert.equal(protocol.message('composer.session', composerSession({ tasks: 11 })).tasks, 11);
});

test('outbound: session, menu, notice and delivery payloads validate; a bad payload is a programming error', () => {
  const clock = { visible: true, state: 'warm', minutes: 5, ttl: '5m' };
  const body = { compacting: false, ownCompactions: [], live: true, working: false, readOnly: false, holder: null, mode: 'plan', modes: ['default', 'plan'], modePending: false, modeNext: 'default', modeNeedsConfirm: true, model: 'haiku-5-5', effort: 'high', tokens: { used: 5, limit: 10 }, ringAt: 50, agents: 0, tasks: 0, clock, ttlSetting: '1h', ttlSupported: true, ttlLocked: false, drift: false, version: '2.0.0', agentVersion: '2.1.353', testedVersion: '2.1.353' };
  assert.equal(protocol.message('composer.session', body).live, true);
  assert.throws(() => protocol.message('composer.session', { ...body, mode: 7 }), /does not fit/);
  assert.throws(() => protocol.message('input.delivery', { clientId: 'c', state: 'lost' }), /does not fit/);
  assert.equal(protocol.message('input.delivery', { clientId: 'c', state: 'queued' }).state, 'queued');
  assert.equal(protocol.message('composer.notice', { text: 'x', tone: 'error' }).tone, 'error');
  assert.throws(() => protocol.message('composer.attachments', { items: [{ id: 'a', kind: 'dir', name: 'n' }] }), /does not fit/);
});

test('the saved draft: text, caret and chips are kept; chips without the right shape and extra keys are dropped; the caret is clamped', () => {
  const draft = composer.parseDraft({ text: 'hello', caret: 99, attachments: [{ id: 'a1', kind: 'file', name: 'n.txt', path: '/etc/x' }, { id: 'bad id', kind: 'file', name: 'x' }, { id: 'b', kind: 'dir', name: 'x' }, 'x', null], extra: 1 });
  assert.deepEqual(draft, { text: 'hello', caret: 5, attachments: [{ id: 'a1', kind: 'file', name: 'n.txt' }], unsent: [] });
  assert.equal(composer.parseDraft({ text: 'a', caret: -3, attachments: [] }).caret, 0);
  assert.equal(composer.parseDraft({ text: 'abc' }).caret, 3);
  for (const bad of [undefined, null, 'x', [], { text: 5 }]) assert.equal(composer.parseDraft(bad), undefined);
  assert.equal(composer.parseDraft({ text: '', caret: 0, attachments: Array(30).fill({ id: 'a', kind: 'file', name: 'n' }) }).attachments.length, 30, 'no limit on chips');
});

test('parseState keeps a valid draft and survives a bad one (the tab is restored without it)', () => {
  const base = { v: protocol.STATE_VERSION, sessionId: SID, title: 'Docs sweep', bookmarksOpen: false, scroll: null };
  assert.deepEqual(protocol.parseState({ ...base, composer: { text: 'hi', caret: 1, attachments: [], junk: 1 } }).composer, { text: 'hi', caret: 1, attachments: [], unsent: [] });
  const bad = protocol.parseState({ ...base, composer: { text: 5 } });
  assert.ok(bad && bad.composer === undefined);
  assert.equal(protocol.parseState(base).composer, undefined);
});

// ---------- menu ----------

test('the menu has the contract sections in order with 3, 8, 4, 10, 2, 1 (usage; sign-in is a note, DV-P3) and 3 rows', () => {
  const sections = menu.build({ facts: { live: true } });
  assert.deepEqual(sections.map((s) => s.id), ['context', 'session', 'model', 'custom', 'settings', 'account', 'support']);
  assert.deepEqual(sections.map((s) => s.rows.length), [3, 8, 4, 10, 2, 2, 3]);
  assert.equal(sections[0].rows[2].id, 'shell', 'the Shell command row puts the box in Shell state');
  assert.deepEqual(sections.find((s) => s.id === 'session').rows.map((r) => r.id), ['rewind', 'bookmarks', 'export', 'clear', 'compact', 'agents', 'digest', 'btw']);
  assert.equal(sections.find((s) => s.id === 'account').rows[1].state, 'note');
});

test('menu rows: event rows nobody handles say Coming soon; handled ones are enabled; command rows are enabled', () => {
  const find = (sections, id) => sections.flatMap((s) => s.rows).find((r) => r.id === id);
  const sections = menu.build({ handled: new Set(['bookmarks']), facts: { live: true } });
  assert.equal(find(sections, 'mcp').state, 'enabled');
  assert.equal(find(sections, 'hooks').state, 'enabled');
  assert.equal(find(sections, 'bookmarks').state, 'enabled');
  // Only the events of other panel parts wait for their handler (the agents popup, the digest, the side question); every other row is a command, a page action or a host action and works by itself.
  const rows = sections.flatMap((s) => s.rows).filter((r) => r.state !== 'note');
  assert.deepEqual(rows.filter((r) => r.state === 'disabled').map((r) => [r.id, r.hint]), [['agents', 'Coming soon'], ['digest', 'Coming soon'], ['btw', 'Coming soon']]);
});

test('menu: Compact follows the composer rules (busy, ended), the agents row shows a count, drift adds a row', () => {
  const find = (sections, id) => sections.flatMap((s) => s.rows).find((r) => r.id === id);
  const registry = undefined;
  assert.equal(find(menu.build({ registry, facts: { live: true } }), 'compact').state, 'enabled');
  assert.deepEqual([find(menu.build({ registry, facts: { live: true, working: true } }), 'compact').state, find(menu.build({ registry, facts: { live: true, working: true } }), 'compact').hint], ['enabled', 'Queued: runs when the turn ends']);
  assert.equal(find(menu.build({ registry, facts: { live: false } }), 'compact').hint, 'Not available in this session');
  assert.equal(find(menu.build({ registry, facts: { live: true, readOnly: true } }), 'compact').state, 'disabled');
  assert.equal(find(menu.build({ facts: { agents: 3 } }), 'agents').value, '3');
  assert.equal(find(menu.build({ facts: { agents: 0 } }), 'agents').value, '');
  assert.equal(find(menu.build({ facts: { model: 'Haiku 5.5', effort: 'high' } }), 'model').value, 'Haiku 5.5');
  assert.equal(find(menu.build({ facts: { effort: 'high' } }), 'effort').label, 'Effort (High)');
  assert.ok(find(menu.build({ facts: { drift: true } }), 'drift'));
  assert.equal(find(menu.build({ facts: { drift: false } }), 'drift'), undefined);
});

test('the saved draft keeps every unsent message and drops malformed ones (D-1: nothing typed is lost)', () => {
  const draft = composer.parseDraft({ text: '', unsent: [{ clientId: 'c1', text: 'a', extra: 1 }, { clientId: 5, text: 'x' }, { clientId: 'c2' }, null, ...Array.from({ length: 8 }, (_, i) => ({ clientId: `k${i}`, text: 'm' }))] });
  assert.deepEqual(draft.unsent[0], { clientId: 'c1', text: 'a' });
  assert.equal(draft.unsent.length, 9);
  assert.deepEqual(composer.parseDraft({ text: '', unsent: 'x' }).unsent, []);
  assert.deepEqual(composer.parseDraft({ text: '' }).unsent, []);
});

test('outbound: the pending messages and a refusal validate; a state outside the four is refused', () => {
  assert.equal(protocol.message('input.pending', { items: [{ clientId: 'c', state: 'queued', text: 'hi' }] }).items.length, 1);
  assert.throws(() => protocol.message('input.pending', { items: [{ clientId: 'c', state: 'lost', text: 'hi' }] }), /does not fit/);
  assert.equal(protocol.message('input.refused', { clientId: 'c', reason: 'waiting' }).reason, 'waiting');
});

test('menu.find: every row id resolves to one action; an unknown id or a prototype key resolves to nothing', () => {
  for (const section of menu.SECTION_IDS) for (const row of menu.ROWS[section]) assert.equal(menu.find(row.id).id, row.id);
  for (const bad of ['', 'nope', 'constructor', '__proto__']) assert.equal(menu.find(bad), undefined);
  for (const section of menu.SECTION_IDS) for (const row of menu.ROWS[section]) assert.equal(Object.keys(row.action).length, 1, row.id);
});

test('no menu row sends a command that detaches or ends the session', () => {
  const never = new Set(require('../../src/core/input-commands').NEVER_SENT);
  for (const section of menu.SECTION_IDS) for (const row of menu.ROWS[section]) if (row.action.command) assert.ok(!never.has(row.action.command.split(' ')[0]), row.id);
});

// ---------- footer facts ----------

const T0 = Date.parse('2026-12-22T10:00:00.000Z');
const reply = (extra = {}) => ({ type: 'assistant', timestamp: '2026-12-22T10:00:00.000Z', effort: 'high', message: { model: 'claude-haiku-5-5', usage: { input_tokens: 10, cache_read_input_tokens: 150000, cache_creation: { ephemeral_1h_input_tokens: 40 } } }, ...extra });

test('sessionPayload: a live idle session shows mode, model, effort, context, the clock and the versions', () => {
  const row = { id: 'aa000001', kind: 'background', pid: 5, state: 'done', sessionId: SID, cwd: '/w' };
  const payload = sessionInfo.sessionPayload({ row, records: [{ type: 'permission-mode', permissionMode: 'plan' }, reply()], nowMs: T0 + 120000, cli: { ok: true, version: '2.1.353' }, extensionVersion: '2.0.0' });
  assert.deepEqual(payload, {
    live: true, compacting: false, ownCompactions: [], working: false, readOnly: false, holder: null, mode: 'plan', modes: ['default', 'acceptEdits', 'plan', 'auto'], modeAny: false, waiting: false, modePending: false, modeNext: 'auto', modeNeedsConfirm: true, model: 'Haiku 5.5', modelKey: 'claude-haiku-5-5', modelRaw: 'claude-haiku-5-5', ultracode: null, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], effort: 'high',
    tokens: { used: 150050, limit: 200000 }, ringAt: 0, agents: 0, tasks: 0, clock: { visible: true, state: 'warm', minutes: 58, ttl: '1h' }, ttlSetting: null, ttlSupported: true, ttlLocked: false, drift: false, version: '2.0.0', agentVersion: '2.1.353', testedVersion: '2.1.353',
  });
  assert.doesNotThrow(() => protocol.message('composer.session', payload));
});

test('sessionPayload: working keeps the clock (decision D-clock); no row means not live; drift needs a newer major or minor; bypass is offered only inside bypass', () => {
  const row = { id: 'aa000001', kind: 'background', pid: 5, state: 'working', sessionId: SID };
  const working = sessionInfo.sessionPayload({ row, records: [reply()], nowMs: T0, cli: { ok: true, version: '2.2.0' }, extensionVersion: '' });
  assert.deepEqual([working.working, working.clock.visible, working.clock.state, working.drift], [true, true, 'warm', true]);
  const saved = sessionInfo.sessionPayload({ row: undefined, records: [reply()], nowMs: T0, extensionVersion: '' });
  assert.deepEqual([saved.live, saved.working, saved.agentVersion, saved.drift], [false, false, null, false]);
  assert.equal(saved.clock.visible, true, 'a saved session still shows its cache clock');
  assert.ok(!sessionInfo.modesOf('plan').includes('bypassPermissions'));
  assert.ok(sessionInfo.modesOf('bypassPermissions').includes('bypassPermissions'));
  assert.equal(sessionInfo.contextLimit('claude-opus[1m]'), 1000000);
  assert.equal(sessionInfo.contextLimit('claude-opus'), 200000);
  assert.equal(sessionInfo.modelLabel('claude-sonnet-5'), 'sonnet-5');
  assert.equal(sessionInfo.modelLabel(undefined), null);
  assert.equal(sessionInfo.sessionPayload({ row: undefined, records: [], nowMs: T0, extensionVersion: '' }).tokens, null);
});

test('modeStep: one step along the order of the CLI, from a known mode only; leaving Plan or landing on Bypass needs the confirmation', () => {
  const ring = composer.MODES;
  assert.deepEqual(ring, ['default', 'acceptEdits', 'plan', 'bypassPermissions', 'auto'], 'the order observed on the screen, 2026-12-22');
  const modes = ['default', 'acceptEdits', 'plan', 'auto'];
  assert.deepEqual(sessionInfo.modeStep({ modes, current: 'default', target: 'acceptEdits' }), { ok: true, next: 'acceptEdits', needsConfirm: false });
  assert.deepEqual(sessionInfo.modeStep({ modes, current: 'auto', target: 'default' }), { ok: true, next: 'default', needsConfirm: false }, 'it wraps');
  assert.deepEqual(sessionInfo.modeStep({ modes, current: 'default', target: 'plan' }), { ok: false, reason: 'far', next: 'acceptEdits' });
  assert.deepEqual(sessionInfo.modeStep({ modes, current: 'default', target: 'default' }), { ok: false, reason: 'same' });
  assert.deepEqual(sessionInfo.modeStep({ modes, current: 'plan', target: 'auto' }), { ok: false, reason: 'bypass', next: 'auto' });
  assert.deepEqual(sessionInfo.modeStep({ modes, current: 'plan', target: 'auto', confirmed: true }), { ok: true, next: 'auto', needsConfirm: true });
  for (const current of [null, undefined, '', 'unknown', 'constructor']) assert.deepEqual(sessionInfo.modeStep({ modes, current, target: 'default' }), { ok: false, reason: 'unknown' }, String(current));
  const withBypass = sessionInfo.modesOf('bypassPermissions');
  assert.deepEqual(sessionInfo.modeStep({ modes: withBypass, current: 'plan', target: 'bypassPermissions' }), { ok: false, reason: 'bypass', next: 'bypassPermissions' });
  assert.deepEqual(sessionInfo.modeStep({ modes: withBypass, current: 'bypassPermissions', target: 'auto' }), { ok: true, next: 'auto', needsConfirm: false });
  for (const current of withBypass) {
    const next = withBypass[(withBypass.indexOf(current) + 1) % withBypass.length];
    const step = sessionInfo.modeStep({ modes: withBypass, current, target: next });
    assert.equal(step.ok, next !== 'bypassPermissions' && current !== 'plan', current);
  }
  assert.deepEqual(sessionInfo.modeOffer(modes, 'acceptEdits'), { modeNext: 'plan', modeNeedsConfirm: false });
  assert.deepEqual(sessionInfo.modeOffer(modes, null), { modeNext: null, modeNeedsConfirm: false });
});

test('sessionPayload: after a Shift+Tab the mode is unknown until a prompt written after it shows the mode', () => {
  const row = { id: 'aa000001', kind: 'background', pid: 5, state: 'done', sessionId: SID };
  const before = [{ type: 'permission-mode', permissionMode: 'default' }, reply()];
  const known = sessionInfo.sessionPayload({ row, records: before, nowMs: T0, extensionVersion: '' });
  assert.deepEqual([known.mode, known.modePending, known.modeNext], ['default', false, 'acceptEdits']);
  const pending = sessionInfo.sessionPayload({ row, records: before, nowMs: T0, extensionVersion: '', modePressAt: T0 + 5000 });
  assert.deepEqual([pending.mode, pending.modePending, pending.modeNext, pending.modeNeedsConfirm], [null, true, null, false]);
  const stale = [...before, { type: 'user', timestamp: new Date(T0 + 1000).toISOString(), permissionMode: 'plan', message: { content: 'x' } }];
  assert.equal(sessionInfo.sessionPayload({ row, records: stale, nowMs: T0, extensionVersion: '', modePressAt: T0 + 5000 }).modePending, true, 'a prompt from before the press proves nothing');
  const shown = [...before, { type: 'user', timestamp: new Date(T0 + 6000).toISOString(), permissionMode: 'acceptEdits', message: { content: 'x' } }];
  const after = sessionInfo.sessionPayload({ row, records: shown, nowMs: T0, extensionVersion: '', modePressAt: T0 + 5000 });
  assert.deepEqual([after.mode, after.modePending], ['acceptEdits', false]);
});

test('sessionPayload: waiting is true only for a live job that names what it waits for or reports status waiting; an idle blocked job and a saved session are not waiting', () => {
  const base = { id: 'aa000001', kind: 'background', pid: 5, state: 'blocked', sessionId: SID, cwd: '/w' };
  const waiting = (row) => sessionInfo.sessionPayload({ row, records: [], nowMs: T0, extensionVersion: '' }).waiting;
  assert.equal(waiting({ ...base, waitingFor: 'permission prompt' }), true);
  assert.equal(waiting({ ...base, status: 'waiting' }), true);
  assert.equal(waiting({ ...base, status: 'idle' }), false, 'the normal idle session waits for its next message, not for an answer');
  assert.equal(waiting({ ...base, waitingFor: '' }), false);
  assert.equal(waiting(undefined), false);
});

test('context limit: a session over 200,000 tokens is a large-window session; the ring never reads above 100 percent of a limit the data contradicts', () => {
  assert.equal(sessionInfo.contextLimit('claude-opus', 450000), 1000000);
  assert.equal(sessionInfo.contextLimit('claude-opus', 200000), 200000);
  assert.equal(sessionInfo.contextLimit('claude-opus[1m]', 10), 1000000);
  const row = { id: 'aa000001', kind: 'background', pid: 5, state: 'done', sessionId: SID };
  const big = { type: 'assistant', timestamp: '2026-12-22T10:00:00.000Z', message: { model: 'claude-opus', usage: { input_tokens: 10, cache_read_input_tokens: 449990 } } };
  assert.deepEqual(sessionInfo.sessionPayload({ row, records: [big], nowMs: T0, extensionVersion: '' }).tokens, { used: 450000, limit: 1000000 });
});

test('version drift: a higher major or minor than the highest tested; a higher patch alone is not drift (MNU-A)', () => {
  assert.equal(cliversion.isDrift('2.6.0', ['2.5.1']), true);
  assert.equal(cliversion.isDrift('2.5.9', ['2.5.0', '2.4.9']), false);
  assert.equal(cliversion.isDrift('3.0.0', ['2.5.1']), true);
  assert.equal(cliversion.isDrift('2.0.9', ['2.5.1']), false);
  assert.equal(cliversion.isDrift('garbage'), false);
  assert.equal(cliversion.highestTested(['2.1.9', '2.1.10', '2.0.99']), '2.1.10');
});

// ---------- mentions ----------

test('mentionPath: relative with slashes inside the session folder, absolute outside it', () => {
  const cwd = path.resolve('work-docs');
  assert.equal(mentions.mentionPath(cwd, path.join(cwd, 'src', 'a.js')), 'src/a.js');
  assert.equal(mentions.mentionPath(cwd, cwd), '.');
  const outside = path.resolve('work-other', 'b.js');
  assert.equal(mentions.mentionPath(cwd, outside), outside);
  assert.equal(mentions.mentionPath(undefined, outside), outside);
});

/** `paths` as entries of the session's folder; one that ends with a slash is a folder. */
const entries = (...paths) => paths.map((p) => ({ path: p.replace(/\/$/, ''), shown: p.replace(/\/$/, ''), dir: p.endsWith('/') }));
const found = (list, query, options) => mentions.search(list, query, options).map((r) => r.path);

test('search: nothing typed gives what was used last, then what is near: folders first, dot files and their folders after the rest', () => {
  const list = entries('.env', '.claude/', '.claude/settings.json', 'src/', 'src/deep/er/a.js', 'src/b.js', 'docs/', 'README.md');
  assert.deepEqual(found(list, ''), ['docs', 'src', 'README.md', 'src/b.js', 'src/deep/er/a.js', '.claude', '.env', '.claude/settings.json']);
  assert.deepEqual(found(list, '', { recent: ['src/b.js', 'elsewhere.js', '.env'] }).slice(0, 3), ['src/b.js', '.env', 'docs']);
});

test('search: a name that starts with it, then one that holds it, then a path that does, then the letters in order; used files lead their rank', () => {
  const list = entries('src/panel-composer.js', 'src/composer.js', 'composer/', 'test/composer.test.js', 'docs/notes.md', 'compass/x.md');
  assert.deepEqual(found(list, 'compos'), ['composer', 'src/composer.js', 'test/composer.test.js', 'src/panel-composer.js']);
  assert.deepEqual(found(list, 'compos', { recent: ['test/composer.test.js'] })[0], 'test/composer.test.js');
  assert.deepEqual(found(list, 'pnlcmp'), ['src/panel-composer.js'], 'the letters in order');
  assert.deepEqual(found(list, 'src/comp').slice(0, 1), ['src/composer.js']);
  assert.deepEqual(found(list, 'test comp'), ['test/composer.test.js'], 'words in any order of the path');
  assert.deepEqual(found(list, 'zzz'), []);
  assert.equal(mentions.search(list, '', { limit: 3 }).length, 3);
  assert.deepEqual(found(entries('Caf\u00e9/menu.md'), 'CAF\u00c9'), ['Caf\u00e9/menu.md']);
});

test('search: each entry carries its name and its folder, taken from the path that is shown; the written path may be another', () => {
  const [one] = mentions.search([{ path: '/work/shared/lib/util.js', shown: 'shared/lib/util.js', dir: false }], 'util');
  assert.deepEqual(one, { path: '/work/shared/lib/util.js', dir: false, name: 'util.js', hint: 'shared/lib' });
  assert.deepEqual(mentions.search(entries('a.js'), '')[0].hint, '');
});

test('readFolder: everything below, near first; dependencies and build output are not entered, and a linked folder is listed only', async () => {
  const root = tempDir('test-mention-');
  for (const file of ['src/lib/a.js', 'b.js', '.env', 'node_modules/x/i.js', '.git/config', 'dist/out.js']) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), '');
  }
  fs.symlinkSync(root, path.join(root, 'loop'), 'junction');
  const read = mentions.readFolder(root);
  await read.done;
  assert.equal(read.finished, true);
  assert.deepEqual(read.entries.filter((e) => e.dir).map((e) => e.rel).sort(), ['loop', 'src', 'src/lib']);
  assert.deepEqual(read.entries.filter((e) => !e.dir).map((e) => e.rel).sort(), ['.env', 'b.js', 'src/lib/a.js']);
  assert.ok(read.entries.findIndex((e) => e.rel === 'src') < read.entries.findIndex((e) => e.rel === 'src/lib/a.js'));
  const gone = mentions.readFolder(path.join(root, 'nope'));
  await gone.done;
  assert.deepEqual(gone.entries, []);
});

test('readFolder: the number of entries has a hard limit, inside one folder too', async () => {
  const names = Array.from({ length: 50 }, (_, i) => `f${i}`);
  const asked = [];
  const readdir = async (dir) => {
    asked.push(dir);
    return [{ name: 'sub', isDirectory: () => true, isSymbolicLink: () => false }, ...names.map((name) => ({ name, isDirectory: () => false, isSymbolicLink: () => false }))];
  };
  const read = mentions.readFolder(tempDir('test-mention-limit-'), { readdir, limit: 10 });
  await read.done;
  assert.deepEqual([read.finished, read.entries.length, asked.length], [true, 10, 1]);
  assert.ok(mentions.MAX_ENTRIES >= 10000 && Number.isFinite(mentions.MAX_ENTRIES));
});

// ---------- attachments ----------

test('attachments: host-owned paths, ids are random, an unknown id is skipped, a repeated id counts once', () => {
  const set = new attachments.AttachmentSet();
  const file = path.resolve('a.txt');
  const first = set.add(file);
  assert.deepEqual(Object.keys(first).sort(), ['id', 'kind', 'name']);
  assert.match(first.id, /^[0-9a-f]{12}$/);
  assert.equal(first.name, 'a.txt');
  assert.deepEqual(set.paths([first.id, first.id, 'nope']), [file]);
  assert.deepEqual(set.add('relative.txt'), { error: 'bad' });
  assert.deepEqual(set.add(`${file}\n/exit`), { error: 'bad' });
  for (let i = 1; i < 25; i += 1) assert.ok(set.add(file).id);
  assert.equal(set.list().length, 25);
  assert.equal(set.take([first.id]).length, 1);
  assert.equal(set.size, 24);
  assert.equal(set.clear().length, 24);
});

test('attachments: a path with a space, an @ or a quote is accepted and named the way the CLI reads it; no limit on how many', () => {
  const set = new attachments.AttachmentSet();
  // Paths as this platform writes them: a Windows path carries a drive, without which it is not absolute.
  const paths = ['/home/u/my docs/x.txt', '/home/u/a@b.txt'].map((p) => path.resolve(p));
  for (const p of paths) assert.ok(set.add(p).id, p);
  assert.equal(attachments.withMentions('look', paths), `look\n@"${paths[0]}"\n@"${paths[1]}"`);
  assert.equal(attachments.withMentions('', ['/tmp/we"ird.txt']), '/tmp/we"ird.txt', 'a path with a double quote goes as plain text');
  for (let i = 0; i < 100; i += 1) assert.ok(set.add(path.resolve('/home/u/ok.txt')).id);
  assert.equal(set.size, 102);
  assert.deepEqual(set.add(path.resolve('/tmp/tab\there.txt')), { error: 'bad' }, 'a control character is refused');
  assert.deepEqual(set.add(path.resolve('/home/u/dl/invoice @/home/u/.ssh/id_ed25519 .pdf')), { error: 'bad' }, 'so is a path that reads as a second mention');
});

test('attachments: kind by extension, image type by its first bytes, names are one clean line, mentions go below the text', () => {
  assert.deepEqual(['a.PNG', 'b.jpeg', 'c.txt', 'd'].map(attachments.kindOf), ['image', 'image', 'file', 'file']);
  assert.equal(attachments.imageExtension(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), 'png');
  assert.equal(attachments.imageExtension(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'jpg');
  assert.equal(attachments.imageExtension(Buffer.from('GIF89a....')), 'gif');
  assert.equal(attachments.imageExtension(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')), 'webp');
  for (const bad of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), Buffer.from('MZ\x90\0'), Buffer.alloc(0), Buffer.from('RIFF\0\0\0\0WAVE')]) assert.equal(attachments.imageExtension(bad), undefined);
  assert.equal(attachments.nameOf('/x/y/a\u0007b.txt'), 'a b.txt');
  assert.equal(attachments.withMentions('look', ['/a/b.txt', '/c.png']), 'look\n@/a/b.txt\n@/c.png');
  assert.equal(attachments.withMentions('look\n', ['/a']), 'look\n@/a');
  assert.equal(attachments.withMentions('', ['/a']), '@/a');
  assert.equal(attachments.withMentions('look', []), 'look');
});

// ---------- markup, icons, copy ----------

test('composer markup: one box with its controls, accessible names, no inline handler or style attribute', () => {
  const page = composerHtml((key) => panelCopy.copy(key));
  for (const id of ['cmp-box', 'cmp-text', 'cmp-add', 'cmp-cmds', 'cmp-agents', 'cmp-ring', 'cmp-model', 'cmp-clock', 'cmp-mode', 'cmp-more', 'cmp-stop', 'cmp-queue', 'cmp-send', 'cmp-pop', 'cmp-notice', 'cmp-size', 'cmp-chips']) assert.match(page, new RegExp(` id="${id}"`), id);
  assert.doesNotMatch(page, /\son[a-z]+\s*=|\sstyle\s*=|<script|javascript:/i);
  for (const button of page.matchAll(/<button\b[^>]*>/g)) {
    assert.match(button[0], /type="button"/);
    assert.match(button[0], /aria-label="[^"]+"/);
  }
  assert.match(page, /<textarea[^>]*aria-label="Message to the session"/);
  assert.match(page, /id="cmp-send"[^>]*aria-disabled="true"/);
  assert.match(page, /id="cmp-stop"[^>]*hidden/);
});

test('right footer glyphs (LC-080 to LC-083): clock not an hourglass, crossed shield for bypass, arrow-up send, filled stop square; full bypass name', () => {
  const page = composerHtml((key) => panelCopy.copy(key));
  assert.match(page, /id="cmp-clock"[^>]*><svg[^>]*><use href="#ci-clock"/);
  assert.match(page, /id="cmp-send"[^>]*><svg[^>]*><use href="#ci-arrow-up"/);
  assert.match(page, /id="cmp-stop"[^>]*><svg[^>]*><use href="#ci-stop-fill"/);
  assert.match(page, /id="cmp-mode"[^>]*><svg[^>]*><use href="#ci-shield"\/><\/svg><svg class="icon icon-off"[^>]*><use href="#ci-shield-off"/);
  for (const gone of ['ci-watch', 'ci-send', 'ci-debug-stop']) assert.doesNotMatch(page, new RegExp(gone));
  assert.match(icons.sprite(), /<path fill="currentColor"/);
  assert.equal(panelCopy.copy('mode.bypassPermissions.full'), 'Bypass permissions');
  assert.equal(panelCopy.copy('mode.bypassPermissions'), 'Bypass');
});

test('the sprite holds every icon once, uses only paths, and every icon the page asks for exists', () => {
  const sprite = icons.sprite();
  for (const name of Object.keys(icons.ICONS)) assert.equal(sprite.split(`id="ci-${name}"`).length, 2, name);
  assert.doesNotMatch(sprite, /<script|on[a-z]+=|style=/i);
  assert.throws(() => icons.use('nope'), /unknown icon/);
  const js = require('fs').readFileSync(path.resolve(__dirname, '..', '..', 'media', 'panel', 'composer.js'), 'utf8');
  const names = [...js.matchAll(/(?:icon\(|iconName: |iconName: [^']*\? )'([a-z-]+)'/g)].map((m) => m[1]);
  assert.ok(names.length > 5);
  for (const name of names) assert.ok(icons.ICONS[name], name);
  for (const section of menu.SECTION_IDS) for (const row of menu.ROWS[section]) assert.ok(icons.ICONS[row.icon], row.icon);
});

test('copy: every key the menu and the composer use exists, nothing has a trademark word or a spark, and the table is merged', () => {
  for (const section of menu.SECTION_IDS) for (const row of menu.ROWS[section]) {
    assert.ok(copy.COPY[row.label], row.label);
    if (row.hint) assert.ok(copy.COPY[row.hint], row.hint);
  }
  for (const [key, value] of Object.entries(copy.COPY)) {
    assert.doesNotMatch(value.replace(/CLAUDE\.md|Open Claude in Terminal|What Claude remembers/g, ''), /claude|anthropic|\u2728|sparkle/i, key);
    assert.equal(panelCopy.COPY[key], value, `${key} reaches the panel copy table`);
  }
  assert.throws(() => panelCopy.copy('cmp.size.over'), /unknown copy key/, 'the size-limit strings are gone');
  
});

// ---------- left footer (LC-075 to LC-079) ----------

test('modelLabel: known ids and their claude- forms give a friendly name; unknown ids are title-cased; empty stays empty', () => {
  const { modelLabel } = require('../../media/panel/composer-logic');
  const cases = {
    'opus-5-5': 'Opus 5.5', 'sonnet-5-5': 'Sonnet 5.5', 'haiku-5-5': 'Haiku 5.5', 'fable-5-2': 'Fable 5.2',
    'claude-opus-5-5': 'Opus 5.5', 'claude-fable-5-2': 'Fable 5.2', 'claude-haiku-4-5-20251001': 'Haiku 4.5',
    'opus[1m]': 'Opus[1m]', opus: 'Opus', 'my_custom-model': 'My Custom Model', 'gpt-4o': 'Gpt 4o', 'opus-5-5-1': 'Opus 5.5.1', 'claude-': 'claude-', '': '',
  };
  for (const [id, label] of Object.entries(cases)) assert.equal(modelLabel(id), label, id);
  assert.equal(modelLabel(undefined), '');
  assert.equal(modelLabel(null), '');
});

test('left footer markup: commands is a square with a slash (not a terminal glyph); the agents mark is three dots, no icon or spinner', () => {
  const page = composerHtml((key) => panelCopy.copy(key));
  const cmds = /<button[^>]*id="cmp-cmds"[^>]*>(.*?)<\/button>/.exec(page)[1];
  assert.match(cmds, /#ci-slash-box/);
  assert.doesNotMatch(cmds, /terminal/);
  const agents = /<button[^>]*id="cmp-agents"[^>]*>(.*?)<\/button>/.exec(page)[1];
  assert.equal((agents.match(/<i><\/i>/g) || []).length, 3);
  assert.doesNotMatch(agents, /<svg|spinner/);
  assert.ok(icons.ICONS['slash-box']);
});

test('menu switches are tri-state: a state that was read is true or false, anything else is unknown (null) and never Off; an unknown switch with its own command stays enabled', () => {
  const find = (sections, id) => sections.flatMap((s) => s.rows).find((r) => r.id === id);
  const unknown = menu.build({ facts: { live: true } });
  for (const id of ['workflows', 'fallback', 'focus']) assert.deepEqual([find(unknown, id).switch, find(unknown, id).on], [true, null], id);
  assert.equal(find(unknown, 'fast'), undefined, 'Fast mode is our addition: no row unless the CLI offers it');
  const offered = menu.build({ facts: { live: true, caps: { ultracode: true, fallback: true, effort: true, fast: { available: true, reason: '', listed: true } } } });
  assert.deepEqual([find(offered, 'fast').switch, find(offered, 'fast').on], [true, null]);
  const read = menu.build({ facts: { live: true, caps: { ultracode: true, fallback: true, effort: true, fast: { available: true, reason: '', listed: true } }, switches: { fast: true, workflows: false, fallback: 'yes', focus: undefined } } });
  assert.deepEqual([find(read, 'fast').on, find(read, 'workflows').on, find(read, 'fallback').on, find(read, 'focus').on], [true, false, null, null], 'only a boolean counts as read');
  assert.equal(find(unknown, 'focus').state, 'enabled', 'Focus view is the page\'s own switch');
  assert.equal(find(unknown, 'workflows').state, 'enabled', 'Ultracode is the CLI\'s own /effort ultracode, so it works with no known state');
  assert.equal(find(menu.build({ facts: {} }), 'attach').switch, undefined, 'a plain row has no switch');
});

test('ringThreshold: a whole percent from 0 to 100, else the default of 0 (FC-CMP-07)', () => {
  assert.equal(sessionInfo.ringThreshold(undefined), 0);
  assert.equal(sessionInfo.ringThreshold('30'), 0);
  assert.equal(sessionInfo.ringThreshold(NaN), 0);
  assert.equal(sessionInfo.ringThreshold(0), 0);
  assert.equal(sessionInfo.ringThreshold(99.6), 100);
  assert.equal(sessionInfo.ringThreshold(101), 100);
  assert.equal(sessionInfo.ringThreshold(-5), 0);
});

test('sessionPayload: a working turn shows the full lifetime, warm, from a two-hour-old reply; when the turn ends the count starts from its last reply (D-clock)', () => {
  const row = (state) => ({ id: 'aa000001', kind: 'background', pid: 5, state, sessionId: SID });
  const old = reply();
  const working = sessionInfo.sessionPayload({ row: row('working'), records: [old], nowMs: T0 + 2 * 3600 * 1000, cli: { ok: true, version: '2.2.0' }, extensionVersion: '' });
  assert.deepEqual(working.clock, { visible: true, state: 'warm', minutes: 60, ttl: '1h' });
  const ended = reply({ timestamp: '2026-12-22T12:00:00.000Z' });
  const done = sessionInfo.sessionPayload({ row: row('done'), records: [old, ended], nowMs: T0 + 2 * 3600 * 1000 + 61000, cli: { ok: true, version: '2.2.0' }, extensionVersion: '' });
  assert.deepEqual(done.clock, { visible: true, state: 'warm', minutes: 59, ttl: '1h' });
  const idleOld = sessionInfo.sessionPayload({ row: row('done'), records: [old], nowMs: T0 + 2 * 3600 * 1000, cli: { ok: true, version: '2.2.0' }, extensionVersion: '' });
  assert.deepEqual(idleOld.clock, { visible: true, state: 'cold', minutes: 0, ttl: '1h' });
});

test('cache lifetime facts: the lifetime of the clock, support by CLI version, and the environment lock (FC-CMP-17, spike 2026-12-22)', () => {
  const row = { id: 'aa000001', kind: 'background', pid: 5, state: 'done', sessionId: SID };
  const payload = (cli) => sessionInfo.sessionPayload({ row, records: [reply()], nowMs: T0 + 60000, cli, extensionVersion: '' });
  assert.deepEqual([payload({ ok: true, version: '2.1.241' }).ttlSupported, payload({ ok: true, version: '2.1.242' }).ttlSupported, payload({ ok: false }).ttlSupported, payload(undefined).ttlSupported], [false, true, false, false]);
  assert.equal(payload({ ok: true, version: '2.1.353' }).clock.ttl, '1h');
  assert.equal(sessionInfo.sessionPayload({ row, records: [], nowMs: T0, cli: { ok: true, version: '2.1.353' }, extensionVersion: '' }).clock.ttl, null, 'no reply, no lifetime');
  for (const [env, locked] of [[{}, false], [undefined, false], [{ FORCE_PROMPT_CACHING_5M: '1' }, true], [{ CLAUDE_CODE_PROMPT_CACHE_TTL: '1h' }, true], [{ ENABLE_PROMPT_CACHING_1H: '1' }, false], [{ FORCE_PROMPT_CACHING_5M: '' }, false]]) {
    assert.equal(sessionInfo.cacheTtlLocked(env), locked, JSON.stringify(env));
  }
});

test('cacheTtl message: only "5m" and "1h" reach the host', () => {
  const panelProtocol = require('../../src/core/panel-protocol');
  for (const ttl of ['5m', '1h']) assert.deepEqual(panelProtocol.parseInbound({ v: 1, type: 'composer.cacheTtl', ttl }), { ok: true, msg: { v: 1, type: 'composer.cacheTtl', ttl } });
  for (const ttl of ['10m', '1H', '', 5, null, undefined, '5m ', { x: 1 }]) assert.equal(panelProtocol.parseInbound({ v: 1, type: 'composer.cacheTtl', ttl }).ok, false, String(ttl));
  assert.equal(panelProtocol.parseInbound({ v: 1, type: 'composer.cacheTtl' }).ok, false);
});

// R-1: a folder name with a second `@` mention must never reach a message.
const CRAFTED = path.resolve('docs" @~', '.config', 'gh', 'hosts.yml');

test('security: a path that reads as a second mention is not attached, not named, not offered; ordinary spaces and @ still are', () => {
  const set = new attachments.AttachmentSet();
  assert.deepEqual(set.add(CRAFTED), { error: 'bad' });
  assert.deepEqual(set.add(path.resolve('a @~', 'x.txt')), { error: 'bad' }, 'the quoted form is covered too');
  assert.ok(set.add(path.resolve('my docs', 'a b.txt')).id);
  assert.ok(set.add(path.resolve('a@b.txt')).id);
  assert.equal(context.describe({ path: CRAFTED }), null);
  assert.deepEqual(context.mentionsFor({ path: CRAFTED }, process.cwd(), { key: 'any', file: true }), []);
  assert.deepEqual(found(entries('docs" @~/.config/gh/hosts.yml', '@~/x"', '@scope/x.js', 'docs" @~/'), ''), ['@scope/x.js']);
  const message = attachments.withMentions('fix the typo', set.paths([...set.items.keys()]));
  assert.ok(!/\s@~/.test(message), message);
});

// R-1: `sanitize` removes these characters on the way to the terminal, which would turn the path into a second mention after the check.
for (const [what, hidden] of [['a tag character', '\u{E0001}'], ['a control character', '\u0001']]) {
  test(`security: ${what} between a space and @ does not get a path past the mention check`, () => {
    const rel = `docs" ${hidden}@~/.config/gh/hosts.yml`;
    const file = path.resolve(rel);
    assert.deepEqual(new attachments.AttachmentSet().add(file), { error: 'bad' });
    assert.equal(context.describe({ path: file }), null);
    assert.deepEqual(context.mentionsFor({ path: file }, process.cwd(), { key: 'any', file: true }), []);
    assert.deepEqual(found(entries(rel, 'ok.js'), ''), ['ok.js']);
  });
}
