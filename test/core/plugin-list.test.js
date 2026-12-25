'use strict';
// The cost of the /plugin lists and what a shortened text may show (security review 2026-12-25, P-1): `plugin list --available` names every plugin
// of every marketplace (7,228 with CLI 2.1.357), and whoever publishes one writes its texts. A listing and a search redact nothing; a drawn text is
// read up to a bound. The budgets are CPU time (test/support/cpu-time.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const plugins = require('../../src/core/plugin-list');
const { bestCpuMs } = require('../support/cpu-time');

const EVERY_PLUGIN = 7228;
const PAGE = 100;
const LIST_BUDGET_MS = 500;
const PAGE_BUDGET_MS = 500;
const HOSTILE_BUDGET_MS = 300;
const TOKEN = `glpat-${'a1B2'.repeat(5)}`;

const offered = (description, i = 0) => ({ pluginId: `plugin-${i}@market`, name: `plugin-${i}`, marketplaceName: 'market', description, version: '1.0.0' });
const listing = (available, installed = []) => JSON.stringify({ installed, available });
const shownDescription = (description) => plugins.shownAvailable(plugins.listOf(listing([offered(description)])).available[0]).description;

test('listing and searching every marketplace, then drawing a page, stays within its CPU budget', () => {
  const stdout = listing(Array.from({ length: EVERY_PLUGIN }, (_, i) => offered('Adds slash commands and agents for reviewing pull requests, running tests and writing release notes in a team repository.', i)));
  let found;
  const list = bestCpuMs(() => { found = plugins.search(plugins.listOf(stdout).available, 'release NOTES'); }, { enough: LIST_BUDGET_MS });
  assert.ok(list <= LIST_BUDGET_MS, `listing and searching took ${list} ms of CPU`);
  assert.equal(found.length, EVERY_PLUGIN);
  const page = bestCpuMs(() => found.slice(0, PAGE).map(plugins.shownAvailable), { enough: PAGE_BUDGET_MS });
  assert.ok(page <= PAGE_BUDGET_MS, `a page took ${page} ms of CPU`);
});

test('one description of 300,000 hostile characters costs no more than its shown part, offered or installed', () => {
  for (const unit of ['a\ufe0f', '\u200b', 'a\0', '\ufdfa']) {
    const hostile = unit.repeat(300000 / unit.length);
    const stdout = listing([offered(hostile)], [{ id: 'a@b', summary: hostile, enabled: true }]);
    const ms = bestCpuMs(() => {
      const { installed, available } = plugins.listOf(stdout);
      plugins.shownInstalled(installed[0]);
      plugins.shownAvailable(available[0]);
    }, { enough: HOSTILE_BUDGET_MS });
    assert.ok(ms <= HOSTILE_BUDGET_MS, `${JSON.stringify(unit)}: ${ms} ms of CPU`);
  }
});

test('a text at, below and above the shown length: whole up to 2,000 characters, then cut', () => {
  const words = 'plain words '.repeat(1000);
  for (const length of [0, 1, 1999, 2000]) assert.equal(shownDescription(words.slice(0, length)), words.slice(0, length));
  for (const length of [2001, 3023, 3024, 3025, 12000]) assert.equal(shownDescription(words.slice(0, length)), words.slice(0, 2000), `${length} characters`);
  assert.equal(shownDescription(undefined), '');
});

test('a token anywhere near a cut is not shown, also when redaction makes the text before it shorter', () => {
  // The first text keeps its length; in the others a long secret becomes one mark, which moves what stood near the end into the shown part.
  for (const head of ['', `${'Ab1'.repeat(500)} `, `${'Ab1'.repeat(800)} `, `${'\u200b'.repeat(200)} `]) {
    for (let at = 1900; at <= 3100; at += 1) {
      if (at < head.length) continue;
      const out = shownDescription(`${head}${'w '.repeat(at).slice(0, at - head.length)} ${TOKEN} and more ${'w '.repeat(2000)}`);
      assert.doesNotMatch(out, /glpat|Ab1Cd/, `a token at ${at} after ${head.length} characters`);
    }
  }
  // A rule that needs what follows the secret: the password of an echo is only known by the sudo behind it.
  const command = `${'Ab1'.repeat(800)} ${'w '.repeat(290)}\necho hunter2canary ${' '.repeat(20)}| sudo -S ls`;
  for (let pad = 0; pad < 60; pad += 1) assert.doesNotMatch(shownDescription(`${' '.repeat(pad)}${command}${' w'.repeat(2000)}`), /canary/);
});

test('search reads what the marketplace wrote, so no plugin is out of its reach; the shown text is redacted', () => {
  const { available } = plugins.listOf(listing([offered(`${'long '.repeat(1000)}needle`, 1), offered(`token ${TOKEN}`, 2), { pluginId: 'bare@market' }, offered(null, 4)]));
  assert.deepEqual(plugins.search(available, 'NEEDLE').map((p) => p.id), ['plugin-1@market'], 'a word beyond the shown part');
  assert.deepEqual(plugins.search(available, 'bare').map((p) => p.id), ['bare@market']);
  assert.deepEqual(plugins.search(available, 'null undefined'), [], 'a missing text is not a word');
  assert.deepEqual(plugins.search(available, '  '), []);
  assert.doesNotMatch(JSON.stringify(available.map(plugins.shownAvailable)), /glpat/);
  assert.deepEqual(plugins.shownAvailable(available[2]), { id: 'bare@market', name: '', marketplace: '', description: '', version: '' });
});
