'use strict';
// The model picker against the fake CLI (`claude attach`): a click on a version is the user's choice of one visible `/model <id>`, typed as one bracketed
// paste and CR; the effort slider is `/effort <level>`; the Ultracode switch is `/effort ultracode on|off`; the picker names nothing but catalogue ids and
// types nothing else; and the check mark follows what the CLI wrote to the transcript (`/model` confirmed in the terminal). The argument mapping against the
// real CLI (CLI 2.1.348) is in .cache/20261222_ui-model/logs-model.txt and logs-effort.txt.
const assert = require('node:assert/strict');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const session = require('../lib/session');
const { PanelPage } = require('../lib/panel');
const { BILLING, seed, basicConversation, makeIdle, frames, attachedBytes } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor } = require('../lib/wait');

const ESC = '\u001b';
const CR = '\r';
const PASTE = (text) => `${ESC}[200~${text}${ESC}[201~${CR}`;
const SEND_BOUND_MS = 25000;

describe('Chat panel: the model picker types the CLI\'s own commands', needs('e2', 'e3', 'e4'), () => {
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

  async function openSession() {
    seed(BILLING, basicConversation);
    makeIdle(BILLING);
    page = await PanelPage.open(BILLING);
    await page.wait('the composer to know the session is live', (d) => d.getElementById('cmp-text') && !d.getElementById('cmp-box').hasAttribute('data-offline'));
    await page.wait('the model catalogue', (d) => d.getElementById('cmp-model') && !d.getElementById('cmp-model').hidden);
  }

  const openPicker = async () => {
    await page.click('#cmp-model');
    await page.wait('the picker', (d) => d.querySelector('#cmp-pop[data-kind="model"] .cmp-model-row'));
  };
  const clickRow = (text) => page.inner((d, w, wanted) => {
    const row = [...d.querySelectorAll('#cmp-pop .cmp-model-row')].find((r) => r.querySelector('.cmp-model-name').textContent === wanted);
    if (row) row.click();
    return Boolean(row);
  }, text);

  it('a family then a version types one visible /model <id> and nothing else', async () => {
    await openSession();
    await openPicker();
    assert.equal(await clickRow('Sonnet'), true, 'step 1 lists Sonnet');
    await page.wait('the versions', (d) => d.querySelector('#cmp-pop .cmp-model-family'));
    assert.equal(await clickRow('Sonnet 5.5'), true, 'step 2 lists Sonnet 5.5');
    await waitFor('the paste at the fake attach', () => frames().some((f) => f.frame === 'paste'), { timeoutMs: SEND_BOUND_MS });
    assert.equal(attachedBytes(), PASTE('/model claude-sonnet-5-5'), 'one paste and CR: the id of the catalogue, no alias, no extra key');
    assert.deepEqual(frames().map((f) => [f.frame, f.text, f.submitted]), [['paste', '/model claude-sonnet-5-5', true]]);
  });

  it('the Default row types /model default; opening and navigating the picker types nothing', async () => {
    await openSession();
    await openPicker();
    assert.equal(await clickRow('Opus'), true);
    await page.wait('the versions', (d) => d.querySelector('#cmp-pop .cmp-model-family'));
    await page.click('#cmp-pop .cmp-back');
    await page.wait('the families', (d) => !d.querySelector('#cmp-pop .cmp-model-family'));
    assert.equal(frames().length, 0, 'navigation typed nothing');
    assert.equal(await clickRow('Default (recommended)'), true);
    await waitFor('the paste', () => frames().some((f) => f.frame === 'paste'), { timeoutMs: SEND_BOUND_MS });
    assert.equal(attachedBytes(), PASTE('/model default'));
  });

  it('the effort slider types /effort <level> and the Ultracode switch /effort ultracode on', async () => {
    await openSession();
    await openPicker();
    await page.inner((d, w) => {
      const slider = d.querySelector('#cmp-opt-effort .cmp-slider');
      const box = slider.getBoundingClientRect();
      slider.dispatchEvent(new w.MouseEvent('click', { bubbles: true, clientX: box.left + 5, clientY: box.top + 9 }));
    });
    await waitFor('the effort paste', () => frames().some((f) => f.frame === 'paste'), { timeoutMs: SEND_BOUND_MS });
    assert.equal(frames()[0].text, '/effort low');
    await page.click('#cmp-opt-ultracode');
    await waitFor('the ultracode paste', () => frames().filter((f) => f.frame === 'paste').length === 2, { timeoutMs: SEND_BOUND_MS });
    assert.deepEqual(frames().map((f) => f.text), ['/effort low', '/effort ultracode on']);
  });
});
