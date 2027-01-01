'use strict';
// The mode a screen says and the walk from one mode to another (src/core/mode-screen.js), on screens drawn as CLI 2.1.357 draws them
// and against a fake session whose Shift+Tab cycles as the CLI's does: every switch, with and without Bypass in the cycle, with agents
// below the status line, idle and while a turn runs, and what a lost press, a dialog or an unreadable screen leave behind.
const test = require('node:test');
const assert = require('node:assert/strict');
const { modeOfRows, walkTo, looserOnTheWay } = require('../../src/core/mode-screen');
const { MODES } = require('../../src/core/composer-protocol');
const { closableScreen } = require('../../src/core/cli-screens');

const BYPASS = 'bypassPermissions';
const LOOSENESS = { plan: 0, default: 1, acceptEdits: 2, auto: 3, bypassPermissions: 4 };
const STATUS = { default: '⏸ manual mode on', acceptEdits: '⏵⏵ accept edits on', plan: '⏸ plan mode on', bypassPermissions: '⏵⏵ bypass permissions on', auto: '⏵⏵ auto mode on' };
const AGENT_COUNTS = [0, 1, 2, 6];
const RULE = '─'.repeat(100);
const NAMED_RULE = `${'─'.repeat(60)} v070-module ─`;

const rows = (...lines) => lines.map((text) => ({ text }));
const tree = (agents) => (agents ? ['', '  ● main', ...Array.from({ length: agents }, (_, i) => `  ◯ agent-${i}  ⏵⏵ bypass permissions on`)] : []);
const statusLine = (mode, agents) => `  ${STATUS[mode]} · ${agents ? `← ${agents} agents · ` : ''}esc to interrupt · ↓ to manage`;

/** A screen of a session in `mode` with `agents` running: the conversation, the input box, a status line of the user's, then the CLI's. */
const screen = (mode, { agents = 0, above = ['● Done.'], custom = ['  Opus 5.6 xhigh │ repo │ 85k/1M 11%'], box = ['❯ '], below } = {}) => rows(
  ...above, '', NAMED_RULE, ...box, RULE, ...custom, ...(below || [statusLine(mode, agents), ...tree(agents)]),
);

for (const mode of MODES) {
  for (const agents of AGENT_COUNTS) {
    test(`the mode ${mode} is read with ${agents} agents below the status line`, () => {
      assert.equal(modeOfRows(screen(mode, { agents })), mode);
    });
  }
}

test('the status line is found among the rows of a status line of the user\'s, under a long draft and above a rule of their own', () => {
  assert.equal(modeOfRows(screen('plan', { custom: ['  one', '  two', '  three', '  four'] })), 'plan');
  assert.equal(modeOfRows(screen('auto', { box: ['❯ first line of a draft', '  second line', '  third line'] })), 'auto');
  assert.equal(modeOfRows(screen('auto', { agents: 2, custom: [`  ${'─'.repeat(40)}`, RULE, '  Opus'] })), 'auto');
});

