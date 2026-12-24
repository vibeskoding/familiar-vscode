'use strict';
// The chat panel, compaction (owner requests 2026-12-22): "Compact now" is reachable without the context ring's threshold (session menu and context popover), and a
// "Prompt is too long" error gets `/compact` by itself or, when Familiar does not act, a Compact now button on the error row. Synthetic sessions and the fake CLI only.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const session = require('../lib/session');
const { PanelPage, cwdOf } = require('../lib/panel');
const records = require('../lib/records');
const { encode } = require('../fixtures/build');
const { BILLING, seed, basicConversation, makeIdle, frames } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor, waitPast } = require('../lib/wait');

const SEND_BOUND_MS = 25000;
const COMPACT_MS = 2500;
const AFTER_ERROR_MS = 5000;

const tooLong = (t) => t.add('assistant', { isApiErrorMessage: true, error: 'invalid_request', message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'Prompt is too long' }] } });
const lowUsage = basicConversation;
const tooLongAtOpen = (t) => { t.user('Review this large paste'); tooLong(t); };

const state = (page) => page.inner((d) => {
  const g = (id) => d.getElementById(id);
  const visible = (el) => Boolean(el) && !el.closest('[hidden]') && el.getBoundingClientRect().width > 0;
  return {
    ring: visible(g('cmp-ring')),
    menuItem: Boolean(d.querySelector('#session-menu [data-item="compact"]')),
    errorButton: [...d.querySelectorAll('.tx-item.error [data-act="compact-now"]')].filter(visible).length,
    compactingRow: d.querySelectorAll('.compacting-row').length,
    dividers: [...d.querySelectorAll('.divider.wavy .label')].map((e) => e.textContent),
    text: d.body.innerText,
  };
});

const clickMenuCompact = async (page) => {
  await page.click('#session-menu-button');
  await page.wait('the session menu', (d) => !d.getElementById('session-menu').hidden);
  await page.wait('Compact Conversation to be offered', (d) => d.querySelector('#session-menu [data-item="compact"]').getAttribute('aria-disabled') === 'false');
  return page.click('#session-menu [data-item="compact"]');
};
const compactFrames = () => frames().filter((f) => f.frame === 'paste' && f.text === '/compact');
/** Every frame the fake attach took, with its time: what a failed count is explained by. */
const written = () => frames().map((f) => `${f.at} ${f.frame} ${(f.text || '').slice(0, 40)}`).join('\n');

