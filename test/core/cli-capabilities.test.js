'use strict';
// What the installed CLI says it can do (src/core/cli-capabilities.js): the picker, the effort levels, the toggles and the commands follow a snapshot, so a new model,
// a removed one or a new command shows with no code change. The fixtures in test/fixtures/cli-capabilities are recorded on CLI 2.1.348 (the real one) and edited to the
// cases the owner named; the discovery runs against a fake process. Evidence of the real runs: .cache/20261222_ui-model/control-*.json, logs-*.txt.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { PassThrough, Writable } = require('stream');
const caps = require('../../src/core/cli-capabilities');
const models = require('../../src/core/models');
const { tempDir, cleanup } = require('./helpers');

/** The shared temporary folder: only read here (to show nothing is made in it), never written; folders of these tests come from tempDir. */
const { tmpdir: sharedTemp } = os;

const POSIX = process.platform !== 'win32';
/** An absolute program path on the machine running the test; no program is ever started (the spawner is a fake). */
const CLAUDE = path.resolve('fake-bin', 'claude');
test.after(cleanup);

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'cli-capabilities');
const fixtures = () => fs.readdirSync(FIXTURES).filter((n) => n.endsWith('.json')).sort().map((n) => ({ file: n, ...JSON.parse(fs.readFileSync(path.join(FIXTURES, n), 'utf8')) }));
const fixture = (name) => fixtures().find((f) => f.file === `${name}.json`);
const snapshotOf = (f) => caps.normalize(f.response, { probes: f.probes, takenAt: 1 });

// ---------- the owner's acceptance test ----------

test('ACCEPTANCE (owner order 2026-12-22): changing only the snapshot fixture, not the code, changes what the user sees', () => {
  const seen = new Set();
  for (const f of fixtures()) {
    const snapshot = snapshotOf(f);
    if (f.expect.usable === false) {
      assert.equal(snapshot === undefined || snapshot.models.length === 0, true, `${f.file}: no usable model list`);
      assert.equal(caps.pickerOf(snapshot, 'claude-sonnet-5-5').source, 'seed', `${f.file}: the seed catalogue answers`);
      continue;
    }
    const picker = caps.pickerOf(snapshot, f.current);
    assert.equal(picker.source, 'cli', f.file);
    assert.equal(picker.default.description, f.expect.default, `${f.file}: the Default row says what the CLI says`);
    assert.deepEqual(Object.fromEntries(picker.families.map((x) => [x.id, x.versions.map((v) => v.name)])), f.expect.families, `${f.file}: families and versions`);
    for (const [family, name] of Object.entries(f.expect.latest)) assert.equal(picker.families.find((x) => x.id === family).versions.find((v) => v.latest).name, name, `${f.file}: Latest of ${family}`);
    assert.deepEqual(picker.other.map((o, i) => Object.fromEntries(Object.keys(f.expect.other[i] || {}).map((k) => [k, o[k]]))), f.expect.other, `${f.file}: models under Other`);
    assert.equal(picker.other.length, f.expect.other.length, `${f.file}: none hidden`);
    assert.equal(picker.current.key, f.expect.currentKey, `${f.file}: the checked row`);
    if (f.expect.currentRaw) assert.equal(picker.current.raw, f.expect.currentRaw, `${f.file}: the raw id of a model the CLI does not offer`);
    assert.deepEqual(caps.effortsFor(snapshot, f.current), f.expect.efforts, `${f.file}: the slider offers exactly the CLI's levels`);
    const toggles = caps.togglesOf(snapshot, f.current);
    assert.deepEqual([toggles.ultracode, toggles.fast.available, toggles.fallback], [f.expect.toggles.ultracode, f.expect.toggles.fast, f.expect.toggles.fallback], `${f.file}: toggles`);
    const accepted = caps.acceptedModelValues(snapshot);
    for (const value of f.expect.accepted) assert.equal(accepted.has(value), true, `${f.file}: accepts ${value}`);
    for (const value of f.expect.refused) assert.equal(accepted.has(value), false, `${f.file}: refuses ${value}`);
    for (const [name, price] of Object.entries(f.expect.prices || {})) assert.equal(picker.families.flatMap((x) => x.versions).find((v) => v.name === name).price, price, `${f.file}: price of ${name}`);
    seen.add(JSON.stringify([picker.families.map((x) => x.versions.map((v) => v.name)), picker.other.length, f.expect.efforts, f.expect.toggles]));
  }
  assert.ok(seen.size >= 5, 'the fixtures differ in what the user sees: five or more distinct pickers from one code path');
});

