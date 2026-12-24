'use strict';
// The CLI's Rewind dialog as observed on 2.1.348 (2026-12-23): the screens are read, and the drive presses only what the screen showed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { listOf, confirmOf, draftOf, firstLine, sameLine, driveRewind, rewindScreen } = require('../../src/core/rewind-screen');
const { ESC, KEYS } = require('../../src/core/input-frames');

const rows = (text) => text.split('\n').map((t) => ({ text: t }));
const RULE = '─'.repeat(40);
const prompt = (draft) => rows(`● done\n${RULE}\n❯ ${draft}\n${RULE}\n  ⏵⏵ accept edits on`);
const listScreen = (prompts, at) => rows([
  '● done', '  Rewind', '  Restore the code and/or conversation to the point before…',
  ...[...prompts, '(current)'].flatMap((p, k) => [`  ${k === at ? '❯' : ' '} ${p}`, k < prompts.length ? '    No code changes' : '']),
  '  ↑/↓ to navigate · enter to continue · esc to cancel',
].join('\n'));
const confirmScreen = (quote, options, title = 'Restore to the point before you sent this message:') => rows([
  '  Rewind', `  ${title}`, ...quote.map((q) => `  │ ${q}`), '  │ (11s ago)', '  The conversation goes back to before this message.',
  ...options.map((o, k) => `  ${k === 0 ? '❯' : ' '} ${k + 1}. ${o}`), '  enter to confirm · esc to go back',
].join('\n'));

const ALL = ['Restore code and conversation', 'Restore conversation', 'Restore code', 'Summarize from here', 'Summarize up to here', 'Never mind'];

/** A CLI that answers the keys as observed: Esc twice opens the list from an empty box and clears a draft otherwise. */
function cli({ prompts = ['one', 'two…', 'three'], draft = '', options = ALL, title } = {}) {
  const state = { draft, view: 'prompt', at: prompts.length, keys: [], escs: 0 };
  const io = {
    now: () => (state.clock = (state.clock || 0) + 500),
    sleep: async () => {},
    press: async (key) => {
      state.keys.push(key);
      if (key === ESC && state.view === 'list') state.view = 'prompt';
      else if (key === ESC && state.view === 'confirm') state.view = 'list';
      else if (key === ESC) {
        state.escs += 1;
        if (state.escs < 2) return;
        if (state.draft) state.draft = '';
        else [state.view, state.at] = ['list', prompts.length];
      } else if (key === KEYS.up) state.at = Math.max(0, state.at - 1);
      else if (key === KEYS.enter) state.view = 'confirm';
      else if (state.view === 'confirm') [state.view, state.draft, state.chose] = ['prompt', prompts[state.at], options[Number(key) - 1]];
      state.escs = 0;
    },
    look: async (match) => {
      if (state.view === 'list') return match(listScreen(prompts, state.at));
      if (state.view === 'confirm') return match(confirmScreen([prompts[state.at].replace(/…$/, '')], options, title));
      return match(prompt(state.draft));
    },
  };
  return { state, io };
}

test('the list and the confirmation are read; other screens are not', () => {
  assert.equal(listOf(listScreen(['one', 'two'], 1)).cursor, 'two');
  assert.notEqual(listOf(listScreen(['one', 'one'], 0)).key, listOf(listScreen(['one', 'one'], 1)).key, 'a move between equal rows is seen');
  assert.deepEqual(confirmOf(confirmScreen(['a', 'b'], ALL)), { quote: ['a', 'b'], options: { both: '1', conversation: '2', code: '3' } });
  const noCode = confirmScreen(['a'], ['Restore conversation', 'Never mind'], 'Restore the conversation to the point before you sent this message:');
  assert.deepEqual(confirmOf(noCode).options, { conversation: '1' });
  assert.equal(listOf(prompt('')), undefined);
  assert.equal(confirmOf(listScreen(['one'], 0)), undefined);
});

test('the prompt box: empty, a placeholder, a draft, or not on screen', () => {
  assert.equal(draftOf(prompt('')), '');
  assert.equal(draftOf(prompt('Press up to edit queued messages')), '');
  assert.equal(draftOf(prompt('half a thought')), 'half a thought');
  assert.equal(draftOf(rows('● done')), undefined);
});

test('a row is the prompt when it is its first line, cut or not; the paste wrapper is not the first line', () => {
  assert.equal(firstLine('<pasted_content id="ac2e">\n  Fix   it\nplease'), 'Fix it');
  assert.ok(sameLine('Fix it…', 'Fix it'));
  assert.ok(sameLine('Fix the whole th…', 'Fix the whole thing'));
  assert.ok(!sameLine('Fix it', 'Fix that'));
  assert.ok(!sameLine('…', 'Fix it'));
  assert.ok(sameLine('été 🚀', 'été 🚀 encore'));
});