for (const [what, drawn] of [
  ['a reply that names a mode, with no status line', screen('default', { above: ['● The line reads:', '  ⏵⏵ bypass permissions on'], below: ['  ? for shortcuts'] })],
  ['an agent\'s row, with no status line', screen('default', { below: ['', '  ● main', '  ⏵⏵ bypass permissions on', '  ◯ x  ⏵⏵ auto mode on'] })],
  ['a dialog in the place of the box', rows('● Done.', RULE, ' Bash command', '   echo', '   ⏵⏵ auto mode on', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', ' Esc to cancel')],
  ['a list of commands under the box', screen('default', { below: ['  /help   Show help', '  /model  Set the model'] })],
  ['an empty screen', rows()],
  ['a screen with no box', rows('● Done.', '  ⏵⏵ accept edits on')],
]) {
  test(`no mode is read from ${what}`, () => {
    assert.equal(modeOfRows(drawn), undefined);
  });
}

test('a screen that Esc closes is recognised with the tree of agents below it', () => {
  const dialog = [RULE, '  Select model', '  ❯ 1. Opus', '  Enter to confirm · Esc to cancel'];
  assert.equal(closableScreen(rows(...dialog)), 'model');
  assert.equal(closableScreen(rows(...dialog, ...tree(6))), 'model');
});

/**
 * A session whose Shift+Tab cycles like the CLI's and whose screen is drawn as above. `lost` names the presses (from 1) that change
 * nothing; `onPress(n, mode)` can change the session or answer for the press. `entered` lists every mode the session was in.
 */
function fakeSession(start, { bypass = true, agents = 0, lost = [], onPress = () => undefined } = {}) {
  const cycle = MODES.filter((mode) => bypass || mode !== BYPASS);
  const state = { mode: start, presses: 0, entered: [], blind: 0, clock: 0 };
  return {
    state,
    io: {
      read: async () => (state.blind && state.blind-- ? undefined : modeOfRows(screen(state.mode, { agents }))),
      press: async () => {
        state.presses += 1;
        const answer = onPress(state.presses, state);
        if (answer) return answer;
        if (!lost.includes(state.presses)) {
          state.mode = cycle[(cycle.indexOf(state.mode) + 1) % cycle.length];
          state.entered.push(state.mode);
        }
        return 'sent';
      },
      sleep: async (ms) => { state.clock += ms; },
      now: () => state.clock,
    },
  };
}

const PAIRS = MODES.flatMap((from) => MODES.filter((target) => target !== from).map((target) => [from, target]));
const ceiling = (from, target) => Math.max(LOOSENESS[from], LOOSENESS[target]);

test('there are 20 pairs of a switch', () => assert.equal(PAIRS.length, 20));

for (const bypass of [true, false]) {
  for (const agents of AGENT_COUNTS) {
    // A session without Bypass cannot stand in it.
    for (const [from, target] of PAIRS.filter(([from]) => bypass || from !== BYPASS)) {
      const name = `${from} to ${target}, ${bypass ? 'with' : 'without'} Bypass in the cycle, ${agents} agents`;
      test(`idle: ${name}`, async () => {
        const session = fakeSession(from, { bypass, agents });
        const got = await walkTo({ from, target, ...session.io });
        if (bypass || target !== BYPASS) {
          assert.deepEqual([got, session.state.mode], [{ result: 'done', mode: target }, target]);
        } else {
          assert.deepEqual([got.result, got.stray, session.state.mode], ['absent', undefined, from]);
        }
      });
      test(`a turn runs: ${name}`, async () => {
        const session = fakeSession(from, { bypass, agents });
        const got = await walkTo({ from, target, ...session.io, mayEnter: async () => false });
        const looser = session.state.entered.filter((mode) => LOOSENESS[mode] > ceiling(from, target));
        assert.deepEqual(looser, [], 'no looser mode was entered');
        assert.equal(got.stray, undefined);
        const reached = !looserOnTheWay(from, target) && (bypass || target !== BYPASS);
        if (reached) assert.equal(got.result, 'done');
        else assert.ok(got.result === 'busy' || got.result === 'absent' || got.result === 'done', got.result);
        if (got.result !== 'done') assert.equal(got.mode, session.state.mode);
      });
    }
  }
}

// From plan to default the way is Bypass (press 1), auto (press 2), default (press 3).
const STRAY_WALK = { from: 'plan', target: 'default' };

test('one lost press is made again', async () => {
  const session = fakeSession('plan', { lost: [2] });
  assert.deepEqual(await walkTo({ ...STRAY_WALK, ...session.io }), { result: 'done', mode: 'default' });
});

test('a walk that stops in a looser mode steps on out of it and reaches the target', async () => {
  const session = fakeSession('plan', { lost: [2, 3] });
  assert.deepEqual(await walkTo({ ...STRAY_WALK, ...session.io }), { result: 'done', mode: 'default' });
});

for (const [what, options, result] of [
  ['every later press is lost', { lost: [2, 3, 4, 5, 6, 7, 8] }, 'stuck'],
  ['a dialog opens', { onPress: (n) => (n > 1 ? 'waiting' : undefined) }, 'waiting'],
  ['the input channel fails', { onPress: (n) => (n > 1 ? 'failed' : undefined) }, 'failed'],
  ['the screen stops saying a mode', { onPress: (n, state) => { if (n === 1) state.blind = 1e9; } }, 'lost'],
]) {
  test(`a walk that cannot leave Bypass because ${what} says that the session may be in it`, async () => {
    const session = fakeSession('plan', options);
    const got = await walkTo({ ...STRAY_WALK, ...session.io });
    assert.deepEqual([got.result, got.stray], [result, BYPASS]);
    assert.ok(session.state.presses <= 12, 'the presses are bounded');
  });
}

test('one frame that cannot be read is looked at again', async () => {
  const session = fakeSession('plan', { onPress: (n, state) => { if (n === 1) state.blind = 1; } });
  assert.deepEqual(await walkTo({ ...STRAY_WALK, ...session.io }), { result: 'done', mode: 'default' });
});

test('a walk that never passes Bypass and loses the screen warns of nothing', async () => {
  const session = fakeSession('default', { onPress: (n, state) => { state.blind = 1e9; } });
  const got = await walkTo({ from: 'default', target: 'plan', ...session.io });
  assert.deepEqual([got.result, got.mode, got.stray], ['lost', undefined, undefined]);
});

test('a walk whose first press is refused has pressed nothing and warns of nothing', async () => {
  const session = fakeSession('plan', { onPress: () => 'noLive' });
  assert.deepEqual(await walkTo({ ...STRAY_WALK, ...session.io }), { result: 'noLive', mode: 'plan' });
});