test('the same code, two fixtures: a version the account lost leaves the picker and the current model shows as not offered; a new family and version appear', () => {
  const before = caps.pickerOf(snapshotOf(fixture('real-cli-2.1.348')), 'claude-sonnet-5-6');
  const after = caps.pickerOf(snapshotOf(fixture('model-taken-down')), 'claude-sonnet-5-6');
  assert.equal(before.families.find((f) => f.id === 'sonnet').versions[0].name, 'Sonnet 5.6');
  assert.equal(after.families.find((f) => f.id === 'sonnet').versions[0].name, 'Sonnet 5.5');
  assert.deepEqual([before.current.key, after.current.key, after.current.raw], ['claude-sonnet-5-6', null, 'claude-sonnet-5-6'], 'a model that is gone is not checked under another name');
  const grown = caps.pickerOf(snapshotOf(fixture('new-family-and-version')), 'claude-mythos-5-2');
  assert.deepEqual(grown.families.map((f) => f.id), ['opus', 'fable', 'sonnet', 'haiku', 'mythos']);
});

test('a version the seed catalogue lists but the CLI has not confirmed is not offered (the account may not have it), and a value the CLI never reported is refused', () => {
  const snapshot = snapshotOf(fixture('real-cli-2.1.348'));
  assert.equal(models.argFor('claude-opus-5'), 'claude-opus-5', 'the seed lists it');
  assert.equal(caps.acceptedModelValues(snapshot).has('claude-opus-5'), false, 'the snapshot does not');
  assert.deepEqual(caps.pickerOf(snapshot, null).families.find((f) => f.id === 'opus').versions.map((v) => v.name), ['Opus 5.6', 'Opus 5.5']);
});

test('a price comes from the CLI\'s own words; a version the CLI did not describe takes the seed price by id, or none (never invented)', () => {
  const picker = caps.pickerOf(snapshotOf(fixture('real-cli-2.1.348')), null);
  const haiku = picker.families.find((f) => f.id === 'haiku');
  assert.equal(haiku.versions[0].price, '$0.10/$0.50 per Mtok ($0.50/$2.50 for prompts over 100k)');
  assert.equal(haiku.versions[1].price, '', 'Haiku 4.5 is in no seed entry: no price');
  assert.equal(picker.families.find((f) => f.id === 'sonnet').versions[0].price, '$2/$10 per Mtok', 'Sonnet 5.6 from the seed, by id');
});

// ---------- model ids ----------

test('parseModelId reads the shapes of the CLI tolerantly and gives null, never a guess, for the rest', () => {
  const cases = [
    ['claude-sonnet-5-6', 'sonnet', '5.6', null], ['claude-opus-4-1-20250805', 'opus', '4.1', null], ['claude-fable-5', 'fable', '5', null], ['sonnet[1m]', 'sonnet', null, '1m'],
    ['claude-sonnet-5-5[1m]', 'sonnet', '5.5', '1m'], ['claude-3-5-sonnet-20241022', 'sonnet', '3.5', null], ['claude-mythos-5-2', 'mythos', '5.2', null], ['default', 'default', null, null],
    ['OPUSPLAN', 'opusplan', null, null], ['claude-haiku-5-10', 'haiku', '5.10', null],
  ];
  for (const [raw, family, version, window] of cases) {
    const parsed = caps.parseModelId(raw);
    assert.deepEqual([parsed.family, parsed.version, parsed.window], [family, version, window], raw);
  }
  for (const bad of ['', '  ', 'org/team-model-v2', 'a b', 'claude-', '5-6', undefined, null, 5, {}]) assert.equal(caps.parseModelId(bad), null, String(bad));
  assert.ok(caps.compareVersions('5.10', '5.9') > 0 && caps.compareVersions('5', '5.1') < 0 && caps.compareVersions('5', '5.0') === 0 && caps.compareVersions('', '1') < 0);
});

test('normalize keeps only what the panel uses: no account name, e-mail or token, a hash of the account, and a malformed answer is refused', () => {
  const f = fixture('real-cli-2.1.348');
  const response = { ...f.response, account: { email: 'person@example.com', organization: 'Some Org', subscriptionType: 'max', tokenSource: 'oauth', apiProvider: 'firstParty' }, extra: { secret: 'sk-ant-not-real' } };
  const snapshot = caps.normalize(response, { probes: [] });
  const text = JSON.stringify(snapshot);
  assert.doesNotMatch(text, /person@example|Some Org|sk-ant|secret/);
  assert.match(snapshot.account.hash, /^[0-9a-f]{12}$/);
  assert.notEqual(snapshot.account.hash, caps.normalize({ ...response, account: { ...response.account, email: 'other@example.com' } }).account.hash, 'another account, another hash');
  for (const bad of [undefined, null, 'x', [], {}, { models: 'none' }]) assert.equal(caps.normalize(bad), undefined, JSON.stringify(bad));
  assert.deepEqual(caps.normalize({ models: [{ value: '' }, null, 5, { displayName: 'x' }] }).models, [], 'rows without a value are dropped');
});