test('drive: the prompt is found from the bottom, the chosen restore pressed, and the refilled box cleared', async () => {
  const { state, io } = cli();
  assert.equal(await driveRewind(io, { first: 'two', choice: 'both' }), 'done');
  assert.equal(state.chose, 'Restore code and conversation');
  assert.equal(state.draft, '');
  assert.deepEqual(state.keys, [ESC, ESC, KEYS.up, KEYS.up, KEYS.enter, '1', ESC, ESC]);
});

test('drive: a draft in the box is cleared first, and equal prompts are counted from the bottom', async () => {
  const { state, io } = cli({ prompts: ['go', 'go', 'go'], draft: 'typed in the terminal' });
  assert.equal(await driveRewind(io, { first: 'go', skip: 2, choice: 'conversation' }), 'done');
  assert.equal(state.keys.filter((k) => k === KEYS.up).length, 3);
  assert.equal(state.chose, 'Restore conversation');
});

test('drive: a message that is not in the list, or a choice the CLI does not offer, closes the dialog and presses no digit', async () => {
  const missing = cli();
  assert.equal(await driveRewind(missing.io, { first: 'gone', choice: 'conversation' }), 'notFound');
  assert.equal(missing.state.view, 'prompt');
  assert.ok(!missing.state.keys.some((k) => /^\d$/.test(k)));
  const unoffered = cli({ options: ['Restore conversation', 'Never mind'] });
  assert.equal(await driveRewind(unoffered.io, { first: 'three', choice: 'code' }), 'noOption');
  assert.equal(unoffered.state.view, 'prompt');
});

test('drive: a screen that never shows the list is noDialog, with only Esc pressed', async () => {
  const keys = [];
  let clock = 0;
  const io = { now: () => (clock += 1000), sleep: async () => {}, press: async (k) => { keys.push(k); }, look: async (match) => match(prompt('')) };
  assert.equal(await driveRewind(io, { first: 'one', choice: 'conversation' }), 'noDialog');
  assert.ok(keys.every((k) => k === ESC));
});

test('only a version whose dialog was read is driven, and only where a screen can be read', () => {
  const make = (version, platform) => rewindScreen({ cliVersion: () => version, platform }).supported();
  assert.equal(make('2.1.348', 'linux'), true);
  assert.equal(make('2.1.348', 'darwin'), true);
  assert.equal(make('2.1.357', 'linux'), true);
  assert.equal(make('2.1.348', 'win32'), false);
  assert.equal(make('2.1.349', 'linux'), false);
  assert.equal(make(undefined, 'linux'), false);
});

test('security: each Enter, digit and arrow carries a look that fails once another screen is over the dialog', async () => {
  const { state, io } = cli();
  const press = io.press;
  const looks = [];
  io.press = async (key, onScreen) => {
    if (key === ESC) return press(key);
    looks.push([key, await onScreen()]);
    const view = state.view;
    state.view = 'prompt';
    looks.push([key, await onScreen()]);
    state.view = view;
    return press(key);
  };
  assert.equal(await driveRewind(io, { first: 'two', choice: 'both' }), 'done');
  assert.deepEqual(looks, [KEYS.up, KEYS.up, KEYS.enter, '1'].flatMap((key) => [[key, true], [key, false]]));
});

test('drive: a key that is refused mid-way does not leave the dialog open', async () => {
  for (const refusedKey of [KEYS.up, KEYS.enter, '1']) {
    const { state, io } = cli();
    const press = io.press;
    io.press = async (key, onScreen) => {
      if (key === refusedKey) throw Object.assign(new Error('waiting'), { refusal: 'waiting' });
      return press(key, onScreen);
    };
    await assert.rejects(driveRewind(io, { first: 'two', choice: 'both' }), { refusal: 'waiting' }, refusedKey);
    assert.equal(state.view, 'prompt', `closed after ${JSON.stringify(refusedKey)}`);
  }
});

test('drive: a choice the CLI never takes is closed again, not left on the screen', async () => {
  const { state, io } = cli();
  const press = io.press;
  io.press = async (key, onScreen) => (key === '1' ? undefined : press(key, onScreen));
  assert.equal(await driveRewind(io, { first: 'two', choice: 'both' }), 'unconfirmed');
  assert.equal(state.view, 'prompt');
});
