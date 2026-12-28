'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const hook = require('../../src/core/hook-protocol');

const SID = '11111111-1111-4111-8111-111111111111';
const CWD = path.resolve('/work/p');
const request = (extra = {}) => JSON.stringify({ session_id: SID, cwd: CWD, permission_mode: 'default', tool_name: 'Bash', tool_input: { command: 'ls' }, ...extra });
const ID = '1766000000000000000-4242';

test('isCardId: only a time in nanoseconds, a dash and a process id', () => {
  assert.ok(hook.isCardId(ID));
  for (const bad of ['', '..', '../x', `${ID}/x`, '1766000000000000000', '123-4', '1766000000000000000-', `${ID}\n`, 'a'.repeat(30), 5, undefined, null, '17660000000000000000000-1']) {
    assert.ok(!hook.isCardId(bad), String(bad));
  }
});

test('spoolPaths: every path stays inside the folder, and a bad id throws', () => {
  const paths = hook.spoolPaths(path.resolve('/s'));
  assert.equal(paths.req(ID), path.join(path.resolve('/s'), 'req', `${ID}.json`));
  assert.equal(paths.dec(ID), path.join(path.resolve('/s'), 'dec', ID));
  assert.equal(paths.cancel(ID), path.join(path.resolve('/s'), 'cancel', ID));
  for (const bad of ['../lease', '..\\x', `${ID}/../../x`, '']) {
    assert.throws(() => paths.dec(bad), /not a card id/);
    assert.throws(() => paths.req(bad), /not a card id/);
    assert.throws(() => paths.cancel(bad), /not a card id/);
  }
});

test('kindOf: the two interactive tools have their own card, every other tool asks permission', () => {
  assert.equal(hook.kindOf('AskUserQuestion'), 'question');
  assert.equal(hook.kindOf('ExitPlanMode'), 'plan');
  for (const tool of ['Bash', 'Write', 'mcp__x__y', '', 'askuserquestion']) assert.equal(hook.kindOf(tool), 'permission', tool);
});

test('parseRequest: a good request keeps what a card needs and drops the rest', () => {
  const parsed = hook.parseRequest(request({ transcript_path: '/secret', model: 'x', prompt_id: 'y' }));
  assert.deepEqual(parsed, { ok: true, sessionId: SID, toolName: 'Bash', toolInput: { command: 'ls' }, cwd: CWD, mode: 'default' });
  assert.equal(hook.parseRequest(request({ session_id: SID.toUpperCase() })).sessionId, SID, 'a session id is lower-cased');
});

test('parseRequest: refuses with a reason', () => {
  const reason = (raw) => hook.parseRequest(raw).reason;
  assert.equal(reason('{'), 'json');
  assert.equal(reason('[]'), 'shape');
  assert.equal(reason('null'), 'shape');
  assert.equal(reason(5), 'size');
  assert.equal(reason(request({ session_id: 'nope' })), 'session');
  assert.equal(reason(request({ session_id: `${SID}x` })), 'session');
  assert.equal(reason(request({ tool_name: '' })), 'tool');
  assert.equal(reason(request({ tool_name: 'x'.repeat(201) })), 'tool');
  assert.equal(reason(request({ tool_name: 7 })), 'tool');
  assert.equal(reason(request({ tool_input: [] })), 'input');
  assert.equal(reason(request({ tool_input: 'ls' })), 'input');
  assert.equal(reason(request({ tool_input: null })), 'input');
});

test('parseRequest: size limit is the byte length, at the cap and one over', () => {
  const base = request({ tool_input: { command: '' } });
  const at = request({ tool_input: { command: 'x'.repeat(hook.LIMITS.REQUEST_BYTES - Buffer.byteLength(base)) } });
  assert.equal(Buffer.byteLength(at), hook.LIMITS.REQUEST_BYTES);
  assert.equal(hook.parseRequest(at).ok, true);
  assert.equal(hook.parseRequest(`${at} `).reason, 'size');
  // Multi-byte text counts as bytes, not characters.
  const wide = request({ tool_input: { command: 'é'.repeat(hook.LIMITS.REQUEST_BYTES / 2) } });
  assert.equal(hook.parseRequest(wide).reason, 'size');
});

