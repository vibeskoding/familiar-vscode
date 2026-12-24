'use strict';
// The Familiar chat panel, composer side (epic E4): what the panel writes into a session goes through `claude attach <job id>` in a hidden
// terminal, and the fake CLI records every byte. Checked here: one message is one bracketed paste plus CR; Stop is Esc; a waiting session is
// never written to; a `!` command is the shell state of the box and the same frame. The mode picker (FC-CMP-16) asks in a modal dialog, which this window cannot show:
// its tests are in ../dialog-suite/panel-mode-dialog.e2e.js.
// Contract rules: FC-SND-01/02/03/09, FC-SHL-01 to 05 and 11/12, FC-TRN-21 (docs/chat-panel/contract/feature-contracts.md).
// Skipped with its reason until epic E4 is in the build (lib/features.js).
const assert = require('node:assert/strict');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const session = require('../lib/session');
const { PanelPage } = require('../lib/panel');
const { LOGIN, BILLING, NOTES, seed, basicConversation, makeIdle, frames, attachedBytes, attachActivity } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor, waitPast } = require('../lib/wait');

// Found by wave 3 QA on 6a469b7 (2026-12-22): the typed draft is cleared when Enter is pressed while the session waits (FC-SND-09 says it stays).

const ESC = '\u001b';
const CR = '\r';
const PASTE = (text) => `${ESC}[200~${text}${ESC}[201~${CR}`;
const SEND_BOUND_MS = 25000;
// The input channel waits 1 s after it opens its terminal and confirms a message for 1.5 s before it sends once more: a test that shows
// that nothing was written, or that nothing was written twice, outwaits both.
const SETTLE_AND_CONFIRM_MS = 2800;
const X_RATIO = [0.85, 0.9];

const composer = (page) => page.inner((d) => {
  const attr = (id, name) => (d.getElementById(id) ? d.getElementById(id).getAttribute(name) : null);
  return {
    text: d.getElementById('cmp-text').value,
    send: { hidden: d.getElementById('cmp-send').hidden, disabled: attr('cmp-send', 'aria-disabled') },
    stop: { hidden: d.getElementById('cmp-stop').hidden, disabled: attr('cmp-stop', 'aria-disabled') },
    queue: { hidden: d.getElementById('cmp-queue').hidden, disabled: attr('cmp-queue', 'aria-disabled') },
    shell: !d.getElementById('cmp-shell').hidden,
  };
});
const sendEnabled = (c) => !c.send.hidden && c.send.disabled === 'false';

/** Windows ends a terminal's process without a signal, so no `detach` is logged there: every attach process being gone says the same. */
function killed() {
  if (process.platform !== 'win32') return false;
  const alive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const attaches = session.attachLog().filter((e) => e.kind === 'attach');
  return attaches.length > 0 && attaches.every((e) => !alive(e.pid));
}

