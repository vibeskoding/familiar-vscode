'use strict';
// Smoke test: the shipped pieces work together outside VS Code.
//   1. every src/core module loads without reaching `vscode` (checked in a clean child process);
//   2. a fake ~/.claude tree goes through the public core API: list, delete, list trash, restore;
//   3. the BUILT dist/extension.js activates against the fake editor, registers exactly the contributed commands and
//      leaves no timer armed once disposed (skipped with a message when `npm run build` has not run).
// Everything lives under <repo>/.cache/test-smoke-*; the real ~/.claude is never read or written. Paths use `path`
// only, so the test runs unchanged on Linux, macOS and Windows.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const Module = require('module');
const path = require('path');
const { execFileSync } = require('child_process');
const { setTimeout: delay } = require('node:timers/promises');

const REPO = path.resolve(__dirname, '..', '..');
const CORE_DIR = path.join(REPO, 'src', 'core');
const DIST = path.join(REPO, 'dist', 'extension.js');
const MANIFEST = require(path.join(REPO, 'package.json'));
const { createFake, installFake, createContext } = require('../vscode/fake-vscode');
const { spyOnTimers, waitFor } = require('../vscode/harness');

const SCRATCH_PREFIX = 'test-smoke-';
const SETTLE_MS = 150;
const DELETED_AT = Date.UTC(2026, 11, 19, 0, 0, 0);
const TRASH_FOLDER = 'familiar-20261219T000000Z';
const CORE_MODULES = fs.readdirSync(CORE_DIR).filter((n) => n.endsWith('.js')).sort();

// Three sessions in one folder, one per title source, and a Unicode folder name (Windows path rules included).
const SESSION = {
  custom: '3f2a9c10-5b7d-4e21-8a64-0c9d1e7b2a55',
  ai: '8d41e6b2-90af-4c3e-b5d7-12ea4f6c9b01',
  prompt: 'c7b05d93-1e48-4f6a-9d2c-6a3b8e0f4d17',
};
const JOB_ID = '5a1c9e07';
const UNICODE_TITLE = 'Ünïcödé 日本語 résumé ✓';
const CUSTOM_PROMPT = 'Smoke prompt for the custom-titled session';

let scratch;
let configDir;
let workDir;
const previousConfigDir = process.env.CLAUDE_CONFIG_DIR;

const transcriptOf = (sessionId) => path.join(configDir, 'projects', encode(workDir), `${sessionId}.jsonl`);
const encode = (dir) => dir.replace(/[^A-Za-z0-9]/g, '-');

function put(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

const jsonl = (...records) => `${records.map((r) => JSON.stringify(r)).join('\n')}\n`;
const promptRecord = (text) => ({ type: 'user', cwd: workDir, message: { role: 'user', content: text } });
const replyRecord = (text) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });

/** The files the delete must move and the restore must bring back, relative to configDir with their exact content. */
function sessionFiles() {
  const enc = encode(workDir);
  return {
    [`projects/${enc}/${SESSION.custom}.jsonl`]: fs.readFileSync(transcriptOf(SESSION.custom), 'utf8'),
    [`projects/${enc}/${SESSION.custom}/subagents/agent-1.jsonl`]: 'subagent transcript',
    [`jobs/${JOB_ID}/state.json`]: JSON.stringify({ sessionId: SESSION.custom, state: 'done' }),
    [`session-env/${SESSION.custom}/hook.sh`]: 'echo smoke',
    [`file-history/${SESSION.custom}/abc123@v1`]: 'file history',
    [`tasks/${SESSION.custom}/1.json`]: '{"id":"1"}',
  };
}

/** True when every file of `files` (rel path to content) exists under configDir with that content. */
function allPresent(files) {
  return Object.entries(files).every(([rel, body]) => {
    const file = path.join(configDir, ...rel.split('/'));
    return fs.existsSync(file) && fs.readFileSync(file, 'utf8') === body;
  });
}

