'use strict';
// The decision digest end to end in a real window with the fake CLI (wave 3 QA, 2026-12-22): a reply with a `familiar-digest` block is drawn as a
// card in the real panel page; a click sends the text the HOST builds (`{id}: {label}`, digest-text.js) as one bracketed paste through the fake
// `claude attach`; a revision that changed since the card was drawn sends nothing; a long label, an `@` mention or a slash command goes to the
// composer only (the user reads it and presses Send); `familiar.digest.answerMode = draft` sends nothing at all.
// Oracle: docs/chat-panel-decisions.md "D-digest-ui" and src/core/digest-text.js (needsReview: more than 200 characters, a newline, an `@token`, a
// leading `/` or `!`), not what the screen shows. Evidence: the fake attach's byte log and the composer's text.
const assert = require('node:assert/strict');
const vscode = require('vscode');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const session = require('../lib/session');
const records = require('../lib/records');
const { PanelPage } = require('../lib/panel');
const { LOGIN, seed, makeIdle, attachedBytes, inputActivity } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor, waitPast } = require('../lib/wait');

const ESC = '\u001b';
const CR = '\r';
const PASTE = (text) => `${ESC}[200~${text}${ESC}[201~${CR}`;
const SEND_BOUND_MS = 25000;
// The input channel waits 1 s after it opens its terminal and confirms a message for 1.5 s: a check that nothing was written outwaits both.
const SETTLE_AND_CONFIRM_MS = 2800;
const LONG_LABEL = `Choose the long road ${'and read every line of it '.repeat(10)}`.trim();
const BUTTON = '#tx-rows .dgs-btn[data-act="opt"]';

/** A reply that ends with a digest block of one question `id` with `labels`. */
const block = (id, text, labels) => `Decision needed.\n\n\`\`\`familiar-digest\n${JSON.stringify({ v: 1, items: [{ kind: 'question', id, text, options: labels.map((label) => ({ label })) }] })}\n\`\`\`\n`;
const digest = () => vscode.workspace.getConfiguration('familiar.digest');

describe('Decision digest: a card in the panel and the click that answers it (fake CLI)', needs('e2', 'e3', 'e4'), () => {
  let page;
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    await digest().update('answerMode', undefined, vscode.ConfigurationTarget.Global);
    if (page) {
      if (!t.passed) await page.screenshot(t.name).catch(() => undefined);
      page.close();
      page = undefined;
    }
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  /** Opens the idle session LOGIN with `labels` as the options of question `id`, and waits for the card's buttons. */
  async function openCard(id, labels, { text = 'Which way?' } = {}) {
    seed(LOGIN, (t) => {
      t.user('Plan it');
      t.text(block(id, text, labels));
    });
    makeIdle(LOGIN);
    page = await PanelPage.open(LOGIN);
    await page.wait('the composer to know the session is live', (d) => d.getElementById('cmp-text') && !d.getElementById('cmp-box').hasAttribute('data-offline'));
    await page.wait('the card to show its option buttons', (d, w, sel, n) => d.querySelectorAll(sel).length === n, BUTTON, labels.length);
    return page;
  }

  const composerText = () => page.inner((d) => d.getElementById('cmp-text').value);

  it('a click sends exactly "{id}: {label}" as one paste and CR, once, and the draft stays empty', async () => {
    await openCard('Q1', ['Use SQLite', 'Use Postgres']);
    assert.equal(await page.click(`${BUTTON}[data-i="0"]`), true);
    await waitFor('the paste frame', () => attachedBytes() === PASTE('Q1: Use SQLite'), { timeoutMs: SEND_BOUND_MS });
    await waitPast(SETTLE_AND_CONFIRM_MS, 'a second write would come within the settle and confirm window');
    assert.equal(attachedBytes(), PASTE('Q1: Use SQLite'), 'one paste, nothing else, no second try');
    assert.equal(await composerText(), '', 'the draft is untouched');
  });

  it('answerMode = draft: the same click writes nothing to the session and puts the same text in the composer', async () => {
    await digest().update('answerMode', 'draft', vscode.ConfigurationTarget.Global);
    await openCard('Q2', ['Ship it', 'Wait']);
    assert.equal(await page.click(`${BUTTON}[data-i="1"]`), true);
    await waitFor('the text in the composer', async () => (await composerText()) === 'Q2: Wait', { timeoutMs: SEND_BOUND_MS });
    await waitPast(SETTLE_AND_CONFIRM_MS, 'nothing may be written to the session');
    assert.deepEqual(inputActivity(), [], 'no byte is written (a screen read may attach)');
  });

  for (const [name, label] of [['a label over 200 characters', LONG_LABEL], ['a label with an @ mention', 'Read @src/core/secret.js first'], ['a label that is a slash command', '/clear and start over']]) {
    it(`${name} goes to the composer only: the user reads it and presses Send, nothing is written to the session`, async () => {
      await openCard('Q3', [label, 'Skip']);
      assert.equal(await page.click(`${BUTTON}[data-i="0"]`), true);
      await waitFor('the text in the composer', async () => (await composerText()) === `Q3: ${label}`, { timeoutMs: SEND_BOUND_MS });
      await waitPast(SETTLE_AND_CONFIRM_MS, 'nothing may be written to the session');
      assert.deepEqual(inputActivity(), [], 'no byte is written (a screen read may attach)');
    });
  }

  it('an item that changed after the card was drawn: the old card loses its buttons and a click on it sends nothing; the new card answers', async () => {
    const file = await (async () => {
      await openCard('Q4', ['Option A', 'Option B']);
      return records.fileOf(session.fixture, LOGIN, `${session.fixture.work}/${LOGIN.folder || 'alpha'}`);
    })();
    const buttonsBefore = await page.inner((d, w, sel) => d.querySelectorAll(sel).length, BUTTON);
    assert.equal(buttonsBefore, 2);
    // A newer reply holds the same id with other text and options: the first card is a replaced revision.
    const growth = records.grow(file, { sessionId: LOGIN.sessionId, cwd: `${session.fixture.work}/${LOGIN.folder || 'alpha'}` }, (t) => t.text(block('Q4', 'Which way now?', ['Option C', 'Option D'])), 50);
    await growth.done;
    await page.wait('the older card to be replaced and the newer one to answer', (d, w, sel) => {
      const labels = [...d.querySelectorAll(`${sel} .dgs-label`)].map((e) => e.textContent.trim());
      return labels.length === 2 && labels.includes('Option C') && !labels.includes('Option A') ? labels : null;
    }, BUTTON);
    assert.match(await page.inner((d) => d.getElementById('tx-rows').innerText), /Replaced by a newer version/);
    await waitPast(SETTLE_AND_CONFIRM_MS, 'nothing may have been written while the card was replaced');
    assert.deepEqual(inputActivity(), [], 'the replaced revision sent nothing');
    assert.equal(await page.click(`${BUTTON}[data-i="0"]`), true);
    await waitFor('the paste of the NEW revision', () => attachedBytes() === PASTE('Q4: Option C'), { timeoutMs: SEND_BOUND_MS });
  });
});
