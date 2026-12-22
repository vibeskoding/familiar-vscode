'use strict';
// Security review F-1, F-5: what a click sends is bound to the revision the user read (R-D13), but what the host remembers about the send is keyed
// by the item key alone (`dg.local`, src/vscode/panel-digest.js) and a prompt is matched to an item by the id at its start alone
// (src/core/digest-index.js addUser). So an answer given to one revision can answer another. These tests FAIL on 69b4246.
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanup } = require('../core/helpers');
const { reply, question, lastRows, click, settle, open, revs, waitFor } = require('./digest-support');

test.after(cleanup);

const SENTINEL = { kind: 'decision', n: 99, text: 'marks the end of the transcript read' };

test('an answer queued for one revision never answers a newer revision of the same id', async () => {
  const { t, panel, input, append } = await open((tr) => tr.text(reply([question('O-4', 'Allow writing a hook?', ['yes', 'no']), SENTINEL])));
  try {
    const r = await revs(panel, ['q:O-4', 'd:99']);
    // The agent is working, so the click is queued (FC-SND-03).
    input.state.sendResult = { status: 'queued' };
    click(panel, 'digest.answer', { key: 'q:O-4', rev: r['q:O-4'], option: 0 });
    await waitFor(() => input.calls.send.length === 1, 'the queued send');
    assert.equal(input.calls.send[0][1], 'O-4: yes');
    // Meanwhile the assistant re-asks the same id with another meaning; then the queued message reaches the transcript.
    append((tr) => {
      tr.text(reply([question('O-4', 'Delete all branches?', ['yes', 'no'])]));
      tr.user('O-4: yes');
      tr.text(reply([{ ...SENTINEL, n: 100 }]));
    });
    await waitFor(() => lastRows(panel)['q:O-4'].text === 'Delete all branches?', 'the new revision');
    click(panel, 'digest.watch', { keys: ['q:O-4', 'd:99', 'd:100'] });
    await waitFor(() => lastRows(panel)['d:100'], 'the end of the transcript read');
    const row = lastRows(panel)['q:O-4'];
    assert.equal(row.state, 'open', 'the user never read "Delete all branches?": the "yes" they sent was for the old question');
  } finally {
    t.cleanup();
  }
});

test('a failed send of one revision does not make the next revision show Not sent, and Retry never resends the old text', async () => {
  const { t, panel, input, append } = await open((tr) => tr.text(reply([question('O-4', 'Allow writing a hook?', ['yes', 'no'])])));
  try {
    const r = await revs(panel, ['q:O-4']);
    input.state.sendResult = { status: 'failed' };
    click(panel, 'digest.answer', { key: 'q:O-4', rev: r['q:O-4'], option: 0 });
    await waitFor(() => lastRows(panel)['q:O-4'].state === 'failed', 'the failed row');
    append((tr) => tr.text(reply([question('O-4', 'Delete all branches?', ['yes', 'no'])])));
    await waitFor(() => lastRows(panel)['q:O-4'].rev !== r['q:O-4'], 'the new revision');
    const fresh = lastRows(panel)['q:O-4'];
    assert.equal(fresh.state, 'open', 'a new question is a new row, not "Not sent"');
    click(panel, 'digest.retry', { key: 'q:O-4', rev: fresh.rev });
    await settle();
    assert.equal(input.calls.retry.length, 0, 'the old text "O-4: yes" is not resent for a question the user has not answered');
  } finally {
    t.cleanup();
  }
});

test('an answer is credited to the item that was clicked, not to a longer id that the text also starts with', async () => {
  // Ids may end in a colon: "X" with the option ":yes" sends "X: :yes", which the id trie also reads as an answer to the id "X:".
  const { t, panel, input, append } = await open((tr) => tr.text(reply([question('X', 'Question one', [':yes']), question('X:', 'Question two', ['ok']), SENTINEL])));
  try {
    const r = await revs(panel, ['q:X', 'q:X:', 'd:99']);
    click(panel, 'digest.answer', { key: 'q:X', rev: r['q:X'], option: 0 });
    await waitFor(() => input.calls.send.length === 1, 'the send');
    assert.equal(input.calls.send[0][1], 'X: :yes');
    append((tr) => {
      tr.user('X: :yes');
      tr.text(reply([{ ...SENTINEL, n: 100 }]));
    });
    click(panel, 'digest.watch', { keys: ['q:X', 'q:X:', 'd:100'] });
    await waitFor(() => lastRows(panel)['d:100'], 'the end of the transcript read');
    assert.equal(lastRows(panel)['q:X'].state, 'answered', 'question one was answered');
    assert.equal(lastRows(panel)['q:X:'].state, 'open', 'question two was not');
  } finally {
    t.cleanup();
  }
});

test('the user setting answerMode=draft cannot be overridden by the page asking for mode=send', async () => {
  const { t, panel, input } = await open((tr) => tr.text(reply([question('O-4', 'Allow writing a hook?', ['yes', 'no'])])), { fake: { settings: { 'familiar.digest.answerMode': 'draft' } } });
  try {
    const r = await revs(panel, ['q:O-4']);
    click(panel, 'digest.answer', { key: 'q:O-4', rev: r['q:O-4'], option: 0 });
    await waitFor(() => panel.got('composer.insert').length === 1, 'control: the plain click puts the text in the composer');
    assert.equal(input.calls.send.length, 0);
    click(panel, 'digest.answer', { key: 'q:O-4', rev: r['q:O-4'], option: 1, mode: 'send' });
    await settle();
    assert.equal(input.calls.send.length, 0, 'a message that asks for "send" must not turn a user who chose "draft" into one who sends at once');
  } finally {
    t.cleanup();
  }
});
