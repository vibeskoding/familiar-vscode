'use strict';
// tools/bench: the generator builds a deterministic synthetic Claude config folder, and the runner measures Familiar's
// real listing and search code against it. Every tree here is tiny and lives under `<repo>/.cache/`.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const h = require('../core/helpers');
const ids = require('../../src/core/ids');
const projects = require('../../src/core/projects');
const search = require('../../src/core/search');
const { generate, optionsFrom } = require('../../tools/bench/generate');
const { bench } = require('../../tools/bench/run');

test.after(h.cleanup);

const TINY = ['--transcripts', '40', '--total-mb', '2', '--big', '0', '--jobs', '6', '--running', '2', '--projects', '4', '--rare-hits', '3'];
const RUN_SCRIPT = path.resolve(__dirname, '..', '..', 'tools', 'bench', 'run.js');

/** A tiny tree in a fresh folder; `extra` replaces or adds options. */
function tiny(extra = []) {
  const out = path.join(h.tempDir('test-bench-'), 'tree');
  const manifest = generate(optionsFrom(['--out', out, ...TINY, ...extra]));
  return { out, manifest };
}

const transcriptsOf = (manifest) => fs.readdirSync(path.join(manifest.configDir, 'projects'), { withFileTypes: true })
  .flatMap((d) => fs.readdirSync(path.join(manifest.configDir, 'projects', d.name)).map((f) => path.join(manifest.configDir, 'projects', d.name, f)));

/** One digest of every transcript's name and text, with the folder of the tree replaced (the tree's path is inside the records). */
function digestOf({ out, manifest }) {
  const lines = transcriptsOf(manifest).map((f) => `${path.basename(f)} ${crypto.createHash('sha256').update(fs.readFileSync(f, 'utf8').split(out).join('<tree>')).digest('hex')}`);
  return crypto.createHash('sha256').update(lines.sort().join('\n')).digest('hex');
}

test('generate writes the requested number of valid transcripts, job files and an agents listing', () => {
  const { manifest } = tiny();
  const files = transcriptsOf(manifest);
  assert.equal(files.length, 40);
  assert.equal(manifest.counts.transcripts, 40);
  assert.equal(manifest.counts.runningJobs, 2);
  for (const f of files) {
    assert.ok(f.endsWith('.jsonl') && ids.isSessionId(path.basename(f, '.jsonl')), f);
    const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
    assert.ok(lines.length >= 3, `${path.basename(f)} has only ${lines.length} records`);
    for (const line of lines) JSON.parse(line);
  }
  const rows = JSON.parse(fs.readFileSync(path.join(manifest.configDir, 'agents.json'), 'utf8'));
  assert.equal(rows.length, 6);
  for (const row of rows) {
    assert.ok(ids.isJobId(row.id) && ids.isSessionId(row.sessionId) && ids.isAbsolutePath(row.cwd), JSON.stringify(row));
    assert.equal(JSON.parse(fs.readFileSync(path.join(manifest.configDir, 'jobs', row.id, 'state.json'), 'utf8')).sessionId, row.sessionId);
  }
  assert.equal(rows.filter((r) => r.pid).length, 2);
  assert.ok(manifest.bytes.total > 0 && manifest.bytes.big === 0);
});

test('the same seed gives the same files, another seed gives other files', () => {
  const a = tiny();
  const b = tiny();
  const c = tiny(['--seed', '7']);
  assert.equal(digestOf(a), digestOf(b));
  assert.notEqual(digestOf(a), digestOf(c));
  assert.deepEqual(a.manifest.expect, b.manifest.expect);
});

test('the file times come from a fixed anchor, not from the clock', () => {
  const { manifest } = tiny();
  const anchor = Date.UTC(2026, 11, 21);
  for (const f of transcriptsOf(manifest)) {
    const age = anchor - fs.statSync(f).mtimeMs;
    assert.ok(age >= 0 && age <= 120 * 86400000, `${path.basename(f)}: ${age} ms`);
  }
});

test('the generated tree is what ProjectsSource and SearchIndex read: every row is listed and the rare word is found exactly where it was written', async () => {
  const { manifest } = tiny();
  const rows = await new projects.ProjectsSource({ configDir: manifest.configDir }).list([manifest.workRoot]);
  assert.equal(rows.length, 40);
  assert.ok(rows.every((r) => r.cwd.startsWith(manifest.workRoot) && r.lastActivity > 0));
  const index = new search.SearchIndex();
  const entries = await Promise.all(rows.map(async (r) => ({ key: r.sessionId, title: r.title, messages: await index.messages(r.file) })));
  assert.equal(search.searchEntries(entries, manifest.words.rare).length, manifest.expect.filesWithRareWord);
  assert.equal(manifest.expect.filesWithRareWord, 3);
  assert.equal(search.searchEntries(entries, 'zzzznotthere').length, 0);
});