test('parseRequest: a relative cwd or a long mode is left out, not trusted', () => {
  const parsed = hook.parseRequest(request({ cwd: 'relative/dir', permission_mode: 'x'.repeat(41) }));
  assert.equal(parsed.ok, true);
  assert.ok(!('cwd' in parsed) && !('mode' in parsed));
});

test('parseEventLine: accepts what the hooks write, refuses everything else', () => {
  const line = (o) => JSON.stringify({ v: 1, t: 1766000000000000000, id: ID, pid: 3, ev: 'PermissionRequest', what: 'end', reason: 'decided', ...o });
  assert.deepEqual(hook.parseEventLine(line()), { ev: 'PermissionRequest', what: 'end', id: ID, t: 1766000000000000000, reason: 'decided' });
  const state = hook.parseEventLine(line({ id: '-', ev: 'PostToolUse', what: 'state', reason: undefined, session: SID.toUpperCase(), tool: 'Bash', mode: 'bypassPermissions' }));
  assert.deepEqual(state, { ev: 'PostToolUse', what: 'state', id: '-', t: 1766000000000000000, session: SID, tool: 'Bash', mode: 'bypassPermissions' });
  assert.equal(hook.parseEventLine(line({ t: '1766000000000000000' })).t, 1766000000000000000, 'the sh hook may write the time as text');
  for (const bad of ['', '{', '[]', 'null', line({ v: 2 }), line({ ev: 'Evil' }), line({ what: 'x' }), line({ id: '../x' }), line({ reason: 'because' }), `${line()}${' '.repeat(hook.LIMITS.EVENT_LINE_CHARS)}`]) {
    assert.equal(hook.parseEventLine(bad), undefined, bad.slice(0, 40));
  }
  const dirty = hook.parseEventLine(line({ what: 'state', session: 'x', tool: 'y'.repeat(201), mode: 'a b' }));
  assert.ok(dirty && !('session' in dirty) && !('tool' in dirty) && !('mode' in dirty), 'unusable members are dropped, the line stays');
});

const parse = (json) => JSON.parse(json).hookSpecificOutput;

test('buildDecision permission: allow once, edit freely for the session (edit tools only), deny, deny with a note', () => {
  const bash = { toolName: 'Bash', toolInput: {} };
  const write = { toolName: 'Write', toolInput: {} };
  assert.deepEqual(parse(hook.buildDecision('permission', bash, { choice: 'once' })), { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } });
  assert.deepEqual(parse(hook.buildDecision('permission', write, { choice: 'session' })).decision, {
    behavior: 'allow', updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
  });
  assert.equal(hook.buildDecision('permission', bash, { choice: 'session' }), undefined, 'no edit-freely grant for a command');
  assert.equal(parse(hook.buildDecision('permission', bash, { choice: 'no' })).decision.behavior, 'deny');
  assert.equal(parse(hook.buildDecision('permission', bash, { choice: 'tell', note: 'use make instead' })).decision.message, 'use make instead');
  assert.match(parse(hook.buildDecision('permission', bash, { choice: 'tell', note: '   ' })).decision.message, /denied/, 'an empty note falls back to a plain message');
  assert.equal(hook.buildDecision('permission', bash, { choice: 'approve' }), undefined);
  assert.equal(hook.buildDecision('permission', bash, {}), undefined);
});

test('buildDecision question: the answers go into updatedInput next to the original questions; a skip is a deny', () => {
  const req = { toolName: 'AskUserQuestion', toolInput: { questions: [{ question: 'Pick', options: [] }] } };
  const out = parse(hook.buildDecision('question', req, { answers: { Pick: 'Beta' } })).decision;
  assert.equal(out.behavior, 'allow');
  assert.deepEqual(out.updatedInput.answers, { Pick: 'Beta' });
  assert.deepEqual(out.updatedInput.questions, req.toolInput.questions);
  assert.equal(parse(hook.buildDecision('question', req, { skip: true })).decision.behavior, 'deny');
  assert.equal(hook.buildDecision('question', req, { answers: {} }), undefined);
  assert.equal(hook.buildDecision('question', req, { answers: { Pick: 3 } }), undefined);
  assert.equal(hook.buildDecision('question', req, {}), undefined);
});

