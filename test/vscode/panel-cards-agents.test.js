'use strict';
// Hook cards of sub-agents: what another asker does must not take a waiting card away, and two agents with the same command each get one.
const test = require('node:test');
const assert = require('node:assert/strict');
const hook = require('../../src/core/hook-protocol');
const card = require('../../src/core/card-model');

const SID = '00000000-0000-4000-8000-000000000001';

test('a request and an event of a sub-agent name it; a main-thread one has no agent', () => {
  const payload = { session_id: SID, tool_name: 'Bash', tool_input: { command: 'x' }, agent_id: 'a4034552b3d76c1d2', agent_type: 'general-purpose' };
  const sub = hook.parseRequest(JSON.stringify(payload));
  assert.deepEqual([sub.agentId, sub.agentType], ['a4034552b3d76c1d2', 'general-purpose']);
  assert.equal(hook.parseRequest(JSON.stringify({ ...payload, agent_id: '../a' })).agentId, undefined);
  const line = { v: 1, t: 1, id: '-', ev: 'PostToolUse', what: 'state', session: SID, tool: 'Bash' };
  assert.equal(hook.parseEventLine(JSON.stringify({ ...line, agent: 'a1' })).agent, 'a1');
  assert.equal(hook.parseEventLine(JSON.stringify({ ...line, agent: '' })).agent, undefined);
});

test('a tool that ran resolves only a card of the same asker', () => {
  const store = new card.CardStore();
  const add = (n, agentId) => store.add(card.build({ id: `179792583652800000${n}-1`, request: { sessionId: SID, toolName: 'Bash', toolInput: { command: 'x' }, agentId } }));
  const sub = add(1, 'a1');
  const main = add(2);
  const later = Number.MAX_SAFE_INTEGER;
  assert.equal(store.oldestOpen('Bash', later, undefined).id, main.id);
  assert.equal(store.oldestOpen('Bash', later, 'a1').id, sub.id);
  assert.equal(store.oldestOpen('Bash', later, 'a2'), undefined);
});