test('the commands of the CLI are listed with their description and hint; a name that is not a command word is dropped', () => {
  const snapshot = snapshotOf(fixture('real-cli-2.1.348'));
  const model = snapshot.commands.find((c) => c.name === 'model');
  assert.deepEqual([model.description, model.hint], ['Set the AI model for Claude Code', '<model>']);
  const odd = caps.normalize({ models: [], commands: [{ name: '/ok-name', description: 'd' }, { name: 'bad name' }, { name: '../x' }, 5] });
  assert.deepEqual(odd.commands.map((c) => c.name), ['ok-name']);
});

// ---------- candidates and verdicts ----------

test('candidateIds: the next versions of every family first, then the seed newest first; the ids the rows resolve to and their aliases are not asked', () => {
  const snapshot = snapshotOf(fixture('real-cli-2.1.348'));
  const ids = caps.candidateIds(snapshot.models);
  assert.deepEqual(ids.slice(0, 8), ['claude-opus-5-6', 'claude-opus-6', 'claude-fable-5-3', 'claude-fable-6', 'claude-sonnet-5-6', 'claude-sonnet-6', 'claude-haiku-5-6', 'claude-haiku-6']);
  for (const known of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2', 'opus', 'default']) assert.equal(ids.includes(known), false, known);
  assert.equal(new Set(ids).size, ids.length);
});

test('probeVerdict: a refusal about the model is no, a success is yes, an error that says nothing about the model proves nothing', () => {
  assert.equal(caps.probeVerdict({ subtype: 'success', response: { model: 'x' } }), true);
  assert.equal(caps.probeVerdict({ subtype: 'error', error: 'API error: 503 The model claude-sonnet-9-9 is not available on any Claude account right now' }), false);
  assert.equal(caps.probeVerdict({ subtype: 'error', error: "Model 'x' not found" }), false);
  assert.equal(caps.probeVerdict({ subtype: 'error', error: 'Unable to validate model: Could not resolve authentication method' }), undefined);
  assert.equal(caps.probeVerdict({ subtype: 'error' }), undefined);
  assert.equal(caps.probeVerdict(undefined), undefined);
});

// ---------- the effort levels and the toggles ----------

test('the effort levels are the current model\'s own; a model without effort has none; an unknown model takes its family\'s row, else the default row\'s', () => {
  const real = snapshotOf(fixture('real-cli-2.1.348'));
  assert.deepEqual(caps.effortsFor(real, 'claude-sonnet-5-6'), ['low', 'medium', 'high', 'xhigh', 'max'], 'a version of a family without its own row takes the family row');
  const grown = snapshotOf(fixture('new-family-and-version'));
  assert.deepEqual(caps.effortsFor(grown, 'claude-mythos-5-2'), ['medium', 'high', 'max']);
  assert.deepEqual(caps.effortsFor(snapshotOf(fixture('model-without-effort')), 'claude-haiku-5-5'), []);
  assert.deepEqual(caps.effortsFor(real, 'org/unknown'), ['low', 'medium', 'high', 'xhigh', 'max'], 'the default row\'s levels');
  assert.deepEqual(caps.effortsFor(undefined, 'claude-sonnet-5-5'), ['low', 'medium', 'high', 'xhigh', 'max'], 'no snapshot: the seed');
});

test('toggles: Ultracode follows the /effort hint, Fast mode the model and the account, the flagged-message switch /config; no snapshot shows all but Fast mode (our addition: only when the CLI offers it)', () => {
  assert.deepEqual(caps.togglesOf(undefined, null), { ultracode: true, fast: { available: true, reason: '', listed: false }, fallback: true, effort: true });
  const real = snapshotOf(fixture('real-cli-2.1.348'));
  assert.equal(caps.togglesOf(real, 'claude-opus-5-5').fast.listed, true, 'Opus supports fast mode');
  assert.equal(caps.togglesOf(real, 'claude-sonnet-5-5').fast.listed, false, 'Sonnet does not');
  assert.equal(caps.togglesOf(real, 'claude-opus-5-5').fast.available, false, 'the account says why it is off (sdk_opt_in_required)');
  assert.equal(caps.togglesOf(real, 'claude-opus-5-5').fast.reason, 'sdk_opt_in_required');
  assert.deepEqual([caps.togglesOf(snapshotOf(fixture('older-cli')), null).ultracode, caps.togglesOf(snapshotOf(fixture('older-cli')), null).fallback], [false, false]);
});

// ---------- discovery against a fake process ----------

/** A stand-in for the CLI: answers the control requests from `script(request, reply)`; records the spawn and every request. */
function fakeCli(script) {
  const record = { spawns: [], requests: [], killed: [] };
  const spawner = (command, args, options) => {
    record.spawns.push({ command, args, options });
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.kill = (signal) => {
      record.killed.push(signal);
      setImmediate(() => child.emit('close'));
    };
    const reply = (request_id, subtype, payload) => child.stdout.write(`${JSON.stringify({ type: 'control_response', response: { subtype, request_id, ...(subtype === 'success' ? { response: payload } : { error: payload }) } })}\n`);
    child.stdin = new Writable({
      write(chunk, encoding, callback) {
        for (const line of chunk.toString().split('\n').filter(Boolean)) {
          const request = JSON.parse(line);
          record.requests.push(request);
          script(request, reply, options);
        }
        callback();
      },
    });
    return child;
  };
  return { spawner, record };
}

/** The script of a healthy CLI for fixture `f`: `initialize` answers the recorded response, `set_model` the probes. */
const healthy = (f) => (request, reply) => {
  if (request.request.subtype === 'initialize') reply(request.request_id, 'success', f.response);
  else if ((f.probes || []).some((p) => p.ok && p.id === request.request.model)) reply(request.request_id, 'success', { model: request.request.model });
  else reply(request.request_id, 'error', `API error: 503 The model ${request.request.model} is not available on any Claude account right now`);
};

const storageOf = (name) => {
  const base = tempDir(`test-caps-${name}-`);
  const dir = path.join(base, 'globalStorage', 'vibeskoding.familiar', 'cli-discovery');
  return { base, dir, home: base };
};

test('discover: runs inert in the extension\'s private folder (not the shared temporary folder), asks initialize then the probes, and leaves the folder empty', async () => {
  const real = fixture('real-cli-2.1.348');
  const { dir, home } = storageOf('ok');
  const cli = fakeCli((request, reply, options) => {
    // A run may write into its working folder: whatever it leaves must be gone afterwards.
    if (request.request.subtype === 'initialize') fs.writeFileSync(path.join(options.cwd, 'stray.txt'), 'x');
    healthy(real)(request, reply);
  });
  const early = [];
  const snapshot = await caps.discover({ claudePath: CLAUDE, cwd: dir, home, spawner: cli.spawner, clock: () => 7, onInitial: (s) => early.push(s) });
  assert.equal(cli.record.spawns.length, 1);
  const { command, args, options } = cli.record.spawns[0];
  assert.equal(command, CLAUDE);
  assert.equal(options.cwd, dir, 'the folder the service passed');
  assert.notEqual(options.cwd, sharedTemp());
  assert.equal(path.dirname(options.cwd).startsWith(sharedTemp()) && path.resolve(options.cwd) === sharedTemp(), false);
  assert.deepEqual(args.slice(0, 9), ['-p', '--safe-mode', '--setting-sources', 'user', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--tools', ''], 'the inert flags come first: no hooks, no project settings, no MCP server, no tool');
  assert.deepEqual(args.slice(9), ['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence']);
  assert.deepEqual(cli.record.requests.slice(0, 1).map((r) => r.request.subtype), ['initialize']);
  assert.ok(cli.record.requests.slice(1).every((r) => r.request.subtype === 'set_model'), 'only control requests: no user message, no model turn');
  assert.equal(early.length, 1, 'the snapshot without versions is handed over as soon as initialize answers');
  assert.deepEqual(early[0].probes, []);
  assert.equal(snapshot.takenAt, 7);
  assert.deepEqual(snapshot.probes.filter((p) => p.ok).map((p) => p.id).sort(), ['claude-opus-5-6', 'claude-sonnet-5-6'], 'the candidates the CLI confirmed');
  assert.deepEqual(cli.record.killed, ['SIGTERM'], 'the process is stopped');
  assert.deepEqual(fs.readdirSync(dir), [], 'the folder stays empty: nothing a run wrote is left');
  if (POSIX) assert.equal(fs.statSync(dir).mode & 0o777, 0o700, 'created private, never opened up');
});

test('discover: only an absolute program path is started; a bare or relative name starts nothing and touches no folder', async () => {
  const { dir, home } = storageOf('relative');
  const cli = fakeCli(healthy(fixture('real-cli-2.1.348')));
  for (const claudePath of [undefined, '', 'claude', 'claude.exe', './claude', '.\\claude.exe', 'bin/claude']) {
    await assert.rejects(caps.discover({ claudePath, cwd: dir, home, spawner: cli.spawner }), { code: 'EPROGRAM' }, String(claudePath));
  }
  assert.equal(cli.record.spawns.length, 0);
  assert.equal(fs.existsSync(dir), false, 'the discovery folder was not even created');
  await caps.discover({ claudePath: CLAUDE, cwd: dir, home, spawner: cli.spawner });
  assert.equal(cli.record.spawns.length, 1, 'the absolute path is started');
});

test('discover: an npm claude.cmd install on Windows runs as node with the entry script and the same arguments, never through cmd.exe', async () => {
  const npm = 'C:\\Users\\x\\AppData\\Roaming\\npm';
  const lookup = {
    platform: 'win32', env: { Path: '' }, exists: (file) => file === `${npm}\\node.exe`,
    readFile: async () => Buffer.from('@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n'),
  };
  const { dir, home } = storageOf('shim');
  const cli = fakeCli(healthy(fixture('real-cli-2.1.348')));
  await caps.discover({ claudePath: `${npm}\\claude.cmd`, cwd: dir, home, spawner: cli.spawner, lookup });
  const [{ command, args, options }] = cli.record.spawns;
  assert.equal(command, `${npm}\\node.exe`);
  assert.deepEqual(args, [`${npm}\\node_modules\\@anthropic-ai\\claude-code\\cli.js`, ...caps.INERT_ARGS]);
  assert.equal(options.cwd, dir);
  assert.ok(!options.shell, 'no shell');

  // A launcher that cannot be run safely starts nothing; the absolute-path rule holds for it too.
  const broken = fakeCli(() => undefined);
  const unreadable = { ...lookup, readFile: async () => Buffer.from('@echo hi & calc') };
  await assert.rejects(caps.discover({ claudePath: `${npm}\\claude.cmd`, cwd: dir, home, spawner: broken.spawner, lookup: unreadable }), { code: 'ESHIM' });
  await assert.rejects(caps.discover({ claudePath: 'claude.cmd', cwd: dir, home, spawner: broken.spawner, lookup }), { code: 'EPROGRAM' });
  assert.equal(broken.record.spawns.length, 0);
});

test('discover: a planted .claude, CLAUDE.md or .mcp.json in the folder stops the run before the CLI is started; nothing is repaired or deleted', async () => {
  for (const name of ['.claude', 'CLAUDE.md', 'CLAUDE.local.md', '.mcp.json']) {
    const { dir, home } = storageOf('planted');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, name), 'planted');
    const cli = fakeCli(() => undefined);
    await assert.rejects(caps.discover({ claudePath: CLAUDE, cwd: dir, home, spawner: cli.spawner }), { code: 'EPLANTED' }, name);
    assert.equal(cli.record.spawns.length, 0, `${name}: the CLI never ran`);
    assert.equal(fs.readFileSync(path.join(dir, name), 'utf8'), 'planted', `${name}: left as found`);
  }
});

test('discover: a planted .claude in /tmp (the shared folder) has no effect, because the run is never there', async () => {
  const planted = path.join(sharedTemp(), '.claude');
  const had = fs.existsSync(planted);
  const { dir, home } = storageOf('tmp');
  const cli = fakeCli(healthy(fixture('real-cli-2.1.348')));
  await caps.discover({ claudePath: CLAUDE, cwd: dir, home, spawner: cli.spawner });
  assert.equal(path.resolve(cli.record.spawns[0].options.cwd) === path.resolve(sharedTemp()), false);
  assert.equal(fs.existsSync(planted), had, 'nothing was created in the shared folder either');
});

test('discover: a folder that is a link, open to others or not ours is refused and not repaired; a parent that holds a .claude others can write is refused', async () => {
  const cli = fakeCli(() => undefined);
  // Windows has no permission bits: the "open to others" rules exist on POSIX only, the link rule on every platform.
  if (POSIX) {
    const open = storageOf('open');
    fs.mkdirSync(open.dir, { recursive: true });
    fs.chmodSync(open.dir, 0o755);
    await assert.rejects(caps.discover({ claudePath: CLAUDE, cwd: open.dir, home: open.home, spawner: cli.spawner }), { code: 'EPRIVATE' });
    assert.equal(fs.statSync(open.dir).mode & 0o777, 0o755, 'not repaired silently');
  }

  const link = storageOf('link');
  const target = path.join(link.base, 'elsewhere');
  fs.mkdirSync(target, { mode: 0o700 });
  fs.mkdirSync(path.dirname(link.dir), { recursive: true });
  fs.symlinkSync(target, link.dir);
  await assert.rejects(caps.discover({ claudePath: CLAUDE, cwd: link.dir, home: link.home, spawner: cli.spawner }), { code: 'EPRIVATE' });

  const parent = storageOf('parent');
  fs.mkdirSync(path.join(parent.base, 'globalStorage', '.claude'), { recursive: true });
  fs.chmodSync(path.join(parent.base, 'globalStorage', '.claude'), 0o777);
  if (POSIX) await assert.rejects(caps.discover({ claudePath: CLAUDE, cwd: parent.dir, home: parent.home, spawner: cli.spawner }), { code: 'EPARENT' });
  fs.chmodSync(path.join(parent.base, 'globalStorage', '.claude'), 0o700);
  await caps.discover({ claudePath: CLAUDE, cwd: parent.dir, home: parent.home, spawner: fakeCli(healthy(fixture('real-cli-2.1.348'))).spawner });

  for (const bad of [undefined, '', 'relative/dir']) await assert.rejects(caps.discover({ claudePath: CLAUDE, cwd: bad, spawner: cli.spawner }), { code: 'EPRIVATE' }, `no default folder: ${bad}`);
  assert.equal(cli.record.spawns.length, 0);
});

test('discover: no answer in time fails and stops the process; an answer with no model list fails; a process that ends early fails; the folder is empty after each', async () => {
  for (const [name, script, code] of [
    ['silence', () => undefined, 'ETIMEOUT'],
    ['no list', (request, reply) => reply(request.request_id, 'success', { models: 'none' }), 'ENOLIST'],
    ['refusal', (request, reply) => reply(request.request_id, 'error', 'not logged in'), 'ENOLIST'],
  ]) {
    const { dir, home } = storageOf(name.replace(' ', '-'));
    const cli = fakeCli((request, reply, options) => {
      fs.writeFileSync(path.join(options.cwd, 'leftover'), 'x');
      script(request, reply);
    });
    await assert.rejects(caps.discover({ claudePath: CLAUDE, cwd: dir, home, spawner: cli.spawner, timeoutMs: 80 }), { code }, name);
    assert.deepEqual(cli.record.killed, ['SIGTERM'], `${name}: stopped`);
    assert.deepEqual(fs.readdirSync(dir), [], `${name}: folder empty`);
  }
  const { dir, home } = storageOf('early');
  const ends = (spawner) => (...a) => {
    const child = spawner(...a);
    setImmediate(() => child.emit('close'));
    return child;
  };
  await assert.rejects(caps.discover({ claudePath: CLAUDE, cwd: dir, home, spawner: ends(fakeCli(() => undefined).spawner), timeoutMs: 500 }), { code: 'EEND' });
  await assert.rejects(caps.discover({ claudePath: CLAUDE, cwd: dir, home, spawner: () => { throw Object.assign(new Error('no such program'), { code: 'ENOENT' }); } }), { code: 'ENOENT' });
});

test('discover: probes that run out of time keep what was answered, and the answers that decide nothing (no credentials) are left out', async () => {
  const real = fixture('real-cli-2.1.348');
  const { dir, home } = storageOf('budget');
  let asked = 0;
  const cli = fakeCli((request, reply) => {
    if (request.request.subtype === 'initialize') return reply(request.request_id, 'success', real.response);
    asked += 1;
    if (asked === 1) return reply(request.request_id, 'success', { model: request.request.model });
    if (asked === 2) return reply(request.request_id, 'error', 'Unable to validate model: Could not resolve authentication method');
    if (asked === 3) return reply(request.request_id, 'error', 'API error: 503 The model x is not available on any Claude account');
    return undefined;
  });
  const snapshot = await caps.discover({ claudePath: CLAUDE, cwd: dir, home, spawner: cli.spawner, probeMs: 80 });
  assert.equal(snapshot.probes.length, 2, 'one yes and one no; the unanswered ones and the one that decided nothing are absent');
  assert.deepEqual(snapshot.probes.map((p) => p.ok), [true, false]);
});

// ---------- the cached, refreshed snapshot ----------

const memento = () => {
  const store = new Map();
  return { store, get: (k) => store.get(k), update: async (k, v) => { store.set(k, JSON.parse(JSON.stringify(v))); } };
};
const makeService = (options = {}) => {
  const state = { now: 1000000, runs: 0, logs: [], version: '2.1.348', fixtureName: 'real-cli-2.1.348', fail: false, hold: undefined };
  const run = async ({ cwd, onInitial }) => {
    state.runs += 1;
    state.cwds = [...(state.cwds || []), cwd];
    if (state.hold) await state.hold;
    if (state.fail) throw Object.assign(new Error('boom'), { code: 'EBOOM' });
    const f = fixture(state.fixtureName);
    const snapshot = caps.normalize({ ...f.response, claude_code_version: state.version }, { probes: f.probes, takenAt: state.now });
    if (onInitial) await onInitial({ ...snapshot, probes: [] });
    return snapshot;
  };
  const store = options.memento || memento();
  const service = new caps.CapabilityService({ claudePath: () => 'claude', discoveryDir: () => '/storage/cli-discovery', memento: store, run, clock: () => state.now, log: (line) => state.logs.push(line), cliVersion: () => state.version, ...options.extra });
  return { service, state, store };
};

test('service: one run at a time, the folder is passed explicitly, and the answer is kept in memory and in the extension\'s storage', async () => {
  const { service, state, store } = makeService();
  let release;
  state.hold = new Promise((resolve) => { release = resolve; });
  const a = service.refresh();
  const b = service.refresh();
  const c = service.refresh();
  assert.equal(a, b);
  assert.equal(b, c, 'the same promise: one in flight');
  release();
  await a;
  assert.equal(state.runs, 1);
  assert.deepEqual(state.cwds, ['/storage/cli-discovery']);
  assert.equal(service.snapshot().models.length, 5);
  assert.equal(store.get(caps.CACHE_KEY).cliVersion, '2.1.348');
});

test('service: a refresh is due when none was made, when the CLI version changed, and after 30 minutes; not before (fake clock)', async () => {
  const { service, state } = makeService();
  assert.equal(service.due(), true);
  await service.refresh();
  assert.equal(state.runs, 1);
  state.now += 29 * 60 * 1000;
  await service.refresh();
  assert.equal(state.runs, 1, 'not due at 29 minutes');
  state.now += 60 * 1000 + 1;
  await service.refresh();
  assert.equal(state.runs, 2, 'due at 30 minutes');
  state.version = '2.1.349';
  assert.equal(service.snapshot(), undefined, 'a snapshot of another CLI version is not used');
  assert.equal(service.due(), true);
  await service.refresh();
  assert.equal(state.runs, 3, 'a new CLI version asks at once');
  assert.equal(service.snapshot().cliVersion, '2.1.349');
});

test('service: the cache of the last run is used at the next start (no wait for the CLI), but only for the installed CLI version', async () => {
  const first = makeService();
  await first.service.refresh();
  const second = makeService({ memento: first.store });
  assert.equal(second.service.snapshot().models.length, 5, 'ready before any run');
  assert.equal(second.state.runs, 0);
  const other = makeService({ memento: first.store });
  other.state.version = '2.5.0';
  assert.equal(other.service.snapshot(), undefined);
  const broken = memento();
  broken.store.set(caps.CACHE_KEY, { v: 99, models: 5 });
  assert.equal(makeService({ memento: broken }).service.snapshot(), undefined, 'a cache of another shape is ignored');
});

test('service: a failed discovery fails closed: the last snapshot stays, or none (the seed), one quiet log line, no throw', async () => {
  const { service, state } = makeService();
  state.fail = true;
  assert.equal(await service.refresh(), undefined);
  assert.deepEqual(state.logs, ['cli capabilities: discovery failed (EBOOM); using the seed catalogue']);
  assert.equal(caps.pickerOf(service.snapshot(), 'claude-sonnet-5-5').source, 'seed');
  state.fail = false;
  await service.refresh({ force: true });
  assert.equal(service.snapshot().models.length, 5);
  state.fail = true;
  assert.equal((await service.refresh({ force: true })).models.length, 5, 'the last good snapshot survives a later failure');
  assert.match(state.logs.at(-1), /using the last snapshot/);
});

test('service: listeners hear only a change (a new model, a removed one), not a repeat of the same answer; the early snapshot of a run is adopted at once', async () => {
  const { service, state } = makeService();
  const heard = [];
  service.onChange((s) => heard.push(s.models.length));
  await service.refresh();
  assert.ok(heard.length >= 1);
  const count = heard.length;
  state.now += 31 * 60 * 1000;
  await service.refresh();
  assert.equal(heard.length, count, 'the same answer later changes nothing for the page');
  state.fixtureName = 'new-family-and-version';
  state.now += 31 * 60 * 1000;
  await service.refresh();
  assert.ok(heard.length > count, 'a new family is a change');
  assert.equal(service.snapshot().models.some((m) => m.value === 'mythos'), true);
});

test('service: a run that did not answer every probe keeps the earlier verdict of an id it did not ask, and replaces one it did', async () => {
  const { service, state } = makeService();
  await service.refresh();
  assert.equal(service.snapshot().probes.some((p) => p.id === 'claude-sonnet-5-6' && p.ok), true);
  state.fixtureName = 'model-taken-down';
  state.now += 31 * 60 * 1000;
  await service.refresh();
  assert.equal(service.snapshot().probes.find((p) => p.id === 'claude-sonnet-5-6').ok, false, 'answered again: replaced');
});

test('service: nothing secret is stored: the cache holds no e-mail, organisation, token or path', async () => {
  const store = memento();
  const { state } = makeService({ memento: store });
  const f = fixture('real-cli-2.1.348');
  const run = async () => caps.normalize({ ...f.response, account: { email: 'person@example.com', organization: 'Some Org', subscriptionType: 'max', tokenSource: 'oauth', apiProvider: 'firstParty' }, secret: 'sk-ant-x', cwd: '/home/someone/project' }, { probes: f.probes, takenAt: state.now });
  const service2 = new caps.CapabilityService({ claudePath: () => 'claude', discoveryDir: () => '/s', memento: store, run, clock: () => state.now, cliVersion: () => state.version });
  await service2.refresh({ force: true });
  const text = JSON.stringify(store.get(caps.CACHE_KEY));
  assert.doesNotMatch(text, /person@example|Some Org|sk-ant|\/home\/someone/);
});

test('a real run leaves nothing behind: no file in the folder, none in the shared temporary folder, and the service never reads or writes outside its folder', async () => {
  const before = fs.readdirSync(sharedTemp()).sort();
  const { dir, home } = storageOf('clean');
  const cli = fakeCli(healthy(fixture('real-cli-2.1.348')));
  await caps.discover({ claudePath: CLAUDE, cwd: dir, home, spawner: cli.spawner });
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.deepEqual(fs.readdirSync(sharedTemp()).sort().filter((n) => !before.includes(n) && n.startsWith('familiar-cap')), [], 'no familiar-cap folder in /tmp');
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'core', 'cli-capabilities.js'), 'utf8');
  assert.doesNotMatch(source, /mkdtemp|cwd = os\.tmpdir|cwd: os\.tmpdir/, 'the shared temporary folder is never the working folder');
  assert.doesNotMatch(source, /console\./);
});

