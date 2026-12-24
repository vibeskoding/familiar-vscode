'use strict';
// Agent view availability (src/core/agent-view.js): the CLI's own refusals, recorded from CLI 2.1.357 and 2.1.138 in a throwaway HOME on
// 2026-12-25, map to one state each; every other failure is not an agent view state (true negatives), and only the user file can be turned on.
const test = require('node:test');
const assert = require('node:assert/strict');
const av = require('../../src/core/agent-view');

// Exact stderr lines of the real CLI (exit 1 each).
const CLI = Object.freeze({
  setting: "'claude agents --json' is disabled by the 'disableAgentView' setting.",
  env: "'claude agents --json' is disabled by CLAUDE_CODE_DISABLE_AGENT_VIEW.",
  bgSetting: "'--bg' is disabled by the 'disableAgentView' setting.",
  attachEnv: "'attach' is disabled by CLAUDE_CODE_DISABLE_AGENT_VIEW.",
  old: "error: unknown option '--json'",
  oldBg: "'--bg' is not enabled. If this is unexpected, retry in a moment.",
});

test('reasonOf: each refusal of the CLI names its cause, from an Error (stderr as message) or plain text', () => {
  assert.equal(av.reasonOf(new Error(CLI.setting)), av.REASONS.setting);
  assert.equal(av.reasonOf(CLI.bgSetting), av.REASONS.setting);
  assert.equal(av.reasonOf(new Error(CLI.env)), av.REASONS.env);
  assert.equal(av.reasonOf(CLI.attachEnv), av.REASONS.env);
  assert.equal(av.reasonOf(new Error(CLI.old)), av.REASONS.old);
  assert.equal(av.reasonOf("error: unknown option '--all'"), av.REASONS.old);
  assert.equal(av.reasonOf(new Error(CLI.oldBg)), av.REASONS.gated);
});

test('reasonOf: other failures are not agent view states (true negatives), and nothing throws on odd input', () => {
  for (const other of ['Not logged in · Please run /login', 'claude did not answer within 30 s', "error: unknown option '--foo'", 'spawn claude ENOENT',
    'Workspace not trusted. Run `claude` in /x once and accept the trust prompt, then retry.', '', 'disableAgentView', 'is disabled by the setting']) {
    assert.equal(av.reasonOf(new Error(other)), undefined, other);
  }
  for (const odd of [undefined, null, 0, {}, [], { message: undefined }]) assert.equal(av.reasonOf(odd), undefined);
});

test('envTurnsOff: the values the CLI was seen to honour (1, true, yes) and to ignore (0, false, empty); other values are not claimed', () => {
  for (const v of ['1', 'true', 'yes', 'TRUE', ' 1 ']) assert.equal(av.envTurnsOff(v), true, v);
  for (const v of ['0', 'false', '', 'no', 'off', 'on', undefined, null, 1, true]) assert.equal(av.envTurnsOff(v), false, String(v));
});

const user = (json) => ({ scope: 'user', file: '/home/u/.claude/settings.json', json });
const local = (json) => ({ scope: 'local', file: '/home/u/.claude/settings.local.json', json });
const managed = (json) => ({ scope: 'managed', json });

test('decide: a working listing is on, whatever the files say', () => {
  assert.deepEqual(av.decide({ reason: undefined, layers: [user({ disableAgentView: true })] }), { state: av.STATES.on });
});

test('decide: the setting in the user file alone is the one state Familiar may turn on', () => {
  const found = av.decide({ reason: av.REASONS.setting, layers: [user({ model: 'x', disableAgentView: true })] });
  assert.deepEqual(found, { state: av.STATES.offUser, file: '/home/u/.claude/settings.json' });
  assert.equal(av.canTurnOn(found.state), true);
});

test('decide: a higher file decides (CLI order managed, local, project, user); Familiar never offers to write it', () => {
  const byLocal = av.decide({ reason: av.REASONS.setting, layers: [local({ disableAgentView: true }), user({ disableAgentView: true })] });
  assert.deepEqual(byLocal, { state: av.STATES.offFile, file: '/home/u/.claude/settings.local.json' });
  const byManaged = av.decide({ reason: av.REASONS.setting, layers: [managed({ disableAgentView: true }), user({ disableAgentView: true })] });
  assert.equal(byManaged.state, av.STATES.offManaged);
  for (const s of [byLocal.state, byManaged.state]) assert.equal(av.canTurnOn(s), false, s);
});

test('decide: the CLI says the setting but no readable file holds true (MDM, server-managed, a broken or linked file): managed, never offUser', () => {
  for (const layers of [[], [user({})], [user({ disableAgentView: false })], [user(undefined)], [user({ disableAgentView: 'true' })]]) {
    assert.equal(av.decide({ reason: av.REASONS.setting, layers }).state, av.STATES.offManaged, JSON.stringify(layers));
  }
});

test('decide: the variable from a settings env block opens that file; from managed settings it is managed; else the environment', () => {
  const block = { env: { CLAUDE_CODE_DISABLE_AGENT_VIEW: '1' } };
  assert.deepEqual(av.decide({ reason: av.REASONS.env, layers: [user(block)] }), { state: av.STATES.offFile, file: '/home/u/.claude/settings.json' });
  assert.deepEqual(av.decide({ reason: av.REASONS.env, layers: [managed(block), user({})] }), { state: av.STATES.offManaged });
  assert.deepEqual(av.decide({ reason: av.REASONS.env, layers: [user({ env: { CLAUDE_CODE_DISABLE_AGENT_VIEW: '0' } })] }), { state: av.STATES.offEnv });
  assert.deepEqual(av.decide({ reason: av.REASONS.env, layers: [] }), { state: av.STATES.offEnv });
  assert.equal(av.canTurnOn(av.STATES.offEnv), false);
});

test('decide: an old or not yet enabled CLI is its own state, and isOff is true for every state but on', () => {
  assert.deepEqual(av.decide({ reason: av.REASONS.old, layers: [] }), { state: av.STATES.old });
  assert.deepEqual(av.decide({ reason: av.REASONS.gated, layers: [] }), { state: av.STATES.gated });
  for (const s of Object.values(av.STATES)) assert.equal(av.isOff(s), s !== av.STATES.on, s);
  assert.equal(av.isOff(undefined), false, 'unknown is not off: nothing is hidden by a guess');
});

test('every off state has one short line, and the refusal names the action first', () => {
  for (const s of Object.values(av.STATES).filter(av.isOff)) {
    assert.ok(av.WHY[s] && av.WHY[s].length <= 90 && !av.WHY[s].includes('\n'), s);
  }
  assert.equal(av.refusal('Rename Session', av.STATES.offUser), 'Rename Session needs background sessions. Background sessions are off in your Claude Code settings.');
});
