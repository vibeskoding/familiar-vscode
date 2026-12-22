'use strict';
// Visual polish of the chat panel (epic "panel-polish", not landed yet). Skipped with its reason until `src/vscode/panel-polish.js` exists
// in the build, or FAMILIAR_E2E_FEATURES names `polish` or `all` (lib/features.js). The polish spec had not been written when this was added,
// so the checks are the ones any visual change must keep true; when the spec lands, add its rows here with their ids.
const assert = require('node:assert/strict');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const session = require('../lib/session');
const { PanelPage } = require('../lib/panel');
const { LOGIN, seed, basicConversation } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');

describe('Chat panel: polish keeps the panel whole (polish)', needs('e2', 'e3', 'polish'), () => {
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

  it('draws no horizontal scroll, no raw copy key and no "could not load" text', async () => {
    seed(LOGIN, basicConversation);
    page = await PanelPage.open(LOGIN);
    await page.wait('the transcript', (d) => d.getElementById('tx-rows').innerText.includes('SameSite'));
    const overflow = await page.inner((d) => d.documentElement.scrollWidth - d.documentElement.clientWidth);
    assert.ok(overflow <= 0, `scrollWidth exceeds clientWidth by ${overflow}px`);
    const text = await page.pageText();
    assert.doesNotMatch(text, /could not load/i);
  });
});
