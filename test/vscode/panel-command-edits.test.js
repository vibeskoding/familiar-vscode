'use strict';
// The editable command views (docs/command-views.md) on stubs and a fake editor: what each view lists, which change asks first and names its
// file, what lands in which file, and that an untrusted folder, a file that cannot be written and hostile text are handled. A fake config tree
// under .cache; the CLI is a stub that records its argument arrays.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cleanup } = require('../core/helpers');

test.after(cleanup);

const { setup, readJson } = require('./command-edits-harness');

const skill = (name, description = '') => `---\nname: ${name}\ndescription: ${description}\n---\n`;

test('/skills: personal and project skills with state and source; a pick that hides a skill is saved at once in the local file', async () => {
  const s = setup({ files: { 'config/skills/deploy/SKILL.md': skill('deploy', 'Ship it'), 'work/.claude/skills/lint/SKILL.md': skill('lint', 'Check style') } });
  try {
    await s.commands.run(s.entry, 'skills');
    const v = s.view();
    assert.equal(v.heading, 'Skills');
    assert.deepEqual(v.sections[0].rows.map((r) => [r.label, r.hint, r.chips.map((c) => c.text)]), [['deploy', 'Ship it', ['On', 'Personal']], ['lint', 'Check style', ['On', 'Project']]]);
    const detail = await s.click('deploy');
    assert.deepEqual(detail.buttons.filter((b) => b.group).map((b) => [b.label, b.current]), [['On', true], ['Name only', false], ['User only', false], ['Off', false]]);
    assert.ok(detail.buttons.every((b) => b.next === true), 'every step is drawn in the open view');
    const after = await s.click('Off');
    assert.match(after.note, /^Saved in .*settings\.local\.json$/);
    assert.deepEqual(readJson(path.join(s.cwd, '.claude', 'settings.local.json')), { skillOverrides: { deploy: 'off' } });
    assert.deepEqual(after.sections[0].rows[0].chips.map((c) => c.text), ['Off', 'Personal'], 'the list is read anew');
  } finally {
    s.done();
  }
});

test('/skills: letting Claude load a skill again asks first, naming the key and the file; Cancel writes nothing', async () => {
  const s = setup({ files: { 'config/skills/deploy/SKILL.md': skill('deploy'), 'work/.claude/settings.local.json': { skillOverrides: { deploy: 'off' } } } });
  try {
    await s.commands.run(s.entry, 'skills');
    await s.click('deploy');
    const confirm = await s.click('On');
    assert.deepEqual(confirm.sections[0].rows.map((r) => r.label), ['skillOverrides.deploy: on', confirm.sections[0].rows[1].label]);
    assert.match(confirm.sections[0].rows[1].label, /work[\\/]\.claude[\\/]settings\.local\.json$/);
    assert.deepEqual(confirm.buttons.map((b) => [b.label, b.primary === true]), [['Cancel', false], ['Let the model load deploy', true]]);
    await s.click('Cancel');
    assert.deepEqual(readJson(path.join(s.cwd, '.claude', 'settings.local.json')), { skillOverrides: { deploy: 'off' } });
    await s.click('On');
    await s.click('Let the model load deploy');
    assert.deepEqual(readJson(path.join(s.cwd, '.claude', 'settings.local.json')), { skillOverrides: { deploy: 'on' } });
  } finally {
    s.done();
  }
});

test('/skills: an untrusted folder lists personal skills with no action; a fixed skill has none; empty says where plugin skills are', async () => {
  const s = setup({ trusted: false, files: { 'config/skills/deploy/SKILL.md': skill('deploy'), 'work/.claude/skills/lint/SKILL.md': skill('lint') } });
  try {
    await s.commands.run(s.entry, 'skills');
    assert.deepEqual(s.labels(), ['deploy']);
    assert.ok(s.view().sections[0].rows.every((r) => r.action === undefined));
    assert.match(s.view().note, /^Read only/);
  } finally {
    s.done();
  }
  const fixed = setup({ files: { 'config/skills/audit/SKILL.md': '---\nname: audit\ndisable-model-invocation: true\n---\n' } });
  try {
    await fixed.commands.run(fixed.entry, 'skills');
    assert.equal(fixed.view().sections[0].rows[0].action, undefined);
    assert.equal(fixed.view().sections[0].rows[0].chips[0].text, 'Set in its file');
  } finally {
    fixed.done();
  }
  const none = setup();
  try {
    await none.commands.run(none.entry, 'skills');
    assert.match(none.view().note, /plugins are managed in \/plugin/);
  } finally {
    none.done();
  }
});

test('/skills: a local file that is not plain JSON is refused and left alone, and the view says so with Back; a long list and hostile text stay text', async () => {
  const files = { 'work/.claude/settings.local.json': '{ // mine\n}' };
  for (let i = 0; i < 300; i += 1) files[`config/skills/s${String(i).padStart(3, '0')}/SKILL.md`] = skill(`s${String(i).padStart(3, '0')}`, '<script>alert(1)</script> ünï');
  const s = setup({ files });
  try {
    await s.commands.run(s.entry, 'skills');
    assert.equal(s.view().sections[0].rows.length, 300);
    assert.equal(s.view().sections[0].rows[0].hint, '<script>alert(1)</script> ünï');
    await s.click('s000');
    const refused = await s.click('Off');
    assert.equal(refused.tone, 'error');
    assert.match(refused.note, /is not plain JSON/);
    assert.deepEqual(refused.buttons.map((b) => b.label), ['Back']);
    assert.equal(fs.readFileSync(path.join(s.cwd, '.claude', 'settings.local.json'), 'utf8'), '{ // mine\n}');
  } finally {
    s.done();
  }
});


test('/skills: a pick into a state the model sees asks unless the local file already holds that state (a default is not a value)', async () => {
  const s = setup({ files: { 'config/skills/deploy/SKILL.md': skill('deploy') } });
  try {
    await s.commands.run(s.entry, 'skills');
    await s.click('deploy');
    const ask = await s.click('On');
    assert.equal(ask.sections[0].rows[0].label, 'skillOverrides.deploy: on');
    assert.ok(!fs.existsSync(path.join(s.cwd, '.claude', 'settings.local.json')));
  } finally {
    s.done();
  }
  const held = setup({ files: { 'config/skills/deploy/SKILL.md': skill('deploy'), 'work/.claude/settings.local.json': { skillOverrides: { deploy: 'on' } } } });
  try {
    await held.commands.run(held.entry, 'skills');
    await held.click('deploy');
    assert.match((await held.click('On')).note, /already holds this: nothing changed$/);
  } finally {
    held.done();
  }
});