test.before(() => {
  fs.mkdirSync(path.join(REPO, '.cache'), { recursive: true });
  scratch = fs.mkdtempSync(path.join(REPO, '.cache', SCRATCH_PREFIX));
  configDir = path.join(scratch, 'claude-config');
  workDir = path.join(scratch, 'work', 'Prøject 项目');
  fs.mkdirSync(workDir, { recursive: true });
  process.env.CLAUDE_CONFIG_DIR = configDir;

  put(transcriptOf(SESSION.custom), jsonl(
    promptRecord(CUSTOM_PROMPT),
    replyRecord('done'),
    { type: 'ai-title', aiTitle: 'AI title that loses' },
    { type: 'custom-title', customTitle: UNICODE_TITLE },
  ));
  put(transcriptOf(SESSION.ai), jsonl(
    promptRecord('Prompt that loses to the AI title'),
    replyRecord('done'),
    { type: 'ai-title', aiTitle: 'Fix the login redirect' },
  ));
  put(transcriptOf(SESSION.prompt), jsonl(
    promptRecord('First line of the prompt\nsecond line is not part of the title'),
    replyRecord('done'),
  ));
  put(path.join(configDir, 'projects', encode(workDir), SESSION.custom, 'subagents', 'agent-1.jsonl'), 'subagent transcript');
  put(path.join(configDir, 'jobs', JOB_ID, 'state.json'), JSON.stringify({ sessionId: SESSION.custom, state: 'done' }));
  put(path.join(configDir, 'session-env', SESSION.custom, 'hook.sh'), 'echo smoke');
  put(path.join(configDir, 'file-history', SESSION.custom, 'abc123@v1'), 'file history');
  put(path.join(configDir, 'tasks', SESSION.custom, '1.json'), '{"id":"1"}');
  put(path.join(configDir, 'file-history', SESSION.ai, 'keep@v1'), 'another session');
});