/** Runs `fn` with the home folder and CLAUDE_CONFIG_DIR pointed into `.cache`, so a broken guard can only write there. */
function withFakeHome(fn) {
  const home = h.tempDir('test-bench-home-');
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
  const config = path.join(h.tempDir('test-bench-cfg-'), 'config');
  Object.assign(process.env, { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: config });
  try {
    return fn({ home, config });
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('generate refuses the Claude config folder (default and CLAUDE_CONFIG_DIR) and a folder that is not empty, and creates nothing', () => {
  withFakeHome(({ home, config }) => {
    for (const inside of [path.join(home, '.claude', 'bench'), path.join(config, 'bench'), config]) {
      assert.throws(() => generate(optionsFrom(['--out', inside, ...TINY])), /real Claude config folder/, inside);
      assert.equal(fs.existsSync(inside), false, inside);
    }
    const busy = h.tempDir('test-bench-');
    fs.writeFileSync(path.join(busy, 'keep.txt'), 'x');
    assert.throws(() => generate(optionsFrom(['--out', busy, ...TINY])), /not empty/);
    assert.deepEqual(fs.readdirSync(busy), ['keep.txt']);
    assert.doesNotThrow(() => generate(optionsFrom(['--out', path.join(h.tempDir('test-bench-'), 'ok'), ...TINY])));
  });
});

test('optionsFrom rejects a negative or non-numeric size and zero transcripts', () => {
  const out = path.join(h.tempDir('test-bench-'), 'tree');
  for (const bad of [['--total-mb=-1'], ['--transcripts', 'many'], ['--transcripts', '0'], ['--seed', 'x']]) {
    assert.throws(() => optionsFrom(['--out', out, ...bad]), /must be|at least/, bad.join(' '));
  }
  assert.equal(optionsFrom(['--out', out, '--transcripts', '5', '--total-mb', '1']).lowDisk, false);
});

test('bench measures every phase and reports the numbers the readiness report needs', async () => {
  const { out, manifest } = tiny();
  const report = await bench({ dir: out, indexMb: 64, grow: 2 });
  const phases = Object.keys(report.phases);
  for (const name of ['projectsCold', 'agentsCold', 'pendingCold', 'viewModel', 'projectsWarm1', 'indexBuild', 'searchCommon', 'searchRare', 'projectsAfterGrow']) {
    assert.ok(phases.includes(name), name);
    assert.ok(report.phases[name].ms >= 0 && report.phases[name].maxBlockMs >= 0 && report.phases[name].peakHeapMB > 0, name);
  }
  assert.equal(report.phases.projectsCold.rows, 40);
  assert.equal(report.phases.agentsCold.rows, 6);
  assert.equal(report.phases.pendingCold.rows, 2);
  assert.equal(report.phases.searchRare.results, manifest.expect.filesWithRareWord);
  assert.equal(report.phases.searchRare.filesReadFromDisk, 0, 'a tree that fits the index is searched from memory');
  assert.equal(report.phases.projectsAfterGrow.grown, 2);
  const s = report.summary;
  for (const key of ['coldListingMs', 'warmRefreshMs', 'searchCommonMs', 'searchRareMs', 'peakHeapMB', 'maxBlockMs', 'indexBuildMs']) assert.ok(Number.isFinite(s[key]) && s[key] >= 0, key);
  assert.ok(report.machine.cpus > 0 && report.machine.node.startsWith('v'));
});

test('a tree larger than the index budget is read from disk again by every search (the cost the report shows)', async () => {
  const { out } = tiny();
  const report = await bench({ dir: out, indexMb: 0.05, grow: 0 });
  assert.ok(report.phases.indexBuild.indexed < report.phases.indexBuild.files);
  assert.ok(report.phases.searchRare.filesReadFromDisk > 0);
  assert.equal(report.phases.projectsAfterGrow, undefined);
});

test('run.js without --dir exits 2 with a message, and a missing manifest exits 1', () => {
  const none = spawnSync(process.execPath, [RUN_SCRIPT], { encoding: 'utf8', timeout: 30000 });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /--dir/);
  const missing = spawnSync(process.execPath, [RUN_SCRIPT, '--dir', h.tempDir('test-bench-')], { encoding: 'utf8', timeout: 30000 });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /benchmark failed/);
});
