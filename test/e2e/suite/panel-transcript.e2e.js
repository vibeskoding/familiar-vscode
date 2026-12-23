'use strict';
// The Familiar chat panel, transcript side (epics E2 and E3): a session opened in the panel loads its header, transcript and composer;
// the transcript follows the file while the session works; a tool-call group says what it did and opens row by row; code text is
// smaller than body text. Contract rules: FC-HDR-01, FC-TRN-01/04/05/06/29/30, FC-CODE-01 (docs/chat-panel/contract/feature-contracts.md).
// Skipped with its reason until epic E3 is in the build (lib/features.js).
const assert = require('node:assert/strict');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const session = require('../lib/session');
const records = require('../lib/records');
const { PanelPage, tabLabels, cwdOf } = require('../lib/panel');
const { LOGIN, seed, basicConversation } = require('../lib/panel-fixture');
const { needs } = require('../lib/features');
const { waitFor } = require('../lib/wait');

const MINUS = '\u2212';
const LIVE_APPEND_BOUND_MS = 5000;
const APPEND_EVERY_MS = 400;
// FC-CODE-01 and CODE-A: the x-height of code text against body text; CODE-B: a diff row is 16 high, 15 to 17; line pitch at most 0.80, except a fenced
// block in a message, which has its own pitch of 19 px (tx-fence-line).
// Inline code: 0.85 to 0.90. Code blocks, diff and shell rows: 0.85 to 0.925, because they are designed at 0.92 (BLOCK_X_SHARE of
// src/webview/code-size.js, owner 2026-12-22). Linux stayed under 0.90 only because it snaps an x-height to whole pixels; macOS does not.
const X_RATIO = [0.85, 0.9];
const BLOCK_X_RATIO = [0.85, 0.925];
const PITCH_MAX = 0.8;
const FENCE_PITCH_PX = 19;
const DIFF_ROW_PX = [15, 17];

