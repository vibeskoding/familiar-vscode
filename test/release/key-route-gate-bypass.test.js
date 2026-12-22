'use strict';
// E5b independent security review, round 8 (fix/approvals-default 238797c): can the release gate for `familiar.cards.keyAnswers` default true be
// passed without the owner's approval? The gate reads `contributes.configuration.properties[key].default` of the parsed manifest and checks the
// approval file with line patterns. Tests marked F-10x assert the SECURE behaviour and FAIL where the gate can be bypassed; controls must stay green.
// Time O(1). No product code is changed here.
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkKeyRouteApproval, APPROVAL_FILE } = require('../../tools/release/key-route-approval');

const KEY = 'familiar.cards.keyAnswers';
const TERMINAL = 'familiar.cards.terminalSessions';
const prop = (value) => ({ type: 'boolean', default: value, scope: 'machine' });
const manifest = (configuration, extra = {}) => ({ contributes: { configuration, ...extra } });
const objectForm = (keyDefault) => manifest({ properties: { [KEY]: prop(keyDefault), [TERMINAL]: prop(false) } });
const GOOD = [
  'Approved: 2026-12-22', 'Owner: ifundeasy', 'Commit: 238797c', 'CLI range: 2.1.348 to 2.2.0',
  'B5 dialog signatures: done', 'real-CLI contract test: green', 'dogfood: two weeks',
].join('\n');
const run = (m, text, release = true) => checkKeyRouteApproval(m, { release, root: '/x', read: () => text, git: () => '' });

test('control: default true without a file is a release problem; with a complete file it is not; default false needs nothing', () => {
  assert.equal(run(objectForm(true), undefined).problems.length, 1);
  assert.equal(run(objectForm(true), GOOD).problems.length, 0);
  assert.equal(run(objectForm(false), undefined).problems.length, 0);
});

test('control: an empty file, a file with one part missing and a duplicate "default" key in the JSON text do not pass', () => {
  assert.equal(run(objectForm(true), '').problems.length, 1, 'empty');
  assert.equal(run(objectForm(true), GOOD.replace(/^Owner:.*$/m, '')).problems.length, 1, 'no owner');
  // JSON.parse keeps the LAST duplicate key, exactly as the editor does, so the gate sees the effective default.
  const parsed = JSON.parse(`{"contributes":{"configuration":{"properties":{"${KEY}":{"type":"boolean","default":true,"default":false}}}}}`);
  assert.equal(run(parsed, undefined).problems.length, 0, 'the effective default is false, so nothing to approve');
});

test('F-10a MEDIUM: contributes.configuration as an ARRAY (a legal manifest form) must not hide a default of true from the gate', () => {
  const asArray = manifest([{ properties: { [KEY]: prop(true), [TERMINAL]: prop(false) } }]);
  assert.equal(run(asArray, undefined).problems.length, 1, 'the gate read `properties` of an array, found nothing and passed');
});

test('F-10b MEDIUM: contributes.configurationDefaults must not turn the key route on without the gate noticing', () => {
  const viaDefaults = manifest({ properties: { [KEY]: prop(false), [TERMINAL]: prop(false) } }, { configurationDefaults: { [KEY]: true } });
  assert.equal(run(viaDefaults, undefined).problems.length, 1, 'the editor applies this default; the gate looks only at properties[key].default');
});

test('F-10c LOW: an approval written inside an HTML comment or a code fence is not an approval', () => {
  assert.equal(run(objectForm(true), `<!--\n${GOOD}\n-->`).problems.length, 1, 'comment');
  assert.equal(run(objectForm(true), `\`\`\`\n${GOOD}\n\`\`\``).problems.length, 1, 'fence');
});

test('F-10d LOW: a CLI range that is not the key table\'s version gate (2.1.348 up to below 2.2.0) is not accepted', () => {
  assert.equal(run(objectForm(true), GOOD.replace('2.1.348 to 2.2.0', '1.0.0 to 9.9.9')).problems.length, 1, 'any two version numbers pass today');
});

test(`control: ${APPROVAL_FILE} stays the one path and a CI run only warns`, () => {
  assert.equal(APPROVAL_FILE, 'docs/security/key-route-release-approval.md');
  const result = run(objectForm(true), undefined, false);
  assert.equal(result.problems.length, 0);
  assert.ok(result.warnings.length >= 1);
});
