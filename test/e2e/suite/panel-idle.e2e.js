'use strict';
// A session the CLI lists as `state: blocked`, `status: idle`, no `waitingFor` is idle: it accepts sends. One with `waitingFor` set (or
// status `waiting`) refuses them (src/core/input-channel.js, owner decision of 2026-12-22 on feat/panel-int a62b771). Also here: the
// composer has no length limit, and `/exit` closes the tab while the session keeps running.
// Oracle: the CLI listing shape named above and docs/chat-panel/contract (FC-SND-01, FC-SND-09); evidence is the fake attach's byte log
// and the calls the fake CLI received.
const assert = require('node:assert/strict');
const fs = require('fs');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const session = require('../lib/session');
const { PanelPage, panelTabs } = require('../lib/panel');
const { BILLING, seed, basicConversation, listedIdle, frames, attachedBytes, inputActivity, isScreenRead, writers } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor, waitPast } = require('../lib/wait');

const ESC = '\u001b';
const CR = '\r';
const PASTE = (text) => `${ESC}[200~${text}${ESC}[201~${CR}`;
const SEND_BOUND_MS = 25000;
const SETTLE_AND_CONFIRM_MS = 2800;
const LONG_CHARS = 130000; // above the 102,400 bytes of the removed FC-CMP-15 limit
const ENDING_VERBS = new Set(['stop', 'rm', 'kill', 'respawn']);

const jobOf = (row) => JSON.parse(fs.readFileSync(session.fixture.stateFile, 'utf8')).sessions.find((s) => s.id === row.id);
const endingCalls = () => session.callsSinceReset().filter((c) => ENDING_VERBS.has(c.args[0])).map((c) => c.args);
/** The CLI's own idle: a live process, `blocked`, `idle`, nothing it waits for. */
const cliIdle = (row) => session.setAgent(row.id, (job) => { Object.assign(job, { state: 'blocked', status: 'idle' }); delete job.waitingFor; });
/** Anything written into the session: bytes or frames. A refusal may still open the hidden `claude attach` (kind `attach`), which writes nothing. */
const written = inputActivity;
const sendEnabled = (page) => page.inner((d) => !d.getElementById('cmp-send').hidden && d.getElementById('cmp-send').getAttribute('aria-disabled') === 'false');