test('dispose stops a discovery in flight: its CLI is ended and no timer is left armed', async () => {
  const { dir, home } = storageOf('stopped');
  let asked;
  const initialize = new Promise((resolve) => { asked = resolve; });
  const cli = fakeCli(() => asked());
  const stopping = new AbortController();
  const running = caps.discover({ claudePath: CLAUDE, cwd: dir, home, spawner: cli.spawner, signal: stopping.signal });
  await initialize;
  stopping.abort();
  await assert.rejects(running, { code: 'EABORT' });
  assert.deepEqual(cli.record.killed, ['SIGTERM']);
  await assert.rejects(caps.discover({ claudePath: CLAUDE, cwd: dir, home, spawner: cli.spawner, signal: stopping.signal }), { code: 'EABORT' });
  assert.equal(cli.record.spawns.length, 1, 'nothing is started after the stop');
  let given;
  const service = new caps.CapabilityService({ claudePath: () => CLAUDE, discoveryDir: () => dir, run: async (options) => { given = options.signal; return new Promise(() => {}); } });
  service.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  service.dispose();
  assert.equal(given.aborted, true, 'the service passes its stop to the run');
});

test('a refresh forced while one runs is run once more after it, also when several force it', async () => {
  const releases = [];
  const service = new caps.CapabilityService({
    claudePath: () => 'claude', discoveryDir: () => '/s', memento: { get: () => undefined, update: async () => {} },
    run: () => new Promise((resolve, reject) => { releases.push(() => reject(new Error('no CLI'))); }),
  });
  const first = service.refresh({ force: true });
  const second = service.refresh({ force: true });
  const third = service.refresh({ force: true });
  assert.equal(releases.length, 1);
  releases[0]();
  await first;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(releases.length, 2);
  releases[1]();
  await Promise.all([second, third]);
  assert.equal(releases.length, 2);
  service.dispose();
});