test.after(() => {
  if (previousConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = previousConfigDir;
  if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
});

test('the fake tree lives under <repo>/.cache and is what the core resolves as the Claude config folder', () => {
  const rel = path.relative(path.join(REPO, '.cache'), scratch);
  assert.ok(rel && !rel.startsWith('..') && !path.isAbsolute(rel), `scratch outside .cache: ${scratch}`);
  const core = require(CORE_DIR);
  assert.equal(core.host.configDir(), configDir);
  assert.notEqual(core.host.configDir(), path.join(require('os').homedir(), '.claude'));
});

test('every src/core module and src/core/index.js load without reaching the vscode module', () => {
  const probe = path.join(scratch, 'probe-core.js');
  put(probe, [
    "'use strict';",
    "const Module = require('module');",
    "const path = require('path');",
    'const [coreDir, ...names] = process.argv.slice(2);',
    'const requested = [];',
    'const load = Module._load;',
    'Module._load = function hooked(request, ...rest) { requested.push(request); return load.call(this, request, ...rest); };',
    'for (const n of names) require(path.join(coreDir, n));',
    'require(coreDir);',
    'const leaked = Object.keys(require.cache).filter((f) => f !== __filename && !path.resolve(f).startsWith(coreDir + path.sep));',
    'console.log(JSON.stringify({ requested, leaked }));',
  ].join('\n'));
  const out = execFileSync(process.execPath, [probe, CORE_DIR, ...CORE_MODULES], { encoding: 'utf8', cwd: scratch, timeout: 30000 });
  const { requested, leaked } = JSON.parse(out);
  assert.ok(CORE_MODULES.includes('index.js') && CORE_MODULES.length >= 11, `core modules found: ${CORE_MODULES.join(', ')}`);
  assert.equal(requested.filter((r) => r === 'vscode' || r.startsWith('vscode/')).length, 0, 'a core module required vscode');
  // One file is shared with the page, which loads it as a plain script (decision D-5): it has no require, so it reaches nothing.
  const shared = ['composer-logic.js', 'card-logic.js'].map((n) => path.join(REPO, 'media', 'panel', n));
  for (const file of shared) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /\brequire\(/, `${file} is shared with the page and must be pure`);
  assert.deepEqual(leaked.filter((f) => !shared.includes(path.resolve(f))), [], 'core modules must load nothing outside src/core (no src/vscode, no node_modules)');
  const own = (r) => r.startsWith('.') || (path.isAbsolute(r) && (r === CORE_DIR || r.startsWith(CORE_DIR + path.sep)));
  const nonBuiltin = requested.filter((r) => !own(r) && !Module.builtinModules.includes(r.replace(/^node:/, '')));
  assert.deepEqual(nonBuiltin, [], 'core modules use only Node built-ins and each other');
});

test('core index exposes every module file under src/core', () => {
  const core = require(CORE_DIR);
  const expected = CORE_MODULES.filter((n) => n !== 'index.js').map((n) => path.basename(n, '.js')).sort();
  assert.deepEqual(Object.keys(core).sort(), expected);
});

test('list: titles come from custom-title, then ai-title, then the first line of the first prompt (Unicode kept)', async () => {
  const { ProjectsSource } = require(CORE_DIR).projects;
  const rows = await new ProjectsSource({ configDir }).list([workDir]);
  const byId = new Map(rows.map((r) => [r.sessionId, r]));
  assert.equal(rows.length, 3, `rows: ${rows.map((r) => r.title).join(' | ')}`);
  assert.equal(byId.get(SESSION.custom).title, UNICODE_TITLE);
  assert.equal(byId.get(SESSION.ai).title, 'Fix the login redirect');
  assert.equal(byId.get(SESSION.prompt).title, 'First line of the prompt');
  for (const r of rows) {
    assert.equal(r.cwd, workDir);
    assert.equal(r.endState, 'done');
    assert.equal(r.file, transcriptOf(r.sessionId));
  }
  assert.deepEqual(await new ProjectsSource({ configDir }).list([path.join(scratch, 'elsewhere')]), [], 'a folder with no sessions lists nothing');
});

test('delete moves the session to <config>/trash/familiar-<UTC>, listing shows it, restore puts every file back', async () => {
  const { ProjectsSource } = require(CORE_DIR).projects;
  const trash = require(CORE_DIR).trash;
  const before = sessionFiles();
  const untouched = transcriptOf(SESSION.ai);
  const untouchedBody = fs.readFileSync(untouched, 'utf8');

  const plan = await trash.planDelete({ configDir, sessionId: SESSION.custom, cwd: workDir });
  assert.deepEqual(plan.items.map((i) => i.kind).sort(), ['fileHistory', 'job', 'sessionDir', 'sessionEnv', 'tasks', 'transcript']);
  assert.equal(plan.trashRoot, path.join(configDir, 'trash'));
  assert.equal(allPresent(before), true, 'a plan is a dry run: nothing moved');
  assert.ok(trash.formatPlan(plan).length >= 4);

  const done = await trash.executeDelete(plan, { now: DELETED_AT, isRunning: () => false, title: UNICODE_TITLE });
  assert.equal(done.trashDir, path.join(configDir, 'trash', TRASH_FOLDER));
  assert.equal(Object.keys(before).some((rel) => fs.existsSync(path.join(configDir, ...rel.split('/')))), false, 'the session files left their place');
  for (const [rel, body] of Object.entries(before)) {
    assert.equal(fs.readFileSync(path.join(done.trashDir, ...rel.split('/')), 'utf8'), body, `${rel} is in the trash`);
  }
  assert.equal(fs.readFileSync(untouched, 'utf8'), untouchedBody, 'another session is untouched');
  assert.equal(fs.existsSync(path.join(configDir, 'file-history', SESSION.ai, 'keep@v1')), true, 'another session keeps its file history');
  const afterDelete = await new ProjectsSource({ configDir }).list([workDir]);
  assert.deepEqual(afterDelete.map((r) => r.sessionId).sort(), [SESSION.ai, SESSION.prompt].sort());

  const entries = await trash.listTrash({ configDir });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].sessionId, SESSION.custom);
  assert.equal(entries[0].title, UNICODE_TITLE);
  assert.equal(entries[0].cwd, workDir);
  assert.equal(entries[0].deletedAt, DELETED_AT);
  assert.equal(entries[0].name, TRASH_FOLDER);

  const result = await trash.restore(entries[0], { configDir });
  assert.equal(result.restored, 6);
  assert.equal(allPresent(before), true, 'every file is back with its content');
  assert.deepEqual(await trash.listTrash({ configDir }), [], 'the restored entry is no longer listed');
  assert.equal(fs.existsSync(path.join(done.trashDir, 'restored.json')), true);
  await assert.rejects(trash.restore(done.trashDir, { configDir }), /no valid manifest/, 'a second restore is refused');
  const afterRestore = await new ProjectsSource({ configDir }).list([workDir]);
  assert.equal(afterRestore.length, 3);
  assert.equal(afterRestore.find((r) => r.sessionId === SESSION.custom).title, UNICODE_TITLE);
});

