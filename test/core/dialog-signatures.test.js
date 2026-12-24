'use strict';
// The dialog signatures against screens captured from CLI 2.1.348 and 2.1.357 (test/fixtures/dialogs-<version>.json, rows as the product's
// reader gives them), and every way a screen can look like a dialog without being the one of the call.
const test = require('node:test');
const assert = require('node:assert/strict');
const { matchDialog, SIGNED_VERSIONS } = require('../../src/core/dialog-signatures');
const { signatureConfirms } = require('../../src/core/waiting-hint');
const SCREENS = require('../fixtures/dialogs-2.1.348.json');

const CALLS = {
  bash: { name: 'Bash', input: { command: 'echo famspike-hello > out1.txt' } },
  bashlong: { name: 'Bash', input: { command: `echo ${'x'.repeat(150)} > long.txt` } },
  read: { name: 'Read', input: { file_path: '/etc/hostname' } },
  fetch: { name: 'WebFetch', input: { url: 'https://example.com' } },
  write: { name: 'Write', input: { file_path: '/w/write/w1.txt' } },
  plan: { name: 'ExitPlanMode', input: { plan: '# Plan: create hello.txt\n\nContext' } },
  question: { name: 'AskUserQuestion', input: { questions: [{ question: 'Huruf mana yang kamu pilih?', options: [{ label: 'A' }, { label: 'B' }] }] } },
};
const match = (kind, screen = SCREENS[kind], call = CALLS[kind]) => matchDialog(screen.rows, screen.cols, call, { cwd: `/w/${kind}` });
/** The screen with the last row (the dialog is at the bottom) that holds `from` changed to hold `to`. */
function changed(kind, from, to) {
  const rows = SCREENS[kind].rows.map((r) => ({ ...r }));
  const row = rows.findLast((r) => r.text.includes(from));
  assert.ok(row, `${kind} shows ${from}`);
  row.text = row.text.replace(from, to);
  return { cols: SCREENS[kind].cols, rows };
}

test('each captured dialog matches its own call, with the option numbers on the screen', () => {
  const numbers = Object.fromEntries(Object.keys(CALLS).map((kind) => [kind, match(kind).options.map((o) => o.n).join('')]));
  assert.deepEqual(numbers, { bash: '1234', bashlong: '1234', read: '123', fetch: '123', write: '123', plan: '123', question: '123' });
  assert.equal(match('bash').options[0].label, 'Yes');
  assert.equal(match('question').options[2].free, true);
  assert.deepEqual(SIGNED_VERSIONS, ['2.1.348', '2.1.357']);
});

test('no screen matches the call of another screen', () => {
  for (const shown of Object.keys(CALLS)) {
    for (const asked of Object.keys(CALLS)) {
      if (shown !== asked) assert.equal(match(shown, SCREENS[shown], CALLS[asked]), undefined, `${asked} on the screen of ${shown}`);
    }
  }
});

test('a request that differs by one character from the one on the screen does not match', () => {
  const other = {
    bash: { command: 'echo famspike-hello > out1.tx' },
    read: { file_path: '/etc/hostname2' },
    fetch: { url: 'https://example.org' },
    write: { file_path: '/w/write/w2.txt' },
    plan: { plan: '# Plan: delete hello.txt' },
    question: { questions: [{ question: 'Huruf mana yang kamu pilih?', options: [{ label: 'A' }, { label: 'C' }] }] },
  };
  for (const [kind, input] of Object.entries(other)) assert.equal(match(kind, SCREENS[kind], { ...CALLS[kind], input }), undefined, kind);
});

test('a command of several lines matches only all of its lines, in order, and never passes for a one-line identity', () => {
  const ask = (command) => match('bashml', SCREENS.bashml, { name: 'Bash', input: { command } });
  const found = ask('echo one > a.txt\necho two > b.txt');
  assert.equal(found.request, 'echo one > a.txt\necho two > b.txt');
  for (const command of ['echo one > a.txt', 'echo two > b.txt\necho one > a.txt', 'echo one > a.txt\necho two > b.txt\nid', 'echo one > a.txt echo two > b.txt', 'echo one > a.txt\recho two > b.txt']) {
    assert.equal(ask(command), undefined, command);
  }
  assert.equal(signatureConfirms(found, { name: 'Bash', input: { command: 'echo one > a.txt\necho two > b.txt' } }), false);
});

test('a changed layout or a dialog in another state refuses: amend mode, other labels, a wrapped command, the cursor on the free line', () => {
  const cases = [
    ['bash', 'tab to amend · esc to cancel', 'enter to submit · esc to cancel'],
    ['bash', '1. Yes', '1. Yes, and always'],
    ['bash', '4. No', '4. Yes, all'],
    ['bash', 'Do you want to proceed?', 'Do you want to continue?'],
    ['bash', 'Bash command', 'Bash command (sub)'],
    ['bash', 'echo famspike-hello > out1.txt', 'echo famspike-hello > out1.txt && id'],
    ['write', 'w1.txt', '../w1.txt'],
    ['plan', '2. Yes, manually approve edits', '2. Yes, approve everything'],
    ['question', '❯ 1. A', '1. A'],
  ];
  for (const [kind, from, to] of cases.slice(0, -1)) assert.equal(match(kind, changed(kind, from, to)), undefined, `${kind}: ${to}`);
  const onFree = changed('question', '3. Type something else', '❯ 3. Type something else');
  assert.equal(match('question', onFree), undefined);
});

