'use strict';
// The model catalogue (src/core/models.js), the CLI's confirmation lines in the transcript (input-probe), the settings file writer and the session
// export. The spikes behind the argument mapping are in .cache/20261222_ui-model/logs-model.txt and logs-effort.txt (CLI 2.1.348, temporary HOME).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const models = require('../../src/core/models');
const probe = require('../../src/core/input-probe');
const settings = require('../../src/core/claude-settings');
const exporter = require('../../src/core/session-export');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

// ---------- the catalogue ----------

test('every entry has the fields the picker draws, an id that is its argument, and a price', () => {
  for (const e of models.ENTRIES) {
    assert.match(e.id, /^claude-(opus|fable|sonnet|haiku)-5(-\d)?$/, e.id);
    assert.equal(e.arg, e.id);
    assert.ok(e.description && e.name.startsWith(e.family[0].toUpperCase() + e.family.slice(1)));
    assert.ok(e.input > 0 && e.output > e.input && e.window >= 200000 && /^\d{4}-\d{2}-\d{2}$/.test(e.since));
    assert.deepEqual([...e.efforts], ['low', 'medium', 'high', 'xhigh', 'max']);
  }
  assert.equal(new Set(models.ENTRIES.map((e) => e.id)).size, models.ENTRIES.length, 'no id twice');
});

test('prices read as the vendor writes them; the model priced by prompt length shows both prices', () => {
  const price = (raw) => models.priceText(models.resolve(raw));
  assert.equal(price('claude-opus-5-6'), '$4/$20 per Mtok');
  assert.equal(price('claude-sonnet-5-6'), '$2/$10 per Mtok');
  assert.equal(price('claude-fable-5-2'), '$8/$40 per Mtok');
  assert.equal(price('claude-haiku-5-5'), '$0.10/$0.50 per Mtok, over 100k tokens $0.50/$2.50');
});

test('versions of a family are newest first and only the newest is Latest', () => {
  const picker = models.picker(null);
  assert.deepEqual(picker.families.map((f) => f.id), ['opus', 'fable', 'sonnet', 'haiku']);
  for (const f of picker.families) {
    assert.equal(f.versions.filter((v) => v.latest).length, 1, f.id);
    assert.equal(f.versions[0].latest, true);
    const dates = f.versions.map((v) => v.since);
    assert.deepEqual(dates, [...dates].sort().reverse(), `${f.id} newest first`);
  }
  assert.deepEqual(picker.families.find((f) => f.id === 'sonnet').versions.map((v) => v.name), ['Sonnet 5.6', 'Sonnet 5.5', 'Sonnet 5']);
  assert.equal(picker.default.name, 'Opus 5.6');
  assert.equal(picker.default.key, 'default');
});

test('resolve: ids, ids with the large-window mark or a date, display names and the CLI\'s "(default)" suffix; anything else is unknown', () => {
  const same = ['claude-sonnet-5-6', 'sonnet-5-6', 'CLAUDE-SONNET-5-6', 'claude-sonnet-5-6[1m]', 'claude-sonnet-5-6-20261221', 'Sonnet 5.6', ' Sonnet 5.6 (default) '];
  for (const raw of same) assert.equal(models.resolve(raw).id, 'claude-sonnet-5-6', raw);
  assert.equal(models.resolve('claude-sonnet-5').id, 'claude-sonnet-5');
  for (const raw of ['', '  ', 'claude-sonnet-9', 'gpt-5', 'Opus in plan mode, else Sonnet', undefined, null, 5, {}]) assert.equal(models.resolve(raw), undefined, String(raw));
});

test('argFor: a catalogue id or default gives the argument; an alias, free text or flags give nothing', () => {
  assert.equal(models.argFor('default'), 'default');
  assert.equal(models.argFor('claude-opus-5-6'), 'claude-opus-5-6');
  for (const bad of ['opus', 'sonnet', 'claude-opus-5-6 --x', 'claude-opus-9', '', undefined, null, 5, '__proto__', 'constructor']) assert.equal(models.argFor(bad), undefined, String(bad));
});