test('delete refuses a running session and moves nothing', async () => {
  const trash = require(CORE_DIR).trash;
  const before = sessionFiles();
  const plan = await trash.planDelete({ configDir, sessionId: SESSION.custom, cwd: workDir });
  await assert.rejects(trash.executeDelete(plan, { now: DELETED_AT, isRunning: async () => true }), /still running/);
  assert.equal(allPresent(before), true);
  assert.deepEqual(await trash.listTrash({ configDir }), []);
});

test('a tampered trash manifest is neither listed nor restored, and nothing outside the config folder is touched', async () => {
  const trash = require(CORE_DIR).trash;
  const outside = path.join(scratch, 'outside-target.txt');
  const dir = path.join(configDir, 'trash', 'familiar-20261218T000000Z');
  put(path.join(dir, 'planted.txt'), 'planted');
  put(path.join(dir, 'manifest.json'), JSON.stringify({
    version: 1, tool: 'familiar', createdAt: '2026-12-18T00:00:00.000Z', sessionId: SESSION.prompt, cwd: workDir, title: 'tampered',
    items: [{ kind: 'transcript', rel: '../../outside-target.txt' }],
  }));
  assert.deepEqual(await trash.listTrash({ configDir }), [], 'a manifest that escapes the config folder is not listed');
  await assert.rejects(trash.restore(dir, { configDir }), /no valid manifest/);
  assert.equal(fs.existsSync(outside), false);
  assert.equal(fs.readFileSync(path.join(dir, 'planted.txt'), 'utf8'), 'planted', 'the trash folder is left as it was');
});

const distMissing = fs.existsSync(DIST) ? false : 'dist/extension.js is missing: run `npm run build` first';

test('built dist/extension.js activates, registers exactly the contributed commands and disposes cleanly', { skip: distMissing }, async () => {
  const missingClaude = path.join(scratch, 'no-such-claude');
  const fake = createFake({ settings: { 'familiar.claudePath': missingClaude }, folders: [workDir] });
  const registrations = [];
  const register = fake.vscode.commands.registerCommand;
  fake.vscode.commands.registerCommand = (id, fn) => { registrations.push(id); return register(id, fn); };
  const hook = installFake(fake);
  const requested = [];
  const load = Module._load;
  Module._load = function record(request, ...rest) { requested.push(request); return load.call(this, request, ...rest); };
  const timers = spyOnTimers();
  const context = createContext(path.join(scratch, 'global-storage'));
  let extension;
  try {
    extension = require(DIST);
    assert.equal(typeof extension.activate, 'function');
    assert.equal(typeof extension.deactivate, 'function');
    const foreign = requested.filter((r) => r !== 'vscode' && !Module.builtinModules.includes(r.replace(/^node:/, '')) && path.resolve(r) !== DIST);
    assert.deepEqual(foreign, [], 'the bundle requires only vscode and Node built-ins');

    extension.activate(context);
    const contributed = MANIFEST.contributes.commands.map((c) => c.command).sort();
    assert.equal(contributed.length, 64);
    assert.deepEqual([...fake.state.registered.keys()].sort(), contributed);
    assert.equal(registrations.length, contributed.length, 'no command is registered twice');
    assert.ok(Object.keys(fake.state.views).length >= 4, `views created: ${Object.keys(fake.state.views).join(', ')}`);

    // The first poll finishes (the program is missing, so one error is shown), then everything is disposed.
    await waitFor(() => fake.state.messages.some((m) => m.level === 'error'), 'the first poll to finish');
    assert.ok(timers.live.size >= 1, 'timers are armed while the extension is active');
    for (const d of [...context.subscriptions].reverse()) d.dispose();
    extension.deactivate();
    await delay(SETTLE_MS);
    assert.equal(timers.live.size, 0, `timers still armed after dispose: ${timers.live.size}`);
    assert.equal(fake.state.registered.size, 0, 'commands are unregistered on dispose');
  } finally {
    if (extension) {
      for (const d of [...context.subscriptions].reverse()) d.dispose();
      extension.deactivate();
    }
    timers.restore();
    Module._load = load;
    hook.uninstall();
    delete require.cache[DIST];
  }
});
