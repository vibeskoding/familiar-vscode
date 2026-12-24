'use strict';
// The header follows the folder the session works in (owner, 2026-12-22): a session launched in a folder that is no git repository and then `cd`-ing into
// one shows that folder and its git tags, while the agent view still names the launch folder; a branch switch there shows at once through the real
// editor's file watcher, on a folder outside the workspace.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const session = require('../lib/session');
const records = require('../lib/records');
const { PanelPage } = require('../lib/panel');
const { needs } = require('../lib/features');

const LIVE_BOUND_MS = 1000;
/** The page is read over DevTools, which adds its own round trips to what the panel takes. */
const PROBE_SLACK_MS = 1000;
const SHA = 'ab12'.repeat(10);
const ROW = { id: 'e2efold1', sessionId: '00000000-0000-4000-8000-00000000f01d', name: 'Folder follows cd', state: 'done', folder: 'launch', alive: true, status: 'idle', ageMs: 60000, detail: 'idle', reply: 'ok' };

/** A screenshot of the window, kept after the run too (the run folder of a passing run is removed): design evidence under `.cache/`. */
async function keep(name) {
  await session.screenshot(name);
  const to = path.resolve(__dirname, '..', '..', '..', '.cache', 'e2e-shots');
  fs.mkdirSync(to, { recursive: true });
  fs.copyFileSync(path.join(session.fixture.root, `${name}.png`), path.join(to, `${name}.png`));
}

const header = (d) => ({
  dir: d.getElementById('dir').hidden ? null : d.getElementById('dir').title,
  branch: d.getElementById('gt-branch').hidden ? null : d.getElementById('gt-branch-text').textContent,
});

describe('Chat panel: the header follows a cd', needs('e2', 'e3'), () => {
  let page;
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    records.stopAll();
    if (page) {
      if (!t.passed) await session.screenshot(t.name).catch(() => undefined);
      page.close();
      page = undefined;
    }
  });
  after(() => session.close());

  it('a session launched outside git shows the folder it moved into, with its detached HEAD, then a branch switch', async () => {
    const launch = path.join(session.fixture.work, 'launch');
    const repo = path.join(launch, 'app');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    // The run folder lies inside this checkout: a `.git` that names nothing makes the launch folder no repository.
    fs.writeFileSync(path.join(launch, '.git'), 'not a gitdir line');
    fs.writeFileSync(path.join(repo, '.git', 'HEAD'), `${SHA}\n`);
    session.addBackground(ROW);
    const file = records.writeSession(session.fixture, ROW, launch, (t) => { t.user('go'); t.text('starting here'); });

    page = await PanelPage.open(ROW, { cwd: launch });
    await page.wait('the launch folder', (d, w, want) => (d.getElementById('dir').title === want ? true : null), launch);
    assert.deepEqual(await page.inner(header), { dir: launch, branch: null }, 'no repository: the folder only');

    const moved = Date.now();
    await records.grow(file, { sessionId: ROW.sessionId, cwd: repo }, (t) => t.text('moved into app'), 0).done;
    await page.wait('the repository folder and its short sha', (d, w, want) => (d.getElementById('dir').title === want && !d.getElementById('gt-branch').hidden ? true : null), repo);
    console.log(`# cd shown after ${Date.now() - moved} ms`);
    assert.ok(Date.now() - moved <= LIVE_BOUND_MS + PROBE_SLACK_MS, `shown after ${Date.now() - moved} ms`);
    assert.deepEqual(await page.inner(header), { dir: repo, branch: SHA.slice(0, 7) });
    await keep('header-after-cd');

    const switched = Date.now();
    fs.writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/feat/e2e\n');
    await page.wait('the new branch', (d) => (d.getElementById('gt-branch-text').textContent === 'feat/e2e' ? true : null));
    console.log(`# branch switch shown after ${Date.now() - switched} ms`);
    assert.ok(Date.now() - switched <= LIVE_BOUND_MS + PROBE_SLACK_MS, `shown after ${Date.now() - switched} ms`);
    await keep('header-after-switch');
  });
});