test('an unknown current model keeps its raw id: the chip shows it, the picker data carries it with no family, never blank', () => {
  assert.equal(models.chipName('claude-opus-6-0'), 'opus-6-0');
  assert.equal(models.chipName('my-gateway/model-x'), 'my-gateway/model-x');
  assert.equal(models.chipName(''), null);
  assert.equal(models.chipName(undefined), null);
  const current = models.picker('claude-opus-6-0').current;
  assert.deepEqual(current, { family: null, key: null, raw: 'claude-opus-6-0' });
  assert.equal(models.picker('claude-sonnet-5-6').current.family, 'sonnet');
  assert.deepEqual(models.effortsOf('claude-opus-6-0'), ['low', 'medium', 'high', 'xhigh', 'max']);
});

test('a CLI update that adds a version needs one catalogue line: the picker, the argument, the Latest tag and the chip follow', () => {
  const next = models.make([...models.ROWS, ['sonnet', '5.7', '2027-01-10', 2, 10]]);
  const sonnet = next.picker(null).families.find((f) => f.id === 'sonnet');
  assert.deepEqual(sonnet.versions.map((v) => [v.name, v.latest]), [['Sonnet 5.7', true], ['Sonnet 5.6', false], ['Sonnet 5.5', false], ['Sonnet 5', false]]);
  assert.equal(next.argFor('claude-sonnet-5-7'), 'claude-sonnet-5-7');
  assert.equal(next.chipName('claude-sonnet-5-7'), 'Sonnet 5.7');
  assert.equal(models.argFor('claude-sonnet-5-7'), undefined, 'the shipped catalogue is untouched');
});

// ---------- the transcript's confirmation lines ----------

const out = (text) => ({ type: 'user', message: { role: 'user', content: `<local-command-stdout>${text}</local-command-stdout>` } });
const reply = (model, effort) => ({ type: 'assistant', effort, message: { model, usage: { input_tokens: 1 } } });

test('switchOf reads the lines the CLI printed (spike lines of CLI 2.1.348); anything else is not a switch', () => {
  assert.deepEqual(probe.switchOf(out('Set model to `Sonnet 5.5` and saved as your default for new sessions')), { model: 'Sonnet 5.5' });
  assert.deepEqual(probe.switchOf(out('Set model to `Opus 5.5 (default)` for this session only')), { model: 'Opus 5.5 (default)' });
  assert.deepEqual(probe.switchOf(out('Set effort level to xhigh (this session only): Deeper reasoning')), { effort: 'xhigh' });
  assert.deepEqual(probe.switchOf(out('Ultracode on (this session only): dynamic workflows on every task. Effort stays high.')), { ultracode: true });
  assert.deepEqual(probe.switchOf(out('Ultracode off. Effort stays high.')), { ultracode: false });
  for (const text of ["Model 'bogus' not found", 'Unknown option: bogus.', 'Effort level set to auto (this session only)']) assert.equal(probe.switchOf(out(text)), undefined, text);
  assert.equal(probe.switchOf({ type: 'user', message: { content: 'Set model to `Opus 5.5`' } }), undefined, 'a typed prompt is not a confirmation');
  assert.equal(probe.switchOf({ type: 'system', subtype: 'local_command', content: '<local-command-stdout>Ultracode off. Effort stays high.</local-command-stdout>' }).ultracode, false);
  assert.equal(probe.switchOf({ ...out('Ultracode on'), isSidechain: true }), undefined);
});

test('sessionInfo: the newest of the last reply and the last confirmed switch wins, so a switch made in the terminal shows before the next reply', () => {
  assert.equal(probe.sessionInfo([reply('claude-haiku-5-5', 'high')]).model, 'claude-haiku-5-5');
  assert.equal(probe.sessionInfo([reply('claude-haiku-5-5', 'high'), out('Set model to `Sonnet 5.6` and saved as your default for new sessions')]).model, 'Sonnet 5.6');
  assert.equal(probe.sessionInfo([out('Set model to `Sonnet 5.6` for this session only'), reply('claude-sonnet-5-6', 'high')]).model, 'claude-sonnet-5-6');
  assert.equal(probe.sessionInfo([reply('claude-haiku-5-5', 'high'), out('Set effort level to max (this session only): x')]).effort, 'max');
  assert.equal(probe.sessionInfo([out('Ultracode on (this session only)'), reply('claude-haiku-5-5', 'high')]).ultracode, true, 'a reply does not end ultracode');
  assert.equal(probe.sessionInfo([out('Ultracode on'), out('Ultracode off. Effort stays high.')]).ultracode, false);
  assert.equal(probe.sessionInfo([]).ultracode, undefined);
});

