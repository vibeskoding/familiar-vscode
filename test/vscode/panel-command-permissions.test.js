'use strict';
// The editable /permissions view (docs/command-views.md): adding a rule in three steps, removing one, which changes ask first, the exact entry
// removed when the shown text is redacted, a rule refused before anything is written, an untrusted folder and a file that cannot be written.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cleanup } = require('../core/helpers');
const { setup, readJson } = require('./command-edits-harness');
const { cleanRule, widens } = require('../../src/vscode/command-views/permissions');

test.after(cleanup);

const TOKEN = ['ghp', '_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('');
const userFile = (s) => path.join(s.configDir, 'settings.json');
const localFile = (s) => path.join(s.cwd, '.claude', 'settings.local.json');

test('rules: what is typed must be one rule; widening is adding allow or removing ask or deny', () => {
  for (const ok of ['Bash', 'Bash(npm run test *)', 'Read(./.env)', 'mcp__server__tool', 'WebFetch(domain:example.com)', ' Skill(deploy *) ']) assert.ok(cleanRule(ok), ok);
  for (const bad of ['', '  ', 'Bash(\nrm)', '(x)', '-x', 'Bash(x) y', 'a'.repeat(4097), 'Bash\u0000']) assert.equal(cleanRule(bad), undefined, JSON.stringify(bad));
  assert.deepEqual(['allow', 'ask', 'deny'].map((k) => [widens('add', k), widens('remove', k)]), [[true, false], [false, true], [false, true]]);
});

test('/permissions: a deny rule is added to the chosen file at once; an allow rule asks first, naming the rule and the file', async () => {
  const s = setup();
  try {
    await s.commands.run(s.entry, 'permissions');
    await s.click('Add rule');
    await s.click('Deny');
    const field = await s.click('Local settings: only you, in this project');
    assert.equal(field.input.label, 'Rule');
    await s.click('Add rule', 'Read(./.env)');
    assert.deepEqual(readJson(localFile(s)), { permissions: { deny: ['Read(./.env)'] } });
    await s.click('Add rule');
    await s.click('Allow');
    await s.click('User settings: every project');
    const ask = await s.click('Add rule', 'Bash(npm test)');
    assert.deepEqual(ask.sections[0].rows.map((r) => r.label), ['Add Bash(npm test) to Allow', ask.sections[0].rows[1].label]);
    assert.match(ask.sections[0].rows[1].label, /config\/settings\.json$/);
    assert.ok(!fs.existsSync(userFile(s)), 'nothing written before the confirmation');
    const listed = await s.click((x) => x.primary === true);
    assert.deepEqual(readJson(userFile(s)), { permissions: { allow: ['Bash(npm test)'] } });
    assert.ok(listed.sections.some((x) => x.heading === 'Allow' && x.rows.some((r) => r.label === 'Bash(npm test)')), 'the list is read anew');
  } finally {
    s.done();
  }
});

test('/permissions: a typed value that is not a rule is refused with the text kept; nothing is written', async () => {
  const s = setup();
  try {
    await s.commands.run(s.entry, 'permissions');
    await s.click('Add rule');
    await s.click('Ask');
    await s.click('Project settings: shared with the repository');
    const refused = await s.click('Add rule', 'rm -rf /\nBash');
    assert.equal(refused.tone, 'error');
    assert.equal(refused.input.value, 'rm -rf /\nBash');
    assert.ok(!fs.existsSync(path.join(s.cwd, '.claude', 'settings.json')));
  } finally {
    s.done();
  }
});

test('/permissions: removing a deny rule asks first; one whose text is masked has no Remove; a masked allow rule is removed at its very entry', async () => {
  const s = setup({ files: { 'config/settings.json': { permissions: { deny: [`Bash(curl -H "Bearer ${TOKEN}" x)`, 'Read(./.env)'], allow: [`Bash(curl -H "Bearer ${TOKEN}" y)`, 'Read'] } } } });
  try {
    await s.commands.run(s.entry, 'permissions');
    assert.ok(!JSON.stringify(s.posted).includes(TOKEN), 'no token reaches the page');
    const [masked] = s.view().sections.find((x) => x.heading === 'Deny').rows;
    const deny = await s.click(masked.label);
    assert.ok(!deny.buttons.some((b) => b.label === 'Remove rule'), 'removing it widens, and the question could not show it as written');
    assert.match(deny.note, /masked or marked here, so remove it in its settings file/);
    await s.click('Back');
    await s.click('Read(./.env)');
    const ask = await s.click('Remove rule');
    assert.equal(ask.sections[0].rows[0].label, 'Remove Read(./.env) from Deny');
    await s.click((x) => x.primary === true);
    assert.deepEqual(readJson(userFile(s)).permissions.deny, [`Bash(curl -H "Bearer ${TOKEN}" x)`]);
    const allow = s.view().sections.find((x) => x.heading === 'Allow').rows[0];
    await s.click(allow.label);
    await s.click('Remove rule');
    assert.deepEqual(readJson(userFile(s)).permissions.allow, ['Read'], 'removing an allow rule narrows: no question, and the very entry goes');
    assert.ok(!JSON.stringify(s.posted).includes(TOKEN));
  } finally {
    s.done();
  }
});

test('/permissions: a rule that moved in the file meanwhile is not removed at the wrong place', async () => {
  const s = setup({ files: { 'config/settings.json': { permissions: { allow: ['Read', 'Edit'] } } } });
  try {
    await s.commands.run(s.entry, 'permissions');
    await s.click('Edit');
    fs.writeFileSync(userFile(s), JSON.stringify({ permissions: { allow: ['Write', 'Read'] } }));
    await s.click('Remove rule');
    assert.deepEqual(readJson(userFile(s)).permissions.allow, ['Write', 'Read']);
  } finally {
    s.done();
  }
});

test('/permissions: an untrusted folder shows the rules with no action and no Add rule; a file in the way is refused and said', async () => {
  const s = setup({ trusted: false, files: { 'config/settings.json': { permissions: { allow: ['Read'] } } } });
  try {
    await s.commands.run(s.entry, 'permissions');
    const v = s.view();
    assert.ok(v.sections.flatMap((x) => x.rows).filter((r) => r.label === 'Read').every((r) => r.action === undefined));
    assert.ok(!v.buttons.some((b) => b.label === 'Add rule'));
    assert.match(v.note, /^Read only/);
  } finally {
    s.done();
  }
  const blocked = setup({ files: { 'config/settings.json': '{"permissions": {"allow": "Read"}}' } });
  try {
    await blocked.commands.run(blocked.entry, 'permissions');
    await blocked.click('Add rule');
    await blocked.click('Allow');
    await blocked.click('User settings: every project');
    await blocked.click('Add rule', 'Edit');
    const v = await blocked.click((x) => x.primary === true);
    assert.equal(v.tone, 'error');
    assert.match(v.note, /holds something other than/);
    assert.equal(fs.readFileSync(userFile(blocked), 'utf8'), '{"permissions": {"allow": "Read"}}');
  } finally {
    blocked.done();
  }
});