describe('Chat panel: compaction', needs('e2', 'e3', 'e4'), () => {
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

  let row;
  let made = 0;
  /** A session of its own for each test: the panel's transcript reader only follows appends, as the CLI only appends. */
  async function open(build, { working = false } = {}) {
    made += 1;
    const id = String(made).repeat(8).slice(0, 8);
    row = { ...BILLING, id: `c0${id.slice(2)}`, sessionId: `${id}-1111-4111-8111-${id}0000`, name: `Compaction case ${made}` };
    session.addBackground(row);
    seed(row, build);
    if (!working) makeIdle(row);
    session.setAgent(row.id, { compactMs: COMPACT_MS });
    page = await PanelPage.open(row);
    await page.wait('the composer to know the session is live', (d) => d.getElementById('cmp-text') && !d.getElementById('cmp-box').hasAttribute('data-offline'));
    return page;
  }

  it('at low usage the session menu has Compact Conversation: two clicks send /compact once, the row animates and the divider appears', async () => {
    await open(lowUsage);
    // The usage arrives with the next state of the session, after the composer knows that it is live.
    await page.wait('the context ring', (d) => !d.getElementById('cmp-ring').hidden);
    const before = await state(page);
    assert.equal(before.ring, true, 'the ring shows at every level');
    assert.equal(before.menuItem, true);
    assert.equal(await clickMenuCompact(page), true);
    await waitFor('/compact at the fake attach', () => compactFrames().length === 1, { timeoutMs: SEND_BOUND_MS });
    await page.wait('the compacting row', (d) => d.querySelector('.compacting-row'));
    // A missing divider says what the attach took, what the session's row is and how its transcript ends.
    await page.wait('the divider', (d) => d.querySelector('.divider.wavy .label')).catch((err) => {
      const file = path.join(session.fixture.configDir, 'projects', encode(cwdOf(row)), `${row.sessionId}.jsonl`);
      const agent = JSON.parse(fs.readFileSync(session.fixture.stateFile, 'utf8')).sessions.find((r) => r.id === row.id);
      const tail = fs.readFileSync(file, 'utf8').trim().split('\n').slice(-4).map((l) => l.slice(0, 160)).join('\n');
      const attached = session.attachLog().map((e) => `${e.at} ${e.kind} ${e.frame || ''} ${e.submitted === undefined ? '' : e.submitted}`).join('\n');
      throw new Error(`${err.message}\nattach:\n${attached}\nrow: ${JSON.stringify(agent)}\ntranscript:\n${tail}`);
    });
    assert.equal(compactFrames().length, 1, written());
    // The divider comes with the transcript and the end of the row with the next state of the session: two messages.
    await page.wait('the row ends with the boundary', (d) => !d.querySelector('.compacting-row'));
    const after = await state(page);
    assert.match(after.dividers[0], /^Compacted · /, 'a compaction the user asked for is not called automatic');
    assert.equal(after.compactingRow, 0, 'the row ends with the boundary');
  });

  it('at low usage the context ring opens the context popover, and its Compact now sends /compact', async () => {
    await open(lowUsage);
    await page.wait('the context ring', (d) => d.getElementById('cmp-ring') && !d.getElementById('cmp-ring').hidden);
    await page.click('#cmp-ring');
    await page.wait('the popover', (d) => d.querySelector('#cmp-pop:not([hidden]) .cmp-pop-button'));
    await page.click('#cmp-pop .cmp-pop-button');
    await waitFor('/compact at the fake attach', () => compactFrames().length === 1, { timeoutMs: SEND_BOUND_MS });
  });

  it('a "Prompt is too long" that arrives while the panel is open gets /compact once by itself, then the failed message again, and an Auto-compacted divider', async () => {
    await open(basicConversation);
    const file = path.join(session.fixture.configDir, 'projects', encode(cwdOf(row)), `${row.sessionId}.jsonl`);
    const t = records.Transcript.after(file, { sessionId: row.sessionId, cwd: cwdOf(row) });
    t.user('Review this large paste');
    tooLong(t);
    fs.appendFileSync(file, t.text_());
    await waitFor('/compact at the fake attach', () => compactFrames().length === 1, { timeoutMs: SEND_BOUND_MS });
    await page.wait('the compacting row', (d) => d.querySelector('.compacting-row'));
    await waitFor('the failed message again', () => frames().some((f) => f.frame === 'paste' && f.text === 'Review this large paste'), { timeoutMs: SEND_BOUND_MS });
    await page.wait('the divider', (d) => /^Auto-compacted/.test((d.querySelector('.divider.wavy .label') || {}).textContent || ''));
    await waitPast(AFTER_ERROR_MS, 'the same error must not be answered a second time');
    assert.equal(compactFrames().length, 1, 'once');
  });

  it('a "Prompt is too long" already there when the panel opens: the error row offers Compact now, and /compact goes by itself only once per error', async () => {
    await open(tooLongAtOpen);
    await page.wait('the button on the error row', (d) => d.querySelector('.tx-item.error [data-act="compact-now"]'));
    await waitFor('/compact at the fake attach', () => compactFrames().length === 1, { timeoutMs: SEND_BOUND_MS });
    await waitPast(AFTER_ERROR_MS, 'no second send');
    assert.equal(compactFrames().length, 1);
  });

  it('with familiar.autoCompact off the error stays and its row has a Compact now button that sends /compact', async () => {
    const vscode = require('vscode');
    await vscode.workspace.getConfiguration('familiar').update('autoCompact', false, vscode.ConfigurationTarget.Global);
    try {
      await open(tooLongAtOpen);
      await page.wait('the button on the error row', (d) => d.querySelector('.tx-item.error [data-act="compact-now"]'));
      await waitPast(AFTER_ERROR_MS, 'nothing is sent by itself');
      assert.equal(compactFrames().length, 0);
      await page.click('.tx-item.error [data-act="compact-now"]');
      await waitFor('/compact at the fake attach', () => compactFrames().length === 1, { timeoutMs: SEND_BOUND_MS });
    } finally {
      await vscode.workspace.getConfiguration('familiar').update('autoCompact', undefined, vscode.ConfigurationTarget.Global);
    }
  });
});