describe('Chat panel: idle accepts sends, waiting refuses, no limits, /exit (E8, E4)', needs('e2', 'e3', 'e4', 'e8'), () => {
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

  async function openIdle(patch) {
    seed(BILLING, basicConversation);
    cliIdle(BILLING);
    if (patch) session.setAgent(BILLING.id, patch);
    // Familiar still holds the listing of reset(), where this session works: a tab opened on it starts the read-only attach that shows the
    // reply being written, and "no attach at all" then fails for a session the test believes is idle. Two more listings started (the
    // earlier wait) did not prove that one had ended with the new state: wait for the sidebar to draw it.
    await listedIdle(BILLING);
    page = await PanelPage.open(BILLING);
    await page.composerReady('the composer');
  }

  it('a blocked/idle session with no waitingFor accepts a send: one paste frame and CR to that job', async () => {
    await openIdle();
    await page.setText('Carry on');
    await waitFor('Send to be enabled', () => sendEnabled(page));
    await page.key('Enter');
    await waitFor('the paste', () => frames().some((f) => f.frame === 'paste'), { timeoutMs: SEND_BOUND_MS });
    assert.equal(attachedBytes(), PASTE('Carry on'));
    // The tab of a session at rest may read its screen once (panel-stream.js, `lookOnce`): an attach of its own that writes nothing.
    assert.equal(writers().length, 1, 'one attach was written to');
    assert.ok(session.callsSinceReset().filter((c) => c.args[0] === 'attach').every((c) => isScreenRead(c.args) && c.args[1] === BILLING.id), 'every attach is to that job');
  });

  it('the same session with waitingFor set refuses: nothing written', async () => {
    await openIdle({ waitingFor: 'permission prompt' });
    await page.setText('Carry on');
    await page.key('Enter');
    await waitPast(SETTLE_AND_CONFIRM_MS, 'a frame that would be written takes up to 1 s to open its terminal and 1.5 s to confirm');
    assert.deepEqual(written(), [], 'no byte written into a session that waits for an answer');
  });

  it('a refused send keeps the draft in the box (FC-SND-09: the typed draft stays)', async () => {
    await openIdle({ waitingFor: 'permission prompt' });
    await page.setText('Carry on');
    await page.key('Enter');
    await waitPast(SETTLE_AND_CONFIRM_MS, 'the refusal comes after the hidden attach opens (up to 1 s) and a fresh listing');
    assert.equal(await page.inner((d) => d.getElementById('cmp-text').value), 'Carry on', 'the draft stays in the box');
  });

  it('status waiting without waitingFor refuses too (a waiting row is any of the three signals)', async () => {
    await openIdle({ status: 'waiting' });
    await page.setText('Carry on');
    await page.key('Enter');
    await waitPast(SETTLE_AND_CONFIRM_MS, 'same bound as above');
    assert.deepEqual(written(), []);
  });

  it(`has no length limit: a ${LONG_CHARS}-character message with lines and Unicode goes out whole in one frame`, async () => {
    await openIdle();
    const text = `${'Léngth € \u{1F600} line\n'.repeat(LONG_CHARS / 20)}end`;
    await page.setText(text);
    assert.equal(await page.inner((d) => d.getElementById('cmp-text').value.length), text.length, 'the box kept every character');
    await waitFor('Send to be enabled', () => sendEnabled(page));
    await page.key('Enter');
    await waitFor('the paste', () => frames().some((f) => f.frame === 'paste'), { timeoutMs: SEND_BOUND_MS });
    assert.equal(attachedBytes(), PASTE(text.replace(/\n/g, CR)));
    await page.delivered('the long message in the transcript, so it is not left pending for a later test of this session');
  });

  it('/exit closes this tab, writes nothing, stops and removes nothing, and the session stays in Background', async () => {
    await openIdle();
    const was = jobOf(BILLING);
    await page.setText('/exit');
    await page.key('Enter').catch(() => undefined); // the tab closes under the call: its DevTools connection ends
    await waitFor('the tab to close', () => panelTabs().length === 0);
    page.close();
    page = undefined;
    await waitPast(SETTLE_AND_CONFIRM_MS, 'a typed /exit or a stop on close would show within the input channel\'s open and confirm delays');
    assert.deepEqual(written(), [], '/exit is never typed into the session');
    assert.deepEqual(endingCalls(), []);
    assert.deepEqual(jobOf(BILLING), was, 'the job is untouched');
    assert.ok((await session.backgroundTexts()).some((t) => t.includes(BILLING.name)));
  });

  // The slash menu opens as soon as "/" is typed and Enter used to complete the highlighted command instead of sending it, so whether the tab
  // closed depended on whether the session's command list had arrived (about every second run). The pause before Enter varies so the loop
  // covers a list that is not there yet, one arriving, and one that is there.
  it('/exit closes the tab on every one of 50 tries, whatever the state of the command list, and writes nothing', async () => {
    const TRIES = 50;
    const PAUSES_MS = [0, 100, 300, 700];
    for (let i = 0; i < TRIES; i += 1) {
      await openIdle().catch((e) => { throw new Error(`try ${i + 1} could not open the panel: ${e.message}`); });
      await page.setText('/exit');
      await waitPast(PAUSES_MS[i % PAUSES_MS.length], 'the command list may arrive meanwhile');
      await page.key('Enter').catch(() => undefined);
      await waitFor(`tab ${i + 1} to close`, () => panelTabs().length === 0);
      page.close();
      page = undefined;
      assert.deepEqual(written(), [], `try ${i + 1}: /exit is never typed into the session`);
      await session.reset();
    }
    assert.deepEqual(endingCalls(), []);
  });
});
