'use strict';
// The plan review tab's own page in a real browser (viewerHtml with dist/webview/plan-review.js), driven by a stand-in host that keeps the
// comments with the real store: select text and comment, comment by keyboard, edit and delete, the message before and after sending, hostile
// Markdown, and no sideways scroll at 600 and 900 px. FAMILIAR_SHOTS_DIR names a folder for screenshots of the tab and of the plan card.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const browser = require('./browser');
const { viewerHtml } = require('../../src/core/diagram-viewer');
const { planCopy } = require('../../src/core/panel-copy');
const { renderCsp } = require('../../src/core/render-csp');
const { ReviewStore, planKey } = require('../../src/core/plan-review');
const { DARK } = require('./dark-theme');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const NONCE = 'abcdef0123456789abcdef0123456789';
const MIME = { '.js': 'text/javascript', '.css': 'text/css' };
const SID = '11111111-1111-4111-8111-111111111111';
const THEME = { ...DARK, '--vscode-editor-findMatchHighlightBackground': '#9e6a0366', '--vscode-editor-selectionBackground': '#264f78', '--vscode-button-background': '#0078d4', '--vscode-button-foreground': '#ffffff', '--vscode-focusBorder': '#0078d4', '--vscode-errorForeground': '#f85149', '--vscode-textLink-foreground': '#4daafc', '--vscode-textCodeBlock-background': '#2b2b2b' };
const PLAN = [
  '# Rebuild the parser', '', 'Replace the hand written parser with a table driven one, and keep the public API as it is.', '',
  '1. Read the grammar in `docs/grammar.md` and list every production.', '2. Write failing tests for each production, including empty input.',
  '3. Move the lexer into `src/lexer.js`.', '', '```js', 'parse(input, { strict: true });', '```', '', 'See [the notes](https://example.com/notes). <img src=x onerror="window.pwned=1">', '',
  '## Risks', '', 'The old parser accepts trailing commas; the new one must too.',
].join('\n');

let chrome;
let server;

function startServer() {
  let origin;
  const served = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(viewerHtml({
        cspSource: origin, nonce: NONCE, copy: planCopy(), csp: renderCsp(), scriptUri: `${origin}/dist/webview/plan-review.js`,
        styleUri: `${origin}/media/panel/plan-review.css`, extraStyleUris: [`${origin}/media/panel/diagram-viewer.css`, `${origin}/dist/webview/renderers.css`, `${origin}/media/panel/transcript.css`],
      }));
      return;
    }
    const m = /^\/(dist\/webview|media\/panel)\/([A-Za-z0-9_.-]+)$/.exec(url.pathname);
    const file = m && path.join(browser.REPO, m[1], m[2]);
    if (!file || !fs.existsSync(file)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => served.listen(0, '127.0.0.1', () => {
    origin = `http://127.0.0.1:${served.address().port}`;
    resolve({ origin, close: () => new Promise((done) => { served.closeAllConnections?.(); served.close(done); }) });
  }));
}

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await startServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
});

async function shot(page, name) {
  const dir = process.env.FAMILIAR_SHOTS_DIR;
  if (!dir) return;
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `plan-${name}.png`), Buffer.from(data, 'base64'));
}

/** A page whose host keeps comments as the real one does; `over` changes what every `show` says. */
async function open({ width = 900, over = {} } = {}) {
  const posted = [];
  const store = new ReviewStore();
  const page = await browser.openPage(chrome, server, { width, height: 760, theme: 'vscode-dark' });
  const key = planKey(PLAN);
  const show = (extra = {}) => {
    const msg = { type: 'show', session: SID, key, plan: PLAN, comments: store.read(SID, key).comments, review: store.summary(SID, PLAN), status: 'pending', route: 'hook', busy: false, ...over, ...extra };
    return page.evaluate(`window.postMessage(${JSON.stringify(msg)}, '*'), true`).then(() => page.frames());
  };
  page.onMessage = (m) => {
    posted.push(m);
    if (m.type === 'add') store.add(SID, key, m);
    if (m.type === 'edit') store.edit(SID, key, m.id, m.text);
    if (m.type === 'delete') store.remove(SID, key, m.id);
    if (m.type === 'note') store.setNote(SID, key, m.note);
    // A redraw asked for just before the page closes is never answered: nothing waits for it, so it fails nothing.
    if (m.type !== 'answer' && m.type !== 'link') show().catch(() => undefined);
  };
  await page.send('Page.navigate', { url: `${server.origin}/` });
  await page.waitFor('document.querySelector(".pln-doc")', { what: 'the plan page' });
  await page.evaluate(`(() => { const v = ${JSON.stringify(THEME)}; for (const k in v) document.documentElement.style.setProperty(k, v[k]); return true; })()`);
  await page.waitFor('document.querySelector(".pln-doc h1")', { what: 'the plan' });
  return { page, posted, show };
}