test('text of the conversation that quotes a dialog, above the input box, is not a dialog', () => {
  const screen = SCREENS.bash;
  const inputBox = ['─'.repeat(screen.cols), '❯ ', '─'.repeat(screen.cols), '  ? for shortcuts'].map((text) => ({ text, indent: 0 }));
  assert.equal(match('bash', { cols: screen.cols, rows: [...screen.rows, ...inputBox] }), undefined);
});

test('empty, cut and malformed screens give nothing', () => {
  const screen = SCREENS.bash;
  const call = CALLS.bash;
  for (const rows of [[], undefined, [{ text: '' }], screen.rows.slice(-6), screen.rows.slice(0, -2)]) {
    assert.equal(matchDialog(rows, screen.cols, call), undefined);
  }
  assert.equal(matchDialog(screen.rows, undefined, call), undefined);
  assert.equal(matchDialog(screen.rows, screen.cols, undefined), undefined);
  assert.equal(matchDialog(screen.rows, screen.cols, { name: 'Edit', input: {} }), undefined);
  assert.equal(matchDialog(screen.rows, screen.cols, { name: '__proto__', input: {} }), undefined);
  assert.equal(matchDialog(screen.rows, screen.cols, { name: 'Bash' }), undefined);
});

test('a long row with the CLI\'s bar before it still matches: a fetch whose prompt is long, a long address', () => {
  assert.ok(match('fetch', changed('fetch', 'prompt: ', '│ prompt: ')));
  assert.ok(match('fetch', changed('fetch', 'url: ', '│ url: ')));
});

test('a sub-agent\'s dialog names its agent: it matches only a sub-agent\'s call, and a plain dialog only the session\'s own', () => {
  const titled = changed('bash', 'Bash command', 'Bash command · from the general-purpose agent');
  const stop = titled.rows.findLast((r) => r.text.includes('tab to amend'));
  stop.text = stop.text.replace('tab to amend', 'tab to amend · ctrl+x ctrl+k twice to stop background agents');
  const own = CALLS.bash;
  const sub = { ...own, agentId: 'a1', agent: 'general-purpose' };
  assert.ok(match('bash', titled, sub));
  assert.equal(match('bash', titled, own), undefined);
  assert.equal(match('bash', SCREENS.bash, sub), undefined);
});

const NEWER = require('../fixtures/dialogs-2.1.357.json');
const newer = (screen, call = NEWER[screen].call) => {
  const { rows, cols, agent } = NEWER[screen];
  return matchDialog(rows, cols, { ...call, ...(agent && call === NEWER[screen].call ? { agentId: 'a1', agentLabels: ['Write sub.txt', 'general-purpose'] } : {}) }, { cwd: `/w/${screen}` });
};

test('2.1.357: each captured dialog matches its own call, with the option numbers on the screen', () => {
  const numbers = Object.fromEntries(Object.keys(NEWER).map((screen) => [screen, newer(screen) && newer(screen).options.map((o) => o.n).join('')]));
  assert.deepEqual(numbers, {
    bash: '1234', read: '123', fetch: '123', write: '123', plan: '123', question: '123', bashml: '1234', subagent: '1234', prefix: '1234',
    compound: '1234', outside: '1234', planCode: '123',
  });
});

test('2.1.357: no screen matches the call of another screen, as the session\'s own call or a sub-agent\'s', () => {
  for (const shown of Object.keys(NEWER)) {
    for (const [asked, { call }] of Object.entries(NEWER)) {
      if (shown === asked) continue;
      for (const each of [{ ...call }, { ...call, agentId: 'a1' }]) assert.equal(newer(shown, each), undefined, `${asked} on the screen of ${shown}`);
    }
  }
  const sub = { ...NEWER.subagent.call };
  assert.equal(matchDialog(NEWER.subagent.rows, NEWER.subagent.cols, sub, { cwd: '/w/subagent' }), undefined, 'a sub-agent\'s dialog is not the session\'s own');
});

test('a plan whose first line holds code in backticks matches the screen, which draws it without them; another word in it does not', () => {
  const { call } = NEWER.planCode;
  assert.match(call.input.plan, /^# Plan: rename `old\.txt` to `new\.txt`\n/);
  assert.equal(newer('planCode').request, '# Plan: rename `old.txt` to `new.txt`');
  for (const plan of ['# Plan: rename `old.txt` to `newer.txt`', '# Plan: rename `old.txt` to `new.txt', '# Plan: rename ``old.txt`` to new.txt now']) {
    assert.equal(newer('planCode', { ...call, input: { plan } }), undefined, plan);
  }
});