describe('Chat panel: composer and input channel (E4)', needs('e2', 'e3', 'e4'), () => {
  let page;
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    if (page) {
      if (!t.passed) await page.screenshot(t.name).catch(() => undefined);
      page.close();
      page = undefined;
    }
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  /** The panel of `row` with `build` as its transcript, idle (a finished turn) unless `working`. */
  async function openSession(row, { working = false, build = basicConversation } = {}) {
    seed(row, build);
    if (!working) makeIdle(row);
    page = await PanelPage.open(row);
    await page.wait('the composer to know the session is live', (d) => d.getElementById('cmp-text') && !d.getElementById('cmp-box').hasAttribute('data-offline'));
    return page;
  }

  it('sends a message as exactly one bracketed paste and CR, and shows it once (FC-SND-01, FC-TRN-21)', async () => {
    await openSession(BILLING);
    await page.setText('Please add a test');
    await waitFor('Send to be enabled', async () => sendEnabled(await composer(page)));
    await page.key('Enter');
    await waitFor('the paste at the fake attach', () => frames().some((f) => f.frame === 'paste'), { timeoutMs: SEND_BOUND_MS });
    assert.equal(attachedBytes(), PASTE('Please add a test'), 'one paste frame and CR, nothing else (no Ctrl+U, no second try)');
    assert.deepEqual(frames().map((f) => [f.frame, f.text, f.submitted]), [['paste', 'Please add a test', true]]);
    assert.deepEqual(session.attachLog().filter((e) => e.kind === 'attach').map((e) => e.job), [BILLING.id], 'one attach, to this session');
    assert.deepEqual(session.callsSinceReset().filter((c) => c.args[0] === 'attach').map((c) => c.args), [['attach', BILLING.id]]);
    assert.equal((await composer(page)).text, '', 'the box is empty after sending');
    await waitFor('the message in the transcript', async () => (await page.items()).filter((i) => i.k === 'user' && i.text.includes('Please add a test')).length === 1);
    await waitPast(SETTLE_AND_CONFIRM_MS, 'the input channel confirms for 1.5 s and then sends a message again; outwait it to show that it did not');
    assert.equal(attachedBytes(), PASTE('Please add a test'), 'still one frame');
    const items = await page.items();
    assert.equal(items.filter((i) => i.text.includes('Please add a test')).length, 1, 'one bubble, not a pending one next to the transcript one');
    assert.doesNotMatch(await page.pageText(), /Not sent|Retry/, 'the message is not marked as failed');
  });

  it('attaches only while it is needed: the fake attach ends after the message was taken and the turn can no longer be stopped, and the next message attaches again', async () => {
    await openSession(BILLING);
    const sendText = async (text) => {
      await page.setText(text);
      await waitFor('Send to be enabled', async () => sendEnabled(await composer(page)));
      await page.key('Enter');
    };
    // The wide terminal stays while a turn may run (so Stop is immediate) and is released at the next look at the session: WATCH_MS (3 s) later.
    const WATCH_AND_LISTING_MS = 3000 + 1500;
    await sendText('First message');
    await waitFor('the first paste', () => frames().some((f) => f.frame === 'paste'), { timeoutMs: SEND_BOUND_MS });
    const bytesAt = () => Date.parse(session.attachLog().find((e) => e.kind === 'bytes').at);
    // When the attach ended: its own `detach` record, or on Windows (no record there) the moment its process was seen gone.
    const logged = () => session.attachLog().find((e) => e.kind === 'detach' && Date.parse(e.at) > bytesAt());
    const detachAt = await waitFor('the attach to end', () => (logged() ? Date.parse(logged().at) : killed() && Date.now()), { timeoutMs: SEND_BOUND_MS });
    const attachAt = Date.parse(session.attachLog().find((e) => e.kind === 'attach').at);
    assert.ok(attachAt < bytesAt() && bytesAt() < detachAt, 'attach, then the bytes, then the end');
    assert.ok(detachAt - attachAt < SETTLE_AND_CONFIRM_MS + WATCH_AND_LISTING_MS, 'it lived for the settle, the confirmation and one look at the session, not for an idle time');
    await sendText('Second message');
    await waitFor('the second paste', () => frames().filter((f) => f.frame === 'paste').length === 2, { timeoutMs: SEND_BOUND_MS });
    const attaches = () => session.attachLog().filter((e) => e.kind === 'attach').length;
    await waitFor('the second attach to end', () => (process.platform === 'win32' ? attaches() === 2 && killed() : session.attachLog().filter((e) => e.kind === 'detach').length === 2), { timeoutMs: SEND_BOUND_MS });
    assert.equal(session.attachLog().filter((e) => e.kind === 'attach').length, 2, 'one attach per send when the sends are apart');
  });

  it('keeps a multi-line, Unicode message whole in the one frame (line breaks reach the terminal as CR: VS Code\'s sendText turns LF into CR)', async () => {
    await openSession(BILLING);
    const text = 'Line one\nSecond line \u20ac \u{1F600}';
    await page.setText(text);
    await waitFor('Send to be enabled', async () => sendEnabled(await composer(page)));
    await page.key('Enter');
    await waitFor('the paste', () => frames().some((f) => f.frame === 'paste'), { timeoutMs: SEND_BOUND_MS });
    assert.equal(attachedBytes(), PASTE(text.replace(/\n/g, CR)));
  });

  it('does not send an empty or blank box: Send stays disabled and Enter writes nothing (FC-SND-01, state matrix)', async () => {
    await openSession(BILLING);
    assert.equal((await composer(page)).send.disabled, 'true');
    await page.setText('   ');
    assert.equal((await composer(page)).send.disabled, 'true', 'spaces are not a message');
    await page.key('Enter');
    await waitPast(SETTLE_AND_CONFIRM_MS, 'a frame that would be written takes up to 1 s to open its terminal and 1.5 s to confirm');
    assert.deepEqual(attachActivity(), [], 'no attach, no byte');
  });

  it('Stop writes Esc once, never Ctrl+C, and the turn ends (FC-SND-02, 05)', async () => {
    await openSession(LOGIN, { working: true });
    await page.wait('the Stop button', (d) => !d.getElementById('cmp-stop').hidden && d.getElementById('cmp-stop').getAttribute('aria-disabled') === 'false');
    assert.equal(await page.click('#cmp-stop'), true);
    await waitFor('the Esc at the fake attach', () => frames().some((f) => f.frame === 'escape'), { timeoutMs: SEND_BOUND_MS });
    assert.equal(attachedBytes(), ESC, 'Esc and nothing else');
    assert.equal(attachedBytes().includes('\u0003'), false, 'never Ctrl+C');
    await waitFor('the turn to end', async () => (await composer(page)).stop.hidden);
    assert.deepEqual(frames().map((f) => f.frame), ['escape'], 'one Esc: the first was confirmed');
  });

  const heldItems = () => page.inner((d) => [...d.querySelectorAll('#cmp-queue-items .qi .qi-text')].map((e) => e.textContent));
  const hold = async (text) => {
    await page.setText(text);
    await waitFor('Queue to be enabled', async () => {
      const c = await composer(page);
      return !c.queue.hidden && c.queue.disabled === 'false';
    });
    assert.equal(await page.click('#cmp-queue'), true);
    await waitFor(`the held item ${text}`, async () => (await heldItems()).includes(text));
  };

  it('holds a message typed while the agent works, writing nothing, and sends it as exactly one paste when the turn ends (FC-SND-03)', async () => {
    await openSession(LOGIN, { working: true });
    await hold('and then the logout page');
    assert.match(await page.pageText(), /Queued/);
    await waitPast(SETTLE_AND_CONFIRM_MS, 'a frame that would be written takes up to 1 s to open its terminal and 1.5 s to confirm');
    assert.deepEqual(attachActivity().filter((e) => e.kind !== 'attach'), [], 'not one byte while the turn runs');
    makeIdle(LOGIN);
    await waitFor('the held message to be sent', () => frames().some((f) => f.frame === 'paste'), { timeoutMs: SEND_BOUND_MS });
    assert.equal(attachedBytes(), PASTE('and then the logout page'));
    await waitFor('the item to leave the queue', async () => (await heldItems()).length === 0);
    await waitPast(SETTLE_AND_CONFIRM_MS, 'the channel confirms for 1.5 s; outwait it to show the message is not written twice');
    assert.equal(attachedBytes(), PASTE('and then the logout page'), 'still one frame');
    await waitFor('the message in the transcript', async () => (await page.items()).filter((i) => i.k === 'user' && i.text.includes('and then the logout page')).length === 1);
  });

  it('a held item can be removed, so it is never written, and another sent now while the turn runs (FC-SND-03)', async () => {
    await openSession(LOGIN, { working: true });
    await hold('drop this one');
    await hold('send this one now');
    assert.equal(await page.click('#cmp-queue-items .qi:first-child .qi-remove'), true);
    await waitFor('the removed item to go', async () => (await heldItems()).join() === 'send this one now');
    assert.equal(await page.click('#cmp-queue-items .qi:first-child .qi-sendNow'), true);
    await waitFor('the paste', () => frames().some((f) => f.frame === 'paste'), { timeoutMs: SEND_BOUND_MS });
    makeIdle(LOGIN);
    await waitPast(SETTLE_AND_CONFIRM_MS, 'the turn has ended: nothing else may go out');
    assert.equal(attachedBytes(), PASTE('send this one now'), 'the removed item was never written');
    assert.deepEqual(await heldItems(), []);
  });

  it('the held items of a long, busy chat are the last thing in it and a real pointer works their three buttons', async () => {
    await openSession(LOGIN, {
      working: true,
      build: (t) => {
        for (let n = 0; n < 150; n += 1) {
          t.user(`Question ${n}: why does the login fail on step ${n}?`);
          t.text(`Answer ${n}: the session cookie lacked SameSite, and the redirect dropped it. `.repeat(6));
        }
      },
    });
    await hold('first held');
    await hold('second held');
    await hold('third held');
    assert.deepEqual(await heldItems(), ['first held', 'second held', 'third held'], `each message is held once; written: ${JSON.stringify(frames())}`);
    assert.equal(await page.inner((d) => Boolean(d.getElementById('cmp-queue-items').closest('#tx-scroller'))), true, 'inside the chat, no dock');
    assert.equal(await page.pointer('#cmp-queue-items .qi:nth-child(2) .qi-edit'), true, 'nothing covers Edit');
    await page.wait('the edit popup', (d) => !d.querySelector('.qi-layer').hidden);
    await page.inner((d) => { const f = d.getElementById('qi-field'); f.value = 'second edited'; f.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.equal(await page.pointer('.qi-save'), true, 'nothing covers Save');
    await waitFor('the edited text', async () => (await heldItems())[1] === 'second edited');
    assert.equal(await page.pointer('#cmp-queue-items .qi:nth-child(1) .qi-remove'), true, 'nothing covers Remove');
    await waitFor('the removed item to go', async () => {
      const held = await heldItems();
      if (held.join() === 'second edited,third held') return true;
      throw new Error(`held: ${JSON.stringify(held)}`);
    });
    assert.equal(await page.pointer('#cmp-queue-items .qi:nth-child(1) .qi-sendNow'), true, 'nothing covers Send now');
    await waitFor('the paste', () => frames().some((f) => f.frame === 'paste'), { timeoutMs: SEND_BOUND_MS });
    assert.equal(attachedBytes(), PASTE('second edited'));
    await waitFor('the other item to stay', async () => (await heldItems()).join() === 'third held');
  });

  describe('a session that waits for an answer (FC-SND-09, FC-SHL-05)', () => {
    const REASON = /Answer the request first/;
    const wait = () => session.setAgent(LOGIN.id, { state: 'waiting', waitingFor: 'permission prompt' });
    const ends = () => session.setAgent(LOGIN.id, (row) => { Object.assign(row, { state: 'working' }); delete row.waitingFor; });

    it('writes nothing into it for Enter or a click on Send with a message or a shell command, and opens no terminal (the safety rule of FC-SND-09)', async () => {
      wait();
      await openSession(LOGIN, { working: true });
      for (const draft of ['Hello there', '!ls docs']) {
        await page.setText(draft);
        await page.key('Enter');
      }
      await page.setText('Hello there');
      await page.inner((d) => { const b = [...d.querySelectorAll('#cmp-send, #cmp-queue')].find((x) => !x.hidden); if (b) b.click(); });
      await waitPast(SETTLE_AND_CONFIRM_MS, 'a frame that would be written takes up to 1 s to open its terminal and 1.5 s to confirm');
      assert.deepEqual(attachActivity().filter((e) => e.kind !== 'attach'), [], 'no byte or frame written (a hidden attach may open; it writes nothing)');
    });

    it('keeps the draft, disables Send and Queue and says why under the box while it waits, and gives them back when the wait ends (FC-SND-09, FC-SHL-05)', async () => {
      try {
        wait();
        await openSession(LOGIN, { working: true });
        await page.setText('Hello there');
        await page.wait('the reason', (d, w, re) => new RegExp(re).test(d.body.innerText), REASON.source);
        await page.key('Enter');
        assert.equal((await composer(page)).text, 'Hello there', 'the draft stays in the box (FC-SND-09: "the typed draft stays")');
        const held = await composer(page);
        assert.ok(held.send.hidden || held.send.disabled === 'true', `Send is disabled: ${JSON.stringify(held.send)}`);
        assert.ok(held.queue.hidden || held.queue.disabled === 'true', `Queue is disabled: ${JSON.stringify(held.queue)}`);
        ends();
        await waitFor('the reason to go and the draft to be sendable', async () => {
          const c = await composer(page);
          return !REASON.test(await page.pageText()) && ((!c.send.hidden && c.send.disabled === 'false') || (!c.queue.hidden && c.queue.disabled === 'false'));
        });
        assert.equal((await composer(page)).text, 'Hello there', 'the held-back draft is still there');
      } finally {
        // Under the known-bug marker the failure ends the test at once; the held send is still being answered by the host, and its frame must not land in the next test.
        await waitPast(SETTLE_AND_CONFIRM_MS, 'the host finishes the refused send before the next test resets');
      }
    });
  });

  describe('shell mode (FC-SHL)', () => {
    const SHELL_ROW = { shell: { stdout: 'a.md', stderr: '' } };
    const openShell = async () => {
      session.setAgent(BILLING.id, SHELL_ROW);
      return openSession(BILLING);
    };

    it('a leading ! puts the box in a visible monospace shell state and sends the same frame with the ! restored; the box is normal and empty after (SHL-A)', async () => {
      await openShell();
      assert.equal((await composer(page)).shell, false, 'a normal box is not in shell state');
      await page.setText('!');
      await waitFor('the shell state', async () => (await composer(page)).shell);
      await page.setText('!ls docs');
      const look = await page.inner((d, w) => {
        const canvas = d.createElement('canvas').getContext('2d');
        const xHeight = (cs) => {
          canvas.font = `${parseFloat(cs.fontSize)}px ${cs.fontFamily}`;
          const m = canvas.measureText('x');
          return m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
        };
        const text = w.getComputedStyle(d.getElementById('cmp-text'));
        const body = w.getComputedStyle(d.querySelector('.md') || d.body);
        return { textFamily: text.fontFamily, bodyFamily: body.fontFamily, ratio: xHeight(text) / xHeight(body) };
      });
      assert.notEqual(look.textFamily, look.bodyFamily, 'the command is drawn in the monospace font');
      assert.ok(look.ratio >= X_RATIO[0] && look.ratio <= X_RATIO[1], `x-height ratio ${look.ratio.toFixed(3)} of the command text outside ${X_RATIO} (FC-SHL-03, FC-CODE-01)`);
      await waitFor('Send', async () => sendEnabled(await composer(page)));
      await page.key('Enter');
      await waitFor('the paste', () => frames().some((f) => f.frame === 'paste'), { timeoutMs: SEND_BOUND_MS });
      assert.equal(attachedBytes(), PASTE('!ls docs'), 'the same frame as a message, with the ! first');
      const after = await composer(page);
      assert.deepEqual([after.text, after.shell], ['', false], 'empty and out of shell state');
    });

    it('draws a sent command as one row on the user side: "$ command" and a closed Output part, no Errors part for an empty one, no tool group, no bubble (SHL-G, FC-SHL-11, 12)', async () => {
      await openShell();
      await page.setText('!ls docs');
      await waitFor('Send', async () => sendEnabled(await composer(page)));
      await page.key('Enter');
      const row = await waitFor('the shell row', () => page.inner((d) => {
        const item = [...d.querySelectorAll('#tx-rows .tx-item')].find((el) => el.innerText.includes('ls docs') && el.innerText.includes('$'));
        return item ? { k: item.dataset.k, text: item.innerText, inGroup: Boolean(item.closest('.group')) } : null;
      }), { timeoutMs: SEND_BOUND_MS });
      assert.match(row.text, /\$\s*ls docs/, 'the line "$ command"');
      assert.notEqual(row.k, 'tools', 'a shell command is not a tool call');
      assert.equal(row.inGroup, false);
      assert.match(row.text, /Output/, 'a part for the standard output');
      assert.doesNotMatch(row.text, /Errors/, 'no part for an empty standard error');
      assert.doesNotMatch(row.text, /exit|status code/i, 'no exit status anywhere');
      assert.doesNotMatch(row.text, /a\.md/, 'the output is folded by default');
      const bubbles = (await page.items()).filter((i) => i.k === 'user' && /bash-|ls docs/.test(i.text));
      assert.deepEqual(bubbles, [], 'neither record is drawn as a user message');
      const opened = await page.inner((d) => {
        const button = [...d.querySelectorAll('#tx-rows button, #tx-rows summary')].find((b) => /Output/.test(b.innerText + (b.getAttribute('aria-label') || '')));
        if (!button) return false;
        button.click();
        return true;
      });
      assert.equal(opened, true, 'the Output part can be opened');
      await page.wait('the output text', (d) => /a\.md/.test(d.getElementById('tx-rows').innerText));
    });

    it('Backspace on the bare mark leaves the shell state and empties the box (SHL-B, FC-SHL-02)', async () => {
      await openShell();
      await page.setText('!');
      await waitFor('the shell state', async () => (await composer(page)).shell);
      await page.press('Backspace', { keyCode: 8 });
      await waitFor('the box to return to normal and empty', async () => {
        const c = await composer(page);
        return !c.shell && c.text === '';
      });
      assert.deepEqual(attachActivity(), [], 'leaving the state writes nothing');
    });

    it('Esc on a command leaves the shell state and keeps the command as plain text (SHL-B, FC-SHL-02)', async () => {
      await openShell();
      await page.setText('!ls');
      await waitFor('the shell state', async () => (await composer(page)).shell);
      await page.key('Escape');
      await waitFor('the box to return to normal and keep "ls"', async () => {
        const c = await composer(page);
        return !c.shell && c.text === 'ls';
      });
      assert.deepEqual(attachActivity(), [], 'leaving the state writes nothing');
    });
  });

  /** Opens an old session (no job runs it), sends `text`, and checks that it was continued once under its own id and then got the text. */
  async function continuesOnSend(row, text, args) {
    // The title is in the transcript too: a session `claude agents` does not list is named from it, and the tab is found by that name.
    // Without it the name was the first prompt once the saved conversations had been read again, and the old name before (CI, 1.94).
    seed(row, (t) => {
      basicConversation(t);
      t.aiTitle(row.name);
    });
    page = await PanelPage.open(row);
    await page.wait('the transcript', (d) => d.getElementById('cmp-text') && d.body.textContent.includes('SameSite'));
    await page.setText(text);
    await waitFor('Send to be enabled', async () => sendEnabled(await composer(page)));
    assert.deepEqual(session.callsSinceReset().filter((c) => c.args[0] === '--resume'), [], 'opening continues nothing');
    await page.key('Enter');
    await waitFor('the paste at the fake attach', () => frames().some((f) => f.frame === 'paste'), { timeoutMs: SEND_BOUND_MS });
    assert.deepEqual(frames().map((f) => [f.frame, f.text, f.submitted]), [['paste', text, true]]);
    const launches = session.callsSinceReset().filter((c) => c.args[0] === '--resume').map((c) => c.args);
    assert.deepEqual(args ? launches : launches.map((a) => a.slice(0, 3)), [args || ['--resume', row.sessionId, '--bg']]);
  }

  it('sends to a stopped job: Send is enabled, continues the same session once, then writes the message', async () => {
    session.setAgent(NOTES.id, { resumesIdle: true });
    // No flag at all: the CLI copies a session with a job when it is given one.
    await continuesOnSend(NOTES, 'Carry on with the notes', ['--resume', NOTES.sessionId, '--bg']);
  });

  it('sends to a saved session that claude agents does not list: continued under its own id, then written', async () => {
    session.changeSessions((all) => all.filter((r) => r.id !== BILLING.id));
    await continuesOnSend(BILLING, 'Pick this up again');
  });

  it('a CLI that copies instead of continuing: the empty copy is removed, the panel says so, and a second Send starts no other', async () => {
    session.setAgent(NOTES.id, { copies: true });
    seed(NOTES, basicConversation);
    page = await PanelPage.open(NOTES);
    await page.wait('the transcript', (d) => d.getElementById('cmp-text') && d.body.textContent.includes('SameSite'));
    await page.setText('Carry on with the notes');
    const calls = (verb) => session.callsSinceReset().filter((c) => c.args[0] === verb);
    for (let press = 1; press <= 2; press += 1) {
      await waitFor('Send to be enabled', async () => sendEnabled(await composer(page)));
      await page.key('Enter');
      await page.wait('the note about the copy', (d) => /removed the copy and sent nothing/.test(d.body.innerText));
      // Nothing was written, so the box gets the message back: only then is this press over.
      await waitFor('the draft back in the box', async () => (await composer(page)).text === 'Carry on with the notes');
    }
    assert.deepEqual(calls('--resume').map((c) => c.args), [['--resume', NOTES.sessionId, '--bg']], 'one launch for two presses');
    assert.equal(calls('rm').length, 1);
    assert.deepEqual(frames(), [], 'nothing is typed anywhere');
  });
});