const js = (page, expression) => page.evaluate(expression);
/** Select `words` in the plan as a drag would, then press the Comment button. */
const select = async (page, words) => {
  await js(page, `(() => { const walk = document.createTreeWalker(document.querySelector('.pln-doc'), NodeFilter.SHOW_TEXT); for (let n = walk.nextNode(); n; n = walk.nextNode()) { const at = n.data.indexOf(${JSON.stringify(words)}); if (at >= 0) { const r = document.createRange(); r.setStart(n, at); r.setEnd(n, at + ${words.length}); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return true; } } return false; })()`);
  await page.waitFor('!document.querySelector(".pln-pop").hidden', { what: 'the Comment button' });
};
const click = (page, label, scope = 'document') => js(page, `[...${scope}.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(label)} && !b.hidden).click(), true`);
const type = (page, selector, value) => js(page, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const count = (page, selector) => js(page, `document.querySelectorAll(${JSON.stringify(selector)}).length`);
const noSideways = (page) => js(page, '(() => { const b = document.querySelector(".pln-body"); return document.documentElement.scrollWidth <= window.innerWidth && b.scrollWidth <= b.clientWidth; })()');
const key = (page, name) => js(page, `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(name)}, bubbles: true, cancelable: true })), true`);
const clean = async (page) => {
  assert.deepEqual(await js(page, 'window.__errors'), []);
  assert.deepEqual(await js(page, 'window.__csp'), []);
  assert.equal(await js(page, 'window.pwned'), undefined);
};

test('select text, comment, see it highlighted and listed; edit and delete it; the message is shown before it is sent', { skip }, async () => {
  for (const width of [600, 900]) {
    const { page, posted } = await open({ width });
    try {
      await shot(page, `${width}-empty`);
      await select(page, 'keep the public API');
      await shot(page, `${width}-selected`);
      await click(page, 'Comment');
      await type(page, '.pln-box textarea', 'Also keep the error messages.');
      await shot(page, `${width}-box`);
      await click(page, 'Save', 'document.querySelector(".pln-box")');
      await page.waitFor("document.querySelectorAll('.pln-item').length === 1", { what: 'the comment' });
      assert.equal(await js(page, "CSS.highlights.get('plan-comment').size"), 1);
      assert.equal(await js(page, "[...CSS.highlights.get('plan-comment')][0].toString()"), 'keep the public API');
      await select(page, 'including empty input');
      await click(page, 'Comment');
      await type(page, '.pln-box textarea', 'And input of only blank space.');
      await click(page, 'Save', 'document.querySelector(".pln-box")');
      await page.waitFor("document.querySelectorAll('.pln-item').length === 2", { what: 'two comments' });
      await type(page, '.pln-note', 'Smaller steps, please.');
      await js(page, "document.querySelector('.pln-preview').open = true, true");
      const message = await js(page, "document.querySelector('.pln-preview .pln-message').textContent");
      assert.match(message, /1\. On:\n> keep the public API\n\nAlso keep the error messages\.\n\n2\. On:\n> including empty input/);
      assert.match(message, /General note:\nSmaller steps, please\.$/);
      assert.equal(await js(page, "[...document.querySelectorAll('.pln-footer button')].filter((b) => !b.hidden).map((b) => b.textContent).join('|')"), 'Approve, ask before edits|Approve, use auto mode|Send feedback');
      await shot(page, `${width}-comments`);
      assert.equal(await noSideways(page), true, `no sideways scroll at ${width}`);
      await click(page, 'Edit', 'document.querySelector(".pln-item")');
      assert.equal(await js(page, "document.querySelector('.pln-box textarea').value"), 'Also keep the error messages.');
      await type(page, '.pln-box textarea', 'Changed.');
      await click(page, 'Save', 'document.querySelector(".pln-box")');
      await page.waitFor("document.querySelector('.pln-text').textContent === 'Changed.'", { what: 'the edit' });
      await click(page, 'Delete', 'document.querySelector(".pln-item")');
      await page.waitFor("document.querySelectorAll('.pln-item').length === 1", { what: 'the delete' });
      assert.equal(await js(page, "document.activeElement.textContent"), 'Show in plan', 'focus moves to the next comment');
      await click(page, 'Send feedback');
      await page.waitFor("document.querySelector('.pln-status').textContent === 'Sending your answer'", { what: 'sending' });
      assert.deepEqual(posted.filter((m) => m.type === 'answer').map((m) => [m.choice, m.key]), [['feedback', planKey(PLAN)]]);
      await clean(page);
    } finally {
      await page.close();
    }
  }
});

test('a plan is drawn as it was written: every hidden or controlling character is a visible token', { skip }, async () => {
  const plan = '# Plan\n\nRemove a\u202eb\u200b\u00ad\u001b[8m now &#x202E; [docs](https://evil.example/x).\n\n```ansi\nrm \u001b[8mbuild \u{E0041}\n```';
  const { page } = await open({ over: { plan, key: planKey(plan) } });
  try {
    const shown = await js(page, "document.querySelector('.pln-doc').textContent");
    assert.ok(shown.includes('Remove a<U+202E>b<U+200B><U+00AD><U+001B>[8m now &#x202E; [docs](https://evil.example/x).'), shown);
    assert.ok(shown.includes('rm <U+001B>[8mbuild <U+E0041>'), shown);
    await clean(page);
  } finally {
    await page.close();
  }
});

test('Copy of a code block and of a table gives the characters as written, not the tokens on screen', { skip }, async () => {
  const word = '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645';
  // The last line holds the words of a token as written: they are not a character.
  const code = `echo "${word} \u{1F468}\u200d\u{1F469}\u200d\u{1F467}" \u202e\nprintf '<U+200C>'`;
  const table = `| word | note |\n|---|---|\n| ${word} | <U+200D> |`;
  const plan = `# Plan\n\n\`\`\`bash\n${code}\n\`\`\`\n\n- in a list:\n\n  ${table.replace('\n', '\n  ').replace('\n|', '\n  |')}`;
  const { page, posted } = await open({ over: { plan, key: planKey(plan) } });
  try {
    assert.ok((await js(page, "document.querySelector('.pln-doc figure code').textContent")).includes('<U+200C>\u062e'), 'the token stays on screen');
    await js(page, "document.querySelector('.pln-doc [data-act=\"code-copy\"]').click(), true");
    for (let i = 0; i < 100 && !posted.some((m) => m.type === 'clip'); i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(posted.filter((m) => m.type === 'clip').map((m) => m.text), [code]);
    await page.send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
    await js(page, "document.querySelector('.pln-doc [data-act=\"table-copy\"]').focus(), true");
    for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
    await page.waitFor(`navigator.clipboard.readText().then((v) => v.includes(${JSON.stringify(`${word}\t<U+200D>`)}))`, { what: 'the table' });
    await clean(page);
  } finally {
    await page.close();
  }
});

test('by keyboard: one tab stop, arrows move between paragraphs, Enter comments, Ctrl+Enter saves, Esc leaves', { skip }, async () => {
  const { page, posted } = await open();
  try {
    assert.equal(await count(page, '.pln-doc [tabindex="0"]'), 1);
    await js(page, "document.querySelector('.pln-doc [tabindex=\"0\"]').focus(), true");
    await key(page, 'ArrowDown');
    assert.match(await js(page, 'document.activeElement.textContent'), /^Replace the hand written/);
    await key(page, 'Enter');
    assert.equal(await js(page, 'document.activeElement.tagName'), 'TEXTAREA');
    await key(page, 'Escape');
    assert.match(await js(page, 'document.activeElement.textContent'), /^Replace the hand written/, 'focus returns');
    await key(page, 'Enter');
    await type(page, '.pln-box textarea', 'Say why.');
    await js(page, "document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })), true");
    await page.waitFor("document.querySelectorAll('.pln-item').length === 1", { what: 'the comment' });
    assert.equal(posted.filter((m) => m.type === 'add')[0].quote.startsWith('Replace the hand written'), true);
    await clean(page);
  } finally {
    await page.close();
  }
});

test('the other standings: the key route and a terminal session say comments cannot be sent; a sent plan shows the feedback', { skip }, async () => {
  const cases = [
    ['waiting', { route: 'waiting' }, 'Open terminal|Keep planning', /cannot be sent from this session/],
    ['terminal', { route: 'terminal' }, '', /another terminal/],
    ['unsafe', { state: 'unsafe' }, 'Approve, ask before edits|Approve, use auto mode|Open terminal|Keep planning', /cannot be approved here/, '.pln-footer'],
    ['done', { status: 'done', outcome: 'Kept planning', feedback: 'Feedback on the plan (keep planning, revise it and present it again):\n\n1. On:\n> x\n\ny' }, '', /^Kept planning$/],
  ];
  for (const [name, over, buttons, words, where = '.pln-status'] of cases) {
    const { page, posted } = await open({ width: 600, over });
    try {
      assert.equal(await js(page, "[...document.querySelectorAll('.pln-footer button')].filter((b) => !b.hidden && b.offsetParent).map((b) => b.textContent).join('|')"), buttons, name);
      assert.match(await js(page, `document.querySelector('${where}').textContent`), words, name);
      await js(page, "document.querySelector('.pln-doc a').click(), true");
      assert.deepEqual(posted.filter((m) => m.type === 'link').map((m) => m.url), ['https://example.com/notes']);
      await shot(page, `600-${name}`);
      await clean(page);
    } finally {
      await page.close();
    }
  }
});

test('the plan card at 600 and 900 px: review, approvals, the message before sending; the transcript shows the feedback after', { skip }, async () => {
  const cards = await browser.startServer({ cards: true, composer: true });
  try {
    for (const width of [600, 900]) {
      const page = await browser.openPage(chrome, cards, { width, height: 800, theme: 'vscode-dark' });
      try {
        await browser.load(page);
        await js(page, `(() => { const v = ${JSON.stringify(THEME)}; for (const k in v) document.documentElement.style.setProperty(k, v[k]); return true; })()`);
        const card = { id: '17660000000000000001-1', kind: 'plan', toolName: 'ExitPlanMode', state: 'pending', t: Date.now(), subject: 'Rebuild', title: 'Plan ready for review · 3 steps', plan: { text: '# Rebuild the parser\n\n1. Read the grammar', rev: 'r1' }, review: { count: 1, note: 'Smaller steps.', base: 'Feedback on the plan (keep planning, revise it and present it again):\n\n1. On:\n> keep the public API\n\nAlso keep the error messages.', header: 'h', noteHeader: 'General note:\n', tooLong: false } };
        await js(page, `window.postMessage(${JSON.stringify({ v: 1, type: 'card.upsert', card })}, '*'), true`);
        await page.waitFor("document.querySelector('.crd-card')", { what: 'the card' });
        await js(page, "document.querySelector('.crd-preview-message').open = true, true");
        await page.frames();
        assert.equal(await js(page, "[...document.querySelectorAll('.crd-card button:not(.crd-fold)')].filter((b) => !b.hidden).map((b) => b.textContent).join('|')"), 'Open in a tab|Approve, ask before edits|Approve, use auto mode|Send feedback', 'a short plan needs no Show more');
        assert.equal(await js(page, 'document.documentElement.scrollWidth <= window.innerWidth'), true);
        await shot(page, `${width}-card`);
      } finally {
        await page.close();
      }
    }
  } finally {
    await cards.close();
  }
});

test('Copy and Open in editor on a code block and Copy table reach the host, and a long table is shown whole', { skip }, async () => {
  const table = ['| n |', '| - |', ...Array.from({ length: 70 }, (_, i) => `| row ${i + 1} |`)].join('\n');
  const { page, posted } = await open({ over: { plan: `${PLAN}\n\n${table}`, key: 'with-table' } });
  try {
    const press = (selector) => js(page, `document.querySelector(${JSON.stringify(selector)}).click(), true`);
    await press('.pln-doc figure.code [data-act="code-copy"]');
    await press('.pln-doc figure.code [data-code="open"]');
    await press('.pln-doc [data-act="copy-menu"]');
    await js(page, "[...document.querySelectorAll('.copy-menu [role=\"menuitem\"]')].find((e) => e.textContent === 'Copy as Markdown').click(), true");
    // A plan is verbatim: a long table has every row on show, none behind a button.
    assert.equal(await count(page, '.pln-doc [data-act="table-more"]'), 0);
    assert.equal(await count(page, '.pln-doc tbody tr'), 70);
    await page.waitFor('true', { what: 'the messages' });
    await page.frames();
    const sent = posted.filter((m) => m.type === 'clip' || m.type === 'code.open').map((m) => [m.type, m.key, m.text]);
    assert.deepEqual(sent, [['clip', 'with-table', 'parse(input, { strict: true });'], ['code.open', 'with-table', 'parse(input, { strict: true });'], ['clip', 'with-table', table]]);
    await clean(page);
  } finally {
    await page.close();
  }
});