// ---------- the CLI's settings file ----------

test('settings: read merges the user file and the project files in the CLI\'s order; write sets one key, keeps the rest and the mode, and never rewrites a file that is not plain JSON', async () => {
  const dir = tempDir('test-models-settings-');
  const config = path.join(dir, 'claude');
  const project = path.join(dir, 'proj');
  fs.mkdirSync(path.join(project, '.claude'), { recursive: true });
  assert.deepEqual(await settings.read({ configDir: config, cwd: project }), {}, 'no file, no key');
  assert.deepEqual(await settings.write({ configDir: config, key: 'switchModelsOnFlag', value: false }), { ok: true });
  assert.equal(fs.statSync(path.join(config, 'settings.json')).mode & 0o777, 0o600);
  fs.writeFileSync(path.join(project, '.claude', 'settings.local.json'), '{"switchModelsOnFlag":true,"ultracode":"yes"}');
  assert.deepEqual(await settings.read({ configDir: config, cwd: project }), { switchModelsOnFlag: true }, 'the local file wins, a non-boolean is ignored');
  fs.writeFileSync(path.join(config, 'settings.json'), '{"model":"opus","env":{"A":"1"}}');
  await settings.write({ configDir: config, key: 'ultracode', value: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(config, 'settings.json'), 'utf8')), { model: 'opus', env: { A: '1' }, ultracode: true });
  assert.deepEqual(await settings.write({ configDir: config, key: 'model', value: true }), { ok: false, reason: 'key' }, 'only the panel\'s keys');
  assert.deepEqual(await settings.write({ configDir: config, key: 'ultracode', value: 'x' }), { ok: false, reason: 'key' });
  for (const bad of ['{ // c\n}', '[1]', 'null', '{"a":']) {
    fs.writeFileSync(path.join(config, 'settings.json'), bad);
    assert.deepEqual(await settings.write({ configDir: config, key: 'ultracode', value: true }), { ok: false, reason: 'parse' }, bad);
    assert.equal(fs.readFileSync(path.join(config, 'settings.json'), 'utf8'), bad, 'left as it was');
  }
  assert.deepEqual(fs.readdirSync(config).filter((n) => n.endsWith('.tmp')), [], 'no temporary file is left');
});

// ---------- the export ----------

async function* lines(list) {
  yield* list;
}

test('export: messages with who and when, tool calls as one line, compaction as its label; thinking, results, meta and side-thread records left out', async () => {
  const records = [
    { type: 'user', timestamp: '2026-12-22T10:00:00.000Z', message: { content: 'Question' } },
    { type: 'user', isMeta: true, message: { content: 'meta' } },
    { type: 'user', message: { content: '<command-name>/model</command-name>' } },
    { type: 'assistant', timestamp: '2026-12-22T10:00:01.000Z', message: { content: [{ type: 'thinking', thinking: 'hidden' }, { type: 'text', text: 'Answer' }, { type: 'tool_use', name: 'Bash', input: { command: 'ls\n-la' } }, { type: 'tool_use', name: 'Mystery', input: {} }] } },
    { type: 'assistant', isSidechain: true, message: { content: 'sub-agent text' } },
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'RESULT' }] } },
    { type: 'system', subtype: 'compact_boundary' },
    { type: 'assistant', message: { content: 'After' } },
  ];
  const { text, markdown, count } = await exporter.render(lines([...records.map((r) => JSON.stringify(r)), '', 'garbage']), { title: 'My session' });
  assert.equal(count, 6);
  assert.equal(text, 'You (2026-12-22 10:00):\nQuestion\n\nAssistant (2026-12-22 10:00):\nAnswer\n\n  [Bash: ls -la]\n\n  [Mystery]\n\n--- Conversation compacted ---\n\nAssistant:\nAfter\n');
  assert.ok(markdown.startsWith('# My session\n\n## You · 2026-12-22 10:00\n\nQuestion\n'));
  assert.doesNotMatch(text + markdown, /hidden|RESULT|sub-agent|meta/);
  assert.deepEqual(await exporter.render(lines([])), { text: '\n', markdown: '\n', count: 0 });
});