describe('Chat panel: transcript (E3)', needs('e2', 'e3'), () => {
  let page;
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    records.stopAll();
    if (page) {
      if (!t.passed) await page.screenshot(t.name).catch(() => undefined);
      page.close();
      page = undefined;
    }
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  it('opens a session: header, transcript and composer load, and nothing says it could not load (FC-HDR-01, FC-TRN-01)', async () => {
    seed(LOGIN, basicConversation);
    page = await PanelPage.open(LOGIN);
    const loaded = await page.wait('the two messages to be drawn', (d) => {
      const rows = [...d.querySelectorAll('#tx-rows .tx-item')];
      return rows.length === 2 ? rows.map((r) => ({ k: r.dataset.k, text: r.innerText.trim() })) : null;
    });
    assert.deepEqual(loaded.map((r) => r.k), ['user', 'assistant'], 'a user bubble, then a plain reply');
    assert.match(loaded[0].text, /Why does the login fail\?/);
    assert.match(loaded[1].text, /The session cookie lacked SameSite\./);
    const shape = await page.inner((d) => {
      const box = (id) => { const r = d.getElementById(id).getBoundingClientRect(); return { w: r.width, h: r.height }; };
      return { title: d.getElementById('title').textContent.trim(), transcript: box('transcript'), composer: box('composer-region'), text: box('cmp-text'), unsupported: d.querySelectorAll('.tx-item[data-k="unsupported"]').length };
    });
    assert.equal(shape.title, LOGIN.name, 'the header shows the session title');
    for (const part of ['transcript', 'composer', 'text']) assert.ok(shape[part].w > 0 && shape[part].h > 0, `${part} is drawn: ${JSON.stringify(shape[part])}`);
    assert.equal(shape.unsupported, 0, 'no record of a real transcript is an unsupported item');
    assert.doesNotMatch(await page.pageText(), /could not load/i, 'no load failure in the page');
    assert.deepEqual((await session.ownNotices(/could not load/i)), [], 'no load failure notice in the window');
    assert.deepEqual(tabLabels(), [LOGIN.name], 'one tab, titled with the session');
  });

  it('shows records appended while the test runs, in order, without drawing the page again (live tail)', async () => {
    const file = seed(LOGIN, basicConversation);
    page = await PanelPage.open(LOGIN);
    await page.wait('the first two messages', (d) => d.querySelectorAll('#tx-rows .tx-item').length === 2);
    await page.inner((d, w) => { w.__e2eMarker = 'same page'; });
    const added = ['Second reply', 'Third reply', 'Fourth reply'];
    const growth = records.grow(file, { sessionId: LOGIN.sessionId, cwd: cwdOf(LOGIN) }, (t) => added.forEach((text) => t.text(text)), APPEND_EVERY_MS);
    await growth.done;
    const appendedAt = Date.now();
    const seen = await waitFor('the appended replies in the transcript', async () => {
      const texts = (await page.items()).map((i) => i.text);
      return added.every((a) => texts.some((t) => t.includes(a))) ? texts : undefined;
    }, { timeoutMs: LIVE_APPEND_BOUND_MS });
    assert.ok(Date.now() - appendedAt < LIVE_APPEND_BOUND_MS, 'the last record shows within the bound');
    const order = added.map((a) => seen.findIndex((t) => t.includes(a)));
    assert.deepEqual(order, [...order].sort((a, b) => a - b), `in file order: ${JSON.stringify(seen)}`);
    assert.equal(seen.length, 5, 'two old records and three new ones, none twice');
    assert.equal(await page.inner((d, w) => w.__e2eMarker), 'same page', 'the page was not rebuilt');
  });

  describe('a tool-call group', () => {
    const FILE_A = (cwd) => `${cwd}/src/a.js`;
    const seedGroup = () => seed(LOGIN, (t) => {
      const cwd = cwdOf(LOGIN);
      t.user('Tidy the module');
      t.tool('Read', { file_path: FILE_A(cwd) }, 'const a = 1;');
      t.tool('Read', { file_path: FILE_A(cwd) }, 'const a = 1;');
      for (const n of [1, 2, 3]) t.tool('Bash', { command: `npm run step${n}`, description: `Step ${n}` }, `step ${n} ok\nline two of step ${n}`);
      t.tool('Edit', { file_path: `${cwd}/src/b.js`, old_string: 'const a = 1;', new_string: 'const a = 2;\nconst b = 3;' }, 'The file was edited');
      t.text('All done.');
    });
    const groupOf = (p) => p.inner((d) => {
      const g = d.querySelector('#tx-rows .tx-item.group');
      if (!g) return null;
      const head = g.querySelector('.group-head');
      return {
        sentence: g.querySelector('.sentence').textContent.trim(), figures: g.querySelector('.figs') ? g.querySelector('.figs').textContent.trim() : '',
        open: head.getAttribute('aria-expanded') === 'true', rows: [...g.querySelectorAll('.row')].map((r) => ({
          kind: (r.querySelector('.kind') || {}).textContent, open: r.querySelector('.chev') ? r.querySelector('.chev').getAttribute('aria-expanded') : null,
        })),
      };
    });

    it('is one collapsed header that says what ran, counting files once and everything else by call (FC-TRN-04, 05, 29)', async () => {
      seedGroup();
      page = await PanelPage.open(LOGIN);
      const group = await waitFor('the group', () => groupOf(page));
      assert.equal(group.sentence, 'Read a file, ran 3 commands, edited a file', 'two reads of one file read as one');
      assert.equal(group.figures.replace(/\s+/g, ''), `+2${MINUS}1`, 'lines added and removed over the group edit');
      assert.equal(group.open, false, 'a finished group is collapsed');
      assert.deepEqual(group.rows, [], 'its rows are not drawn while it is closed');
    });

    it('opens on a click with one row per call and an edit row open, and closes again with its collapse link (FC-TRN-05, 30)', async () => {
      seedGroup();
      page = await PanelPage.open(LOGIN);
      await waitFor('the group', () => groupOf(page));
      assert.equal(await page.click('.group-head'), true);
      const open = await waitFor('the rows', async () => {
        const g = await groupOf(page);
        return g && g.open && g.rows.length === 6 ? g : undefined;
      });
      assert.deepEqual(open.rows.map((r) => r.kind), ['Read', 'Read', 'Bash', 'Bash', 'Bash', 'Edit']);
      assert.deepEqual(open.rows.map((r) => r.open), [null, null, 'false', 'false', 'false', 'true'], 'reads have no chevron, commands start closed, the edit starts open');
      assert.ok(await page.inner((d) => d.querySelectorAll('.diff-row').length >= 3), 'the edit shows its snippet');
      assert.equal(await page.click('.collapse'), true, 'an opened group ends with a collapse link');
      await waitFor('the group to close', async () => !(await groupOf(page)).open);
    });

    it('expands one row on a click to its command and result, and folds it again', async () => {
      seedGroup();
      page = await PanelPage.open(LOGIN);
      await waitFor('the group', () => groupOf(page));
      await page.click('.group-head');
      const rowSelector = '.group-rows .row:nth-child(3) .row-line';
      await waitFor('the third row', () => page.inner((d, w, sel) => Boolean(d.querySelector(sel)), rowSelector));
      assert.equal(await page.inner((d) => d.querySelectorAll('.block.cmd').length), 0, 'no command body while the rows are closed');
      await page.click(rowSelector);
      const body = await waitFor('the command body', () => page.inner((d) => {
        const b = d.querySelector('.block.cmd');
        return b ? b.innerText : null;
      }));
      assert.match(body, /npm run step1/, 'the command');
      assert.match(body, /step 1 ok/, 'the first line of its result');
      assert.match(body, /line two of step 1/, 'the second line of its result');
      await page.click(rowSelector);
      await waitFor('the body to fold', async () => (await page.inner((d) => d.querySelectorAll('.block.cmd').length)) === 0);
    });
  });

  it('draws code text smaller than body text on every surface: x-height 0.85 to 0.90 inline and 0.85 to 0.925 in blocks, line pitch 19 px in a fenced block and at most 0.80 elsewhere, diff rows 15 to 17 px (FC-CODE-01, CODE-A, CODE-B)', async () => {
    seed(LOGIN, (t) => {
      const cwd = cwdOf(LOGIN);
      t.user('Show me the fix');
      t.tool('Bash', { command: 'git status --short', description: 'Status' }, ' M src/b.js\n?? notes.md');
      t.tool('Edit', { file_path: `${cwd}/src/b.js`, old_string: 'const a = 1;\nconst c = 3;', new_string: 'const a = 2;\nconst b = 3;\nconst c = 3;' }, 'edited');
      t.text('Here is the change, with `inline code` in a sentence of plain body text.\n\n```js\nconst answer = 42;\nconsole.log(answer);\n```\n\nThat is all.');
    });
    page = await PanelPage.open(LOGIN);
    await waitFor('the group', () => page.inner((d) => d.querySelector('.group-head')));
    await page.click('.group-head');
    await page.wait('the command row', (d) => d.querySelector('.group-rows .row:nth-child(1) .row-line'));
    await page.click('.group-rows .row:nth-child(1) .row-line');
    await page.wait('the command body and the diff', (d) => d.querySelector('.block.cmd') && d.querySelectorAll('.diff-row').length >= 3 && d.querySelector('.md pre code, .md pre'));
    const measured = await page.inner((d, w) => {
      const canvas = d.createElement('canvas').getContext('2d');
      const px = (v) => parseFloat(v);
      const xHeight = (cs) => {
        canvas.font = `${px(cs.fontSize)}px ${cs.fontFamily}`;
        const m = canvas.measureText('x');
        return m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
      };
      const pitch = (cs) => (cs.lineHeight === 'normal' ? 1.2 * px(cs.fontSize) : px(cs.lineHeight));
      const body = d.querySelector('.md p');
      const bodyStyle = w.getComputedStyle(body);
      const surfaces = {
        'code block in a message': d.querySelector('.md pre code') || d.querySelector('.md pre'), 'inline code': d.querySelector('.md p code'), 'command block': d.querySelector('.cmd-line code'),
        'command output': d.querySelector('.block.cmd .out'), 'diff snippet': d.querySelector('.diff-row code'),
      };
      const out = { body: { x: xHeight(bodyStyle), pitch: pitch(bodyStyle), family: bodyStyle.fontFamily }, surfaces: {} };
      for (const [name, el] of Object.entries(surfaces)) {
        if (!el) { out.surfaces[name] = null; continue; }
        const cs = w.getComputedStyle(el);
        out.surfaces[name] = { ratio: xHeight(cs) / out.body.x, pitchRatio: pitch(cs) / out.body.pitch, pitchPx: pitch(cs), family: cs.fontFamily };
      }
      out.diffRowHeights = [...d.querySelectorAll('.diff-row')].map((r) => Math.round(r.getBoundingClientRect().height * 10) / 10);
      return out;
    });
    const missing = Object.entries(measured.surfaces).filter(([, v]) => v === null).map(([k]) => k);
    assert.deepEqual(missing, [], 'every surface is on the page');
    for (const [name, s] of Object.entries(measured.surfaces)) {
      const [low, high] = name === 'inline code' ? X_RATIO : BLOCK_X_RATIO;
      assert.ok(s.ratio >= low && s.ratio <= high, `${name}: x-height ratio ${s.ratio.toFixed(3)} (font ${s.family}; body ${measured.body.family}) outside ${[low, high]}`);
      if (name === 'code block in a message') assert.equal(s.pitchPx, FENCE_PITCH_PX, `${name}: line pitch`);
      else if (name !== 'inline code') assert.ok(s.pitchRatio <= PITCH_MAX, `${name}: line pitch ratio ${s.pitchRatio.toFixed(3)} above ${PITCH_MAX}`);
    }
    const offenders = measured.diffRowHeights.filter((h) => h < DIFF_ROW_PX[0] || h > DIFF_ROW_PX[1]);
    assert.deepEqual(offenders, [], `diff rows must be ${DIFF_ROW_PX[0]} to ${DIFF_ROW_PX[1]} px high; all rows: ${JSON.stringify(measured.diffRowHeights)}`);
  });
});
