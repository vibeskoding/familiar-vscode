'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const rules = require('../../src/core/permission-rules');
const hook = require('../../src/core/hook-protocol');
const model = require('../../src/core/card-model');

const SID = '11111111-1111-4111-8111-111111111111';
const DIR = path.resolve('/work/p');
const addRules = (list, destination = 'localSettings', extra = {}) => ({ type: 'addRules', rules: list, behavior: 'allow', destination, ...extra });
const bash = (ruleContent) => ({ toolName: 'Bash', ruleContent });
const NPM = [addRules([bash('npm test:*')])];
const raw = (suggestions, toolName = 'Bash', toolInput = { command: 'npm test' }) => JSON.stringify({ session_id: SID, cwd: DIR, tool_name: toolName, tool_input: toolInput, ...(suggestions === undefined ? {} : { permission_suggestions: suggestions }) });
const cardOf = (suggestions, toolName, toolInput) => model.build({ id: '17660000000000000001-1', request: hook.parseRequest(raw(suggestions, toolName, toolInput)) });
const decision = (text) => JSON.parse(text).hookSpecificOutput.decision;

test('the proposals of the real CLI are offered unchanged', () => {
  for (const real of [
    NPM,
    [addRules([bash("python3 -c 'print(1)'"), bash("node -e 'console.log(2)'")])],
    [addRules([{ toolName: 'Read', ruleContent: '//etc/**' }], 'session')],
    [addRules([{ toolName: 'WebSearch' }])],
    [{ type: 'addDirectories', directories: [DIR], destination: 'session' }, addRules([bash('b')], 'session')],
  ]) assert.deepEqual(rules.offerable(structuredClone(real)), real, JSON.stringify(real));
});

test('anything that is not an allow rule or a folder, or has a shape not known, is not offered at all', () => {
  const many = Array.from({ length: rules.MAX_ITEMS + 1 }, (_, i) => bash(`c${i}`));
  for (const bad of [
    undefined, null, {}, 'x', [], [null], [[]],
    [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
    [...NPM, { type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
    [{ type: 'replaceRules', rules: [bash('a')], behavior: 'allow', destination: 'session' }],
    [{ type: 'removeRules', rules: [bash('a')], behavior: 'deny', destination: 'session' }],
    [addRules([bash('a')], 'localSettings', { behavior: 'deny' })],
    [addRules([bash('a')], 'localSettings', { behavior: 'ask' })],
    [addRules([bash('a')], 'policySettings')],
    [addRules([bash('a')], 'constructor')],
    [addRules([bash('a')], 'localSettings', { extra: 1 })],
    [addRules([])], [addRules('Bash')], [addRules([null])],
    [addRules([{ toolName: '' }])], [addRules([{ toolName: 'Bash)\nRead' }])], [addRules([{ toolName: 'x'.repeat(201) }])],
    [addRules([{ toolName: 'Bash', ruleContent: '' }])], [addRules([{ toolName: 'Bash', ruleContent: 5 }])], [addRules([{ toolName: 'Bash', other: 'x' }])],
    [{ type: 'addDirectories', directories: ['relative'], destination: 'session' }],
    [{ type: 'addDirectories', directories: [], destination: 'session' }],
    // Folder access alone is no "always allow": it needs an allow rule beside it.
    [{ type: 'addDirectories', directories: [DIR], destination: 'session' }],
    [{ type: 'addDirectories', directories: [DIR], destination: 'userSettings' }],
    [addRules(many)],
    [addRules(many.slice(0, 30)), addRules(many.slice(0, 30))],
    [addRules([bash('x'.repeat(rules.MAX_JSON_CHARS))])],
  ]) assert.equal(rules.offerable(bad), undefined, String(JSON.stringify(bad)).slice(0, 120));
});

test('the words say where first and list every rule; a line break inside a rule cannot pose as another line', () => {
  assert.equal(rules.describe(NPM), 'Always allow in this project, only for you (.claude/settings.local.json):\nBash(npm test:*)');
  assert.equal(rules.describe([addRules([{ toolName: 'WebSearch' }], 'userSettings')]), 'Always allow in all your projects (~/.claude/settings.json):\nevery use of WebSearch');
  assert.equal(rules.describe([addRules([bash('a')], 'projectSettings')]), 'Always allow in this project, for everyone who uses it (.claude/settings.json):\nBash(a)');
  assert.equal(rules.describe([{ type: 'addDirectories', directories: [DIR], destination: 'session' }, addRules([bash('b')])]),
    `Allow for the rest of this session, without asking again:\naccess to the folder ${DIR}\nAlways allow in this project, only for you (.claude/settings.local.json):\nBash(b)`);
  assert.equal(rules.describe([addRules([bash('a\r\nAlways allow in all your projects b')])]).split('\n').length, 2);
});

test('a request keeps an offerable proposal, and "always" answers with exactly it', () => {
  const request = hook.parseRequest(raw(NPM));
  assert.deepEqual(request.always, NPM);
  assert.deepEqual(decision(hook.buildDecision('permission', request, { choice: 'always' })), { behavior: 'allow', updatedPermissions: NPM });
  assert.ok(hook.isDecision(hook.buildDecision('permission', request, { choice: 'always' })));
});

test('without an offerable proposal there is no "always", on the card or as an answer', () => {
  for (const suggestions of [undefined, [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]]) {
    const request = hook.parseRequest(raw(suggestions));
    assert.equal(request.always, undefined);
    assert.equal(hook.buildDecision('permission', request, { choice: 'always' }), undefined);
    assert.deepEqual(cardOf(suggestions).view.options.map((o) => o.key), ['once', 'no', 'tell']);
  }
});

test('the card offers "always" after Allow once, never first, with the words of the proposal', () => {
  const card = cardOf(NPM);
  assert.deepEqual(card.view.options.map((o) => o.key), ['once', 'always', 'no', 'tell']);
  assert.equal(card.view.options[1].label, rules.describe(NPM));
  const edit = cardOf(NPM, 'Write', { file_path: path.join(DIR, 'a.md'), content: 'a\n' });
  assert.deepEqual(edit.view.options.map((o) => o.key), ['once', 'session', 'always', 'no', 'tell']);
  assert.equal(model.outcomeText({ state: 'answered', outcome: model.outcomeOf('permission', { choice: 'always' }) }), 'Allowed, not to be asked again');
});

test('a large request keeps "always" off until its text was opened, and questions and plans never offer it', () => {
  const big = cardOf(NPM, 'Bash', { command: 'x'.repeat(model.MAX_INPUT_CHARS + 1) });
  assert.equal(model.grantLocked(big, 'always'), true);
  const question = cardOf(NPM, 'AskUserQuestion', { questions: [{ question: 'q', options: [{ label: 'a' }] }] });
  assert.equal(question.view.options, undefined);
  const badQuestion = cardOf(NPM, 'AskUserQuestion', {});
  assert.deepEqual(badQuestion.view.options.map((o) => o.key), ['no', 'tell']);
});
