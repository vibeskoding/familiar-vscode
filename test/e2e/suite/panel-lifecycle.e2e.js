'use strict';
// Closing the Familiar chat panel keeps the session running (docs/chat-panel-decisions.md: a panel never owns a session; the session is a
// background job that outlives every tab). Closing a tab must never stop, remove or restart the job, with or without a message sent
// through it, and opening the session again shows the same conversation. Evidence: the calls the fake CLI received and the fake job state.
const assert = require('node:assert/strict');
const fs = require('fs');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const session = require('../lib/session');
const { PanelPage, panelTabs, closePanels } = require('../lib/panel');
const { LOGIN, BILLING, seed, basicConversation, makeIdle, frames, attachActivity } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor, waitPast } = require('../lib/wait');

const SETTLE_MS = 2500;
const SEND_BOUND_MS = 25000;
const ENDING_VERBS = new Set(['stop', 'rm', 'kill', 'respawn']);

const jobOf = (row) => JSON.parse(fs.readFileSync(session.fixture.stateFile, 'utf8')).sessions.find((s) => s.id === row.id);
const endingCalls = () => session.actionCallsSinceReset().filter((c) => ENDING_VERBS.has(c.args[0])).map((c) => c.args);

describe('Chat panel: closing the panel keeps the session running (E2, E4)', needs('e2', 'e3', 'e4'), () => {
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

  it('closing the tab of a working session stops, removes and restarts nothing, and the row stays in Background', async () => {
    seed(LOGIN, basicConversation);
    const was = jobOf(LOGIN);
    page = await PanelPage.open(LOGIN);
    await page.wait('the transcript', (d) => d.getElementById('tx-rows').innerText.includes('SameSite'));
    page.close();
    page = undefined;
    await closePanels();
    await waitFor('the tab to be gone', () => panelTabs().length === 0);
    await waitPast(SETTLE_MS, 'a stop or a removal on close would be issued within the host\'s next ticks');
    assert.deepEqual(endingCalls(), [], 'no stop, rm, kill or respawn');
    assert.deepEqual(jobOf(LOGIN), was, 'the job is exactly as it was: same state, same process');
    assert.ok((await session.backgroundTexts()).some((t) => t.includes(LOGIN.name)), 'still listed in Background');
  });

  it('closing the tab after a message was sent through it leaves the job as the message left it, and a new tab shows the same conversation', async () => {
    seed(BILLING, basicConversation);
    makeIdle(BILLING);
    page = await PanelPage.open(BILLING);
    await page.wait('the composer to know the session is live', (d) => d.getElementById('cmp-text') && !d.getElementById('cmp-box').hasAttribute('data-offline'));
    await page.setText('Keep going');
    await waitFor('Send to be enabled', () => page.inner((d) => d.getElementById('cmp-send').getAttribute('aria-disabled') === 'false'));
    await page.key('Enter');
    await waitFor('the paste at the fake attach', () => frames().some((f) => f.frame === 'paste'), { timeoutMs: SEND_BOUND_MS });
    const sent = jobOf(BILLING);
    page.close();
    page = undefined;
    await closePanels();
    await waitFor('the tab to be gone', () => panelTabs().length === 0);
    await waitPast(SETTLE_MS, 'the attach ends with the tab; a stop would follow within the host\'s next ticks');
    assert.deepEqual(endingCalls(), [], 'closing ends the attach, never the job');
    assert.equal(jobOf(BILLING).pid, sent.pid, 'the job keeps its process');
    assert.equal(attachActivity().filter((e) => e.kind === 'frame' && e.frame === 'paste').length, 1, 'the message was written once, not again on close');
    page = await PanelPage.open(BILLING);
    await page.wait('the same conversation', (d) => d.getElementById('tx-rows').innerText.includes('SameSite'));
    assert.equal(panelTabs().length, 1);
  });
});