test('buildDecision plan: approve echoes the input, keep planning is a deny with the feedback', () => {
  const req = { toolName: 'ExitPlanMode', toolInput: { plan: '1. do it' } };
  assert.deepEqual(parse(hook.buildDecision('plan', req, { choice: 'approve' })).decision, { behavior: 'allow', updatedInput: { plan: '1. do it' }, updatedPermissions: [{ type: 'setMode', mode: 'default', destination: 'session' }] });
  assert.equal(parse(hook.buildDecision('plan', req, { choice: 'revise', note: 'smaller steps' })).decision.message, 'smaller steps');
  assert.match(parse(hook.buildDecision('plan', req, { choice: 'revise' })).decision.message, /Keep planning/);
  assert.equal(hook.buildDecision('plan', req, { choice: 'once' }), undefined);
  assert.equal(hook.buildDecision('nope', req, { choice: 'once' }), undefined);
  assert.equal(hook.buildDecision('plan', req, null), undefined);
});

test('a decision that repeats the whole input fits: a plan over 64 KiB, a long question, and the limit itself', () => {
  assert.ok(hook.LIMITS.DECISION_BYTES > hook.LIMITS.REQUEST_BYTES, 'any request that can be shown can be answered');
  const plan = { toolName: 'ExitPlanMode', toolInput: { plan: '\u00e9'.repeat(70000) } };
  for (const choice of ['approve', 'auto']) {
    const decision = hook.buildDecision('plan', plan, { choice });
    assert.ok(hook.isDecision(decision), choice);
    assert.equal(parse(decision).decision.updatedInput.plan, plan.toolInput.plan, 'the plan is whole');
  }
  const question = 'q'.repeat(70000);
  assert.ok(hook.isDecision(hook.buildDecision('question', { toolName: 'AskUserQuestion', toolInput: { questions: [{ question, options: [] }] } }, { answers: { [question]: 'A' } })));
  const allow = hook.buildDecision('permission', {}, { choice: 'once' });
  const atLimit = allow + ' '.repeat(hook.LIMITS.DECISION_BYTES - allow.length);
  assert.ok(hook.isDecision(atLimit));
  assert.ok(!hook.isDecision(`${atLimit} `), 'one byte over');
});

test('cleanNote: controls, bidi and tag characters out, line breaks kept, capped', () => {
  assert.equal(hook.cleanNote('a\u202Eb\u0000c\u200Bd\u{E0041}e', ''), 'abcde');
  assert.equal(hook.cleanNote('line1\r\nline2\rline3', ''), 'line1\nline2\nline3');
  assert.equal(hook.cleanNote('x'.repeat(hook.LIMITS.NOTE_CHARS + 5), '').length, hook.LIMITS.NOTE_CHARS);
  assert.equal(hook.cleanNote('', 'fallback'), 'fallback');
  assert.equal(hook.cleanNote(undefined, 'fallback'), 'fallback');
});

test('isDecision: only the fixed shape with allow or deny, within the size cap', () => {
  const ok = hook.buildDecision('permission', { toolName: 'Bash', toolInput: {} }, { choice: 'once' });
  assert.ok(hook.isDecision(ok));
  assert.ok(hook.isDecision(ok.replace('"allow"', '"deny"')));
  for (const bad of ['', 'x', '{}', ok.replace('"allow"', '"maybe"'), ok.replace('PermissionRequest', 'Other'), `${ok.slice(0, -1)}`, ok.replace('"behavior":"allow"', '"behavior":"allow'), 5, undefined]) {
    assert.ok(!hook.isDecision(bad), String(bad).slice(0, 50));
  }
  const huge = hook.buildDecision('permission', { toolName: 'Bash', toolInput: {} }, { choice: 'tell', note: 'x'.repeat(hook.LIMITS.NOTE_CHARS) });
  assert.ok(hook.isDecision(huge));
  assert.ok(!hook.isDecision(`${huge.slice(0, -3)}${' '.repeat(hook.LIMITS.DECISION_BYTES)}"}}}`));
});
