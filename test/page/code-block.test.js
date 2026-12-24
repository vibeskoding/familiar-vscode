'use strict';
// Code blocks in a real browser (owner request 2026-12-22): header with language or file name and Copy, Wrap, Open in editor; a long block shows
// every line (owner, 2026-12-23: no fold) and its header stays in view; syntax colours in every language and theme kind; paths and addresses inside are links that leave the text untouched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');
const { LANGUAGES } = require('../../src/webview/languages');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { DARK } = require('./dark-theme');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

const CODE = [
  "// see src/core/model.js:12 and https://example.test/docs/a.js, not src/none/x.js",
  "const read = require('./src/core/model.js'); // (https://example.test/x_(y)).",
  `const long = '${'long '.repeat(60)}';`,
  ...Array.from({ length: 40 }, (_, n) => `const v${n} = ${n};`),
].join('\n');
const SAMPLES = {
  javascript: 'const a = "s"; // c', typescript: 'const a: number = 1; // c', json: '"a": 1, "b": "c"', bash: 'echo "$HOME" # c', python: 'def f(x): return "s"  # c',
  css: '.a { color: red; } /* c */', xml: '<a href="b">t</a><!-- c -->', markdown: '# T\n`c` [a](b)', yaml: 'a: "s" # c', diff: '+added\n-removed', go: 'func f() string { return "s" } // c',
  rust: 'fn f() -> u8 { 1 } // c', java: 'class A { int a = 1; } // c', c: 'int a = 1; // c', cpp: 'auto a = "s"; // c', sql: "SELECT 'a' FROM t -- c", csharp: 'var a = "s"; // c',
  kotlin: 'val a = "s" // c', swift: 'let a = "s" // c', ini: '[s]\na = "b" ; c', dockerfile: 'FROM a\nRUN echo "s" # c', powershell: '$a = "s" # c', ruby: 'def f; "s"; end # c', php: '<?php $a = "s"; // c',
};

async function open(markdown, { width = 900, height = 600, states = { 'src/none/x.js': 'missing' }, block = 'figure.code' } = {}) {
  const t = new Transcript();
  t.user('show me');
  t.text(markdown);
  const file = path.join(tempDir('test-codeblock-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file, states });
  const page = await browser.openPage(chrome, server, { width, height, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.evaluate(`(() => { for (const [k, v] of Object.entries(${JSON.stringify(DARK)})) document.documentElement.style.setProperty(k, v); return true; })()`);
  await page.waitFor(`document.querySelector('${block}')`, { what: 'the block' });
  await page.frames();
  return { page, stand, done: () => page.close() };
}

const sent = (stand, type) => stand.received.filter((m) => m.type === type);
const press = async (page, selector) => {
  await page.evaluate(`(() => { document.querySelector(${JSON.stringify(selector)}).click(); return true; })()`);
  await page.frames();
};

for (const width of [320, 900]) {
  test(`${width} px: header with file name and three buttons; wrapped by default, wrap and open in editor work; every line shows; the page never scrolls sideways`, { skip }, async () => {
    const { page, stand, done } = await open(`\`\`\`js:src/core/model.js\n${CODE}\n\`\`\``, { width });
    try {
      await page.waitFor("document.querySelector('figure.code a.code-url') && document.querySelector('.code-body .fpath[data-linked]')", { what: 'the links' });
      const state = `(() => { const f = document.querySelector('figure.code'); const b = f.querySelector('.code-body'); const s = document.getElementById('tx-scroller'); const drawn = document.createRange(); drawn.selectNodeContents(b.querySelector('code')); const boxes = [...f.querySelectorAll('.code-head button')].map((e) => e.getBoundingClientRect()); const head = f.querySelector('.code-head').getBoundingClientRect();
        return { name: f.querySelector('.code-lang').textContent, inside: boxes.every((r) => r.width >= 24 && r.right <= head.right + 0.5 && r.left >= head.left), body: b.clientHeight, full: drawn.getBoundingClientRect().height, sideways: b.scrollWidth > b.clientWidth, pageSideways: s.scrollWidth > s.clientWidth, size: parseFloat(getComputedStyle(b.querySelector('code')).fontSize), weight: getComputedStyle(b.querySelector('code')).fontWeight, text: parseFloat(getComputedStyle(document.querySelector('.md')).fontSize) }; })()`;
      const rest = await page.evaluate(state);
      assert.equal(rest.name, 'src/core/model.js');
      assert.deepEqual([rest.inside, rest.pageSideways, rest.sideways, rest.weight], [true, false, false, '400'], 'wrapped by default');
      assert.ok(rest.size < rest.text, `${rest.size} under ${rest.text}`);
      assert.ok(rest.body >= rest.full - 1, `every line shows: ${rest.body} of ${rest.full}`);
      assert.equal(await page.evaluate("document.querySelector('figure.code [data-code=\"more\"]')"), null, 'no Show more');
      await press(page, '.code-wrap');
      assert.equal((await page.evaluate(state)).sideways, true, 'wrap switched off');
      assert.equal(await page.evaluate("document.querySelector('.code-wrap').getAttribute('aria-pressed')"), 'false');
      await press(page, '.code-wrap');
      await press(page, '.code-open');
      const [message] = sent(stand, 'code.open');
      assert.deepEqual([message.language, message.text], ['js', CODE]);
      assert.equal(protocol.parseInbound({ v: 1, ...message }).ok, true);
      await press(page, '.code-copy');
      assert.equal(sent(stand, 'transcript.clip')[0].text, CODE, 'Copy gives the code as written, links or not');
    } finally {
      await done();
    }
  });
}

test('paths and addresses in a highlighted block are links with the two looks; a missing one is plain; the text is unchanged; Ctrl+click opens', { skip }, async () => {
  const { page, stand, done } = await open(`\`\`\`js\n${CODE}\n\`\`\``);
  try {
    await page.waitFor("document.querySelector('.code-body .hljs-comment') && document.querySelectorAll('.code-body .fpath[data-linked]').length >= 2", { what: 'colours and links' });
    assert.equal(await page.evaluate("document.querySelector('.code-body code').textContent"), CODE);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.code-body a.code-url')].map((e) => e.dataset.url)"), ['https://example.test/docs/a.js', 'https://example.test/x_(y)']);
    assert.equal(await page.evaluate("[...document.querySelectorAll('.code-body .fpath[data-linked]')].some((e) => e.dataset.path.includes('none'))"), false);
    const looks = await page.evaluate("['.code-body .fpath[data-linked]', '.code-body a.code-url'].map((s) => getComputedStyle(document.querySelector(s)).textDecorationStyle)");
    assert.deepEqual(looks, ['dotted', 'solid']);
    await page.evaluate("(() => { for (const s of ['.code-body .fpath[data-linked]', '.code-body a.code-url']) { const e = document.querySelector(s); e.click = undefined; e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); } return true; })()");
    await page.frames();
    assert.equal(sent(stand, 'file.open').length + sent(stand, 'transcript.link').length, 0);
    await page.evaluate(`(() => { for (const s of ['.code-body .fpath[data-linked]', '.code-body a.code-url']) document.querySelector(s).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, ${browser.LINK.key}: true })); return true; })()`);
    await page.frames();
    assert.deepEqual([sent(stand, 'file.open')[0].path, sent(stand, 'file.open')[0].line, sent(stand, 'transcript.link')[0].url], ['src/core/model.js', 12, 'https://example.test/docs/a.js']);
  } finally {
    await done();
  }
});

const COMMAND = 'python3 /w/repo/tools/sessions.py restore /w/repo/backups/sessions-20261210-063730-0700.tar.gz --project example-project';

/** Where the header, the body and each drawn line of the code are, and whether the header covers any of them. */
const LAYOUT = `(() => { const f = document.querySelector('figure.code'); const b = f.querySelector('.code-body'); const head = f.querySelector('.code-head').getBoundingClientRect(); const body = b.getBoundingClientRect();
  const range = document.createRange(); range.selectNodeContents(b.querySelector('code')); const lines = [...range.getClientRects()];
  return { lines: new Set(lines.map((r) => Math.round(r.top))).size, headOnTop: head.bottom <= body.top + 0.5 && head.top >= f.getBoundingClientRect().top - 0.5,
    shown: lines.every((r) => r.top >= head.bottom - 0.5 && r.bottom <= body.bottom + 0.5), cut: b.scrollHeight > b.clientHeight, sideways: b.scrollWidth > b.clientWidth,
    scrollbar: b.offsetHeight - b.clientHeight }; })()`;

for (const width of [320, 900]) {
  test(`${width} px: a short block just under the pinned prompt keeps its header above the code, wrapped or not`, { skip }, async () => {
    const filler = 'Filler paragraph.\n\n';
    const { page, done } = await open(`${filler.repeat(20)}\`\`\`bash\n${COMMAND}\n\`\`\`\n\n${filler.repeat(30)}`, { width, height: 520, states: {} });
    try {
      // The block's top goes 40 px under the top of the list, where the pinned prompt floats.
      const under = "(() => { const s = document.getElementById('tx-scroller'); s.scrollTop += document.querySelector('figure.code').getBoundingClientRect().top - s.getBoundingClientRect().top - 40; return true; })()";
      await page.evaluate(under);
      await page.waitFor("!document.getElementById('tx-pinned').hidden", { what: 'the pinned prompt' });
      await page.frames();
      const on = await page.evaluate(LAYOUT);
      assert.ok(on.lines > 1, 'the line wrapped');
      assert.deepEqual([on.headOnTop, on.shown, on.cut, on.sideways], [true, true, false, false], JSON.stringify(on));
      await press(page, '.code-wrap');
      await page.evaluate(under);
      await page.frames();
      const off = await page.evaluate(LAYOUT);
      assert.deepEqual([off.lines, off.headOnTop, off.shown, off.cut, off.sideways], [1, true, true, false, true], JSON.stringify(off));
      assert.ok(off.scrollbar > 0, 'the horizontal scrollbar has its own room');
    } finally {
      await done();
    }
  });
}

test('a path in a block is underlined only under the pointer, with keyboard focus, or while the modifier is held', { skip }, async () => {
  const { page, done } = await open('```bash\ncat src/core/model.js src/core/state.js\n```', { states: {} });
  try {
    await page.waitFor("document.querySelectorAll('.code-body .fpath[data-linked]').length === 2", { what: 'the links' });
    const lines = "[...document.querySelectorAll('.code-body .fpath[data-linked]')].map((e) => getComputedStyle(e).textDecorationLine)";
    assert.deepEqual(await page.evaluate(lines), ['none', 'none']);
    const at = await page.evaluate("(() => { const r = document.querySelector('.code-body .fpath[data-linked]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
    await page.frames();
    assert.deepEqual(await page.evaluate(lines), ['underline', 'none']);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    await page.evaluate("(() => { document.body.classList.add('link-mod'); return true; })()");
    assert.deepEqual(await page.evaluate(lines), ['underline', 'underline']);
    await page.evaluate("(() => { document.body.classList.remove('link-mod'); return true; })()");
    await page.evaluate("(() => { document.querySelector('.code-body').focus(); return true; })()");
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await page.frames();
    assert.deepEqual(await page.evaluate(lines), ['underline', 'none']);
  } finally {
    await done();
  }
});

/** How much of the text of `selector`'s `pre > code` is on screen at full height: every drawn line, none cut, no fold button. */
const WHOLE = (selector) => `(() => { const f = document.querySelector('${selector}'); const code = f.querySelector('pre > code'); const range = document.createRange(); range.selectNodeContents(code);
  const rects = [...range.getClientRects()].filter((r) => r.height > 0); const last = Math.max(...rects.map((r) => r.bottom)); const box = code.closest('pre').getBoundingClientRect();
  return { all: last <= box.bottom + 0.5, lines: new Set(rects.map((r) => Math.round(r.top))).size, more: Boolean(f.querySelector('[data-code="more"]')) }; })()`;
const MIXED = ['short', `words ${'wide '.repeat(80)}`, 'emoji \u{1F600}✅ and 中文 ไทย fallback fonts', ...Array.from({ length: 30 }, (_, n) => `line ${n} \u{1F680} 中`)].join('\n');

for (const width of [320, 900]) {
  test(`${width} px: a long block shows every line, wrapped or not, with no Show more, and its header stays in view`, { skip }, async () => {
    const filler = 'Filler paragraph.\n\n';
    const { page, done } = await open(`${filler.repeat(10)}\`\`\`\n${MIXED}\n\`\`\`\n\n${filler.repeat(30)}`, { width, height: 420, states: {} });
    try {
      for (const wrapped of [true, false]) {
        await page.frames();
        const m = await page.evaluate(WHOLE('figure.code'));
        assert.deepEqual([m.all, m.more, m.lines >= MIXED.split('\n').length], [true, false, true], `wrapped ${wrapped}: ${JSON.stringify(m)}`);
        await press(page, '.code-wrap');
      }
      // Scrolled into the middle of the block: the header, with Copy and Wrap, is still in the view, under the pinned prompt.
      await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop += document.querySelector('figure.code').getBoundingClientRect().top - s.getBoundingClientRect().top + 200; return true; })()");
      await page.frames();
      const head = await page.evaluate("(() => { const h = document.querySelector('.code-head').getBoundingClientRect(); const s = document.getElementById('tx-scroller').getBoundingClientRect(); return { inView: h.top >= s.top - 0.5 && h.bottom <= s.bottom + 0.5 }; })()");
      assert.equal(head.inView, true, 'the header sticks while the block scrolls past');
    } finally {
      await done();
    }
  });
}

/** Where a stuck header of `selector` sits against the top edge of the list (the pinned prompt's sticky edge, just under the panel header), what
 * shows just above it, whether each of its visible buttons is the thing under the pointer at its centre, and whether the pinned prompt shows. */
const STUCK = (selector) => `(() => { const f = document.querySelector('${selector}'); const head = f.querySelector(':scope > .code-head'); const pinned = document.getElementById('tx-pinned');
  const edge = pinned.getBoundingClientRect().top; const h = head.getBoundingClientRect(); const wrap = pinned.querySelector('.pinned-wrap'); const style = getComputedStyle(wrap);
  const buttons = [...head.querySelectorAll('button')].filter((b) => b.checkVisibility()).map((b) => { const r = b.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button') === b; });
  const above = document.elementFromPoint(h.left + h.width / 2, edge - 1);
  return { gap: Math.round((h.top - edge) * 10) / 10, cardAbove: Boolean(above && f.contains(above)) || (f.getBoundingClientRect().top < h.top - 0.5 && h.top > edge + 0.5), buttons, bubble: style.visibility === 'visible' && style.opacity === '1', pinnedShown: !pinned.hidden, scrollTop: document.getElementById('tx-scroller').scrollTop }; })()`;
const settle = async (page) => {
  await page.frames();
  await page.evaluate("Promise.all(document.getAnimations().map((a) => a.finished)).then(() => true)");
  await page.frames();
};
const shot = async (page, name) => {
  if (!process.env.FAMILIAR_SHOTS_DIR) return;
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(process.env.FAMILIAR_SHOTS_DIR, `${name}.png`), Buffer.from(data, 'base64'));
};
const TALL_EMAIL = `Subject: Status\n\n${Array.from({ length: 30 }, (_, n) => `Paragraph ${n} of the note.`).join('\n\n')}`;
const TALL_CODE = Array.from({ length: 60 }, (_, n) => `const line${n} = ${n};`).join('\n');

for (const [kind, fence, selector] of [['code block', `\`\`\`js\n${TALL_CODE}\n\`\`\``, 'figure.code'], ['document card', `\`\`\`email\n${TALL_EMAIL}\n\`\`\``, 'figure.doc']]) {
  for (const width of [320, 900]) {
    test(`${width} px: a tall ${kind}'s stuck header sits flush at the top of the list, the pinned prompt steps aside and comes back, nothing moves`, { skip }, async () => {
      const filler = 'Filler paragraph.\n\n';
      const { page, done } = await open(`${filler.repeat(20)}${fence}\n\n${filler.repeat(30)}`, { width, height: 520, states: {}, block: selector });
      try {
        // The code fill of a real theme (the harness sets none), so the screenshots show what the owner sees.
        await page.evaluate("(() => { document.documentElement.style.setProperty('--vscode-textCodeBlock-background', '#2b2b2b'); return true; })()");
        await page.waitFor(`document.querySelector('${selector}').hasAttribute('data-tall')`, { what: 'the tall block' });
        const into = (offset) => `(() => { const s = document.getElementById('tx-scroller'); s.scrollTop += document.querySelector('${selector}').getBoundingClientRect().top - document.getElementById('tx-pinned').getBoundingClientRect().top + ${offset}; return true; })()`;
        await page.evaluate(into(200));
        await page.waitFor("!document.getElementById('tx-pinned').hidden", { what: 'the pinned prompt' });
        await settle(page);
        await shot(page, `stuck-${selector.split('.')[1]}-${width}`);
        const stuck = await page.evaluate(STUCK(selector));
        assert.deepEqual({ gap: stuck.gap, cardAbove: stuck.cardAbove, covered: stuck.buttons.includes(false), bubble: stuck.bubble, pinnedShown: stuck.pinnedShown },
          { gap: 0, cardAbove: false, covered: false, bubble: false, pinnedShown: true }, JSON.stringify(stuck));
        assert.ok(stuck.buttons.length >= 2, 'the header has its buttons');
        // Scrolled past the block: the header is released and the bubble is back, clickable; stepping aside moved nothing.
        const height = await page.evaluate(`document.querySelector('${selector}').getBoundingClientRect().height`);
        await page.evaluate(into(height + 80));
        await settle(page);
        const back = await page.evaluate(STUCK(selector));
        assert.equal(back.bubble, true, JSON.stringify(back));
        const onBubble = await page.evaluate("(() => { const r = document.querySelector('.pinned-bar').getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('.pinned-bar') !== null; })()");
        assert.equal(onBubble, true, 'the bubble takes the pointer again');
        const before = back.scrollTop;
        await page.evaluate(into(200));
        await settle(page);
        const again = await page.evaluate(STUCK(selector));
        await page.evaluate(into(height + 80));
        await settle(page);
        assert.deepEqual([again.bubble, again.gap, (await page.evaluate(STUCK(selector))).scrollTop], [false, 0, before], 'the same scroll lands at the same place');
      } finally {
        await done();
      }
    });
  }
}

test('reduced motion: the pinned prompt steps aside and back at once', { skip }, async () => {
  const filler = 'Filler paragraph.\n\n';
  const { page, done } = await open(`${filler.repeat(20)}\`\`\`js\n${TALL_CODE}\n\`\`\`\n\n${filler.repeat(30)}`, { height: 520, states: {} });
  try {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop += document.querySelector('figure.code').getBoundingClientRect().top - s.getBoundingClientRect().top + 200; return true; })()");
    await page.waitFor("!document.getElementById('tx-pinned').hidden", { what: 'the pinned prompt' });
    await page.frames();
    const durations = await page.evaluate("getComputedStyle(document.querySelector('.pinned-wrap')).transitionDuration.split(', ')");
    assert.ok(durations.every((d) => d === '0s'), durations.join());
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.pinned-wrap')).visibility"), 'hidden');
  } finally {
    await done();
  }
});

test('a drawn format has Wrap only on its source view (on by default); the source shows every line; the preview has none and follows the width', { skip }, async () => {
  const rows = ['a,b', ...Array.from({ length: 40 }, (_, n) => `${n},${'long '.repeat(n === 3 ? 60 : 1)}`)].join('\n');
  const { page, done } = await open(`\`\`\`csv\n${rows}\n\`\`\``, { width: 420, height: 900, states: {}, block: 'figure.rnd' });
  try {
    await page.waitFor("document.querySelector('figure.rnd[data-view=\"preview\"] .rnd-box').childElementCount > 0", { what: 'the table' });
    const wrap = "document.querySelector('figure.rnd [data-code=\"wrap\"]')";
    const fits = "(() => { const f = document.querySelector('figure.rnd'); const e = f.querySelector(f.dataset.view === 'source' ? '.rnd-source' : '.rnd-box'); return { wide: e.scrollWidth > e.clientWidth + 1, inside: e.getBoundingClientRect().right <= f.getBoundingClientRect().right + 0.5 }; })()";
    assert.deepEqual([await page.evaluate(`Boolean(${wrap}) && ${wrap}.checkVisibility()`), (await page.evaluate(fits)).inside], [false, true], 'no Wrap on the preview');
    await press(page, '.rnd-toggle');
    await page.frames();
    assert.deepEqual([await page.evaluate(`${wrap}.checkVisibility()`), await page.evaluate(`${wrap}.getAttribute('aria-pressed')`), await page.evaluate(`${wrap}.getAttribute('aria-label')`)], [true, 'true', 'Wrap lines']);
    const source = await page.evaluate(WHOLE('figure.rnd'));
    assert.deepEqual([source.all, source.more], [true, false], JSON.stringify(source));
    assert.equal((await page.evaluate(fits)).wide, false, 'wrapped by default');
    await press(page, 'figure.rnd [data-code="wrap"]');
    await page.frames();
    assert.deepEqual([await page.evaluate(`${wrap}.getAttribute('aria-pressed')`), (await page.evaluate(fits)).wide], ['false', true], 'wrap off scrolls sideways inside the box');
    await press(page, '.rnd-toggle');
    assert.equal(await page.evaluate(`${wrap}.checkVisibility()`), false, 'hidden again on the preview');
    await press(page, '.rnd-toggle');
    assert.equal(await page.evaluate(`${wrap}.getAttribute('aria-pressed')`), 'false', 'the choice is kept');
  } finally {
    await done();
  }
});

test('shell commands, flags, strings, variables, literals and builtins are each drawn in a colour of their own, in dark and light', { skip }, async () => {
  const { page, done } = await open('```bash\ngrep -rn "x" "$HOME" # find\nexport A=true\n```\n\n```js\nconst a = f(true, 1, "s");\n```', { states: {} });
  try {
    await page.waitFor("document.querySelectorAll('.code-body .hljs-built_in').length && document.querySelector('.code-body .hljs-literal')", { what: 'the colours' });
    for (const kind of ['vscode-dark', 'vscode-light']) {
      const colours = await page.evaluate(`(() => { document.body.className = '${kind}'; const c = (s) => getComputedStyle(document.querySelector(s)).color;
        return { plain: c('.code-body code'), builtin: c('.code-body .hljs-built_in'), flag: c('.code-body .hljs-attr'), string: c('.code-body .hljs-string'), variable: c('.code-body .hljs-variable'), literal: c('.code-body .hljs-literal'), comment: c('.code-body .hljs-comment'), keyword: c('.code-body .hljs-keyword') }; })()`);
      const distinct = ['plain', 'builtin', 'flag', 'string', 'variable', 'literal', 'comment', 'keyword'].map((k) => colours[k]);
      assert.equal(new Set(distinct).size, distinct.length, `${kind}: ${JSON.stringify(colours)}`);
    }
  } finally {
    await done();
  }
});

/** A conversation long enough that the list holds only part of it and has moved its rows, ending in an email card and a code block. */
function longTurns(lines) {
  const t = new Transcript();
  for (let n = 0; n < 60; n += 1) {
    t.user(`question ${n}`);
    t.text(`Answer ${n}.\n\nMore of answer ${n}.`);
  }
  t.user('write the email and the command');
  const body = Array.from({ length: lines }, (_, i) => `Line ${i} of the letter.`);
  t.text(['Draft:', '', '```email', 'Subject: Done', '', 'Hi team,', '', ...body, '', 'Salam', '```', '', 'Command:', '', '```bash', ...body.map((_, i) => `echo ${i}`), '```', '', 'After.', '', ...Array.from({ length: 30 }, (_, i) => `Paragraph ${i}.\n`)].join('\n'));
  return t;
}

/** Where the header of `selector` is, against its block, the top edge of the list (under the panel header) and the pinned prompt. */
const HEADER = (selector) => `(() => { const f = document.querySelector('${selector}'); const r = (e) => e.getBoundingClientRect(); const pinned = document.querySelector('.tx-pinned');
  const s = document.getElementById('tx-scroller'); const bar = !pinned.hidden && pinned.querySelector('.pinned-bar');
  return { head: r(f.querySelector('.code-head')).top - r(f).top, under: r(f.querySelector('.code-head')).top - (r(s).top + parseFloat(getComputedStyle(s).paddingTop)), below: r(f).bottom - r(f.querySelector('.code-head')).bottom, pinned: Boolean(bar),
    aside: Boolean(bar) && s.hasAttribute('data-stuck'), shifted: r(document.getElementById('tx-rows')).top - r(document.querySelector('.tx-spacer')).top > 1000 }; })()`;
/** Put the top of `selector` this far under the top of the view (negative: above it). */
const PLACE = (selector, at) => `(() => { const s = document.getElementById('tx-scroller'); s.scrollTop += document.querySelector('${selector}').getBoundingClientRect().top - s.getBoundingClientRect().top - (${at}); return true; })()`;

for (const [kind, lines] of [['short', 1], ['tall', 25]]) {
  test(`${kind} document card and code block far down a long chat: the header is at the top of its block, with and without the pinned prompt`, { skip }, async () => {
    const file = path.join(tempDir('test-codeblock-'), 's.jsonl');
    fs.writeFileSync(file, longTurns(lines).text_());
    const stand = new StandIn({ file });
    const page = await browser.openPage(chrome, server, { width: 800, height: 600, theme: 'vscode-dark' });
    page.onMessage = stand.attach(page);
    try {
      await browser.load(page);
      await page.waitFor("document.querySelector('figure.doc') && document.querySelector('figure.code')", { what: 'the blocks' });
      for (const selector of ['figure.doc', 'figure.code']) {
        // In the middle of the view: nothing covers the block's top, so its header is there.
        await page.evaluate(PLACE(selector, 200));
        await new Promise((r) => setTimeout(r, 150));
        const free = await page.evaluate(HEADER(selector));
        assert.equal(free.shifted, true, 'the list has moved its rows');
        assert.ok(Math.abs(free.head) <= 1.5, `${selector} free: ${JSON.stringify(free)}`);
        // Its top just above the view: a tall block keeps its header flush at the top of the list and the pinned prompt steps aside; a short one keeps it at its own top.
        await page.evaluate(PLACE(selector, -20));
        await new Promise((r) => setTimeout(r, 150));
        const past = await page.evaluate(HEADER(selector));
        if (kind === 'short') assert.ok(Math.abs(past.head) <= 1.5, `${selector} short: ${JSON.stringify(past)}`);
        else assert.ok(Math.abs(past.under) <= 1 && past.below >= -0.5 && past.head > 1.5 && past.aside === past.pinned, `${selector} stuck: ${JSON.stringify(past)}`);
      }
      // At the end of the conversation the prompt of this turn may be in view and nothing is pinned.
      await page.evaluate(PLACE('figure.doc', 120));
      await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); const u = [...document.querySelectorAll('.tx-item.user')].pop(); s.scrollTop += u.getBoundingClientRect().top - s.getBoundingClientRect().top - 40; return true; })()");
      await new Promise((r) => setTimeout(r, 150));
      const own = await page.evaluate(HEADER('figure.doc'));
      assert.ok(Math.abs(own.head) <= 1.5, `with the prompt itself in view: ${JSON.stringify(own)}`);
    } finally {
      await page.close();
    }
  });
}

test('all 24 languages are highlighted, and every token colour reads on the block in dark, light and high contrast', { skip }, async () => {
  assert.deepEqual(Object.keys(SAMPLES).sort(), [...LANGUAGES].sort());
  const markdown = LANGUAGES.map((name) => `\`\`\`${name}\n${SAMPLES[name]}\n\`\`\``).join('\n\n');
  const { page, done } = await open(markdown, { height: 6000 });
  try {
    await page.waitFor(`document.querySelectorAll('.code-body code[data-coloured]').length === ${LANGUAGES.length}`, { what: 'every block coloured', ms: 30000 });
    const themes = {
      'vscode-dark': ['#2b2b2b', '#1f1f1f'], 'vscode-light': ['#f1f1f1', '#ffffff'], 'vscode-dark vscode-high-contrast': ['#000000', '#000000'], 'vscode-high-contrast vscode-high-contrast-light': ['#ffffff', '#ffffff'],
    };
    for (const [kind, [block, panel]] of Object.entries(themes)) {
      const seen = await page.evaluate(`(() => { document.body.className = ${JSON.stringify(kind)}; document.documentElement.style.setProperty('--vscode-textCodeBlock-background', '${block}'); document.documentElement.style.setProperty('--vscode-editor-background', '${panel}'); document.documentElement.style.setProperty('--vscode-foreground', '${kind.includes('light') ? '#222222' : '#cccccc'}');
        return [...document.querySelectorAll('figure.code')].map((f) => ({ lang: f.dataset.lang, plain: getComputedStyle(f.querySelector('code')).color, tokens: [...new Set([...f.querySelectorAll('code span')].map((e) => getComputedStyle(e).color))], bold: [...f.querySelectorAll('code, code *')].some((e) => getComputedStyle(e).fontWeight !== '400') })); })()`);
      const luminance = (rgb) => rgb.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const fill = luminance(block.match(/\w\w/g).map((h) => parseInt(h, 16)));
      for (const figure of seen) {
        assert.ok(figure.tokens.some((c) => c !== figure.plain), `${kind} ${figure.lang}: highlighted`);
        assert.equal(figure.bold, false, `${kind} ${figure.lang}`);
        for (const colour of figure.tokens) {
          const [hi, lo] = [luminance(colour.match(/\d+/g).slice(0, 3).map(Number)), fill].sort((a, b) => b - a);
          assert.ok((hi + 0.05) / (lo + 0.05) >= 4.5, `${kind} ${figure.lang} ${colour}`);
        }
      }
    }
  } finally {
    await done();
  }
});

for (const size of [2000, 20000, 200000]) {
  test(`a block of ${size} characters is plain at once, then coloured in pieces without stalling the page`, { skip }, async () => {
    const unit = "const value = compute('text', 42); // see src/core/model.js\n/* a comment\nover lines */\nconst t = `template\n${value}`;\n";
    const code = unit.repeat(Math.ceil(size / unit.length)).slice(0, size).trimEnd();
    const { page, done } = await open(`\`\`\`js\n${code}\n\`\`\``, { height: 700 });
    try {
      // Buffered: the long tasks of the load and the first draw count too.
      await page.evaluate(`(() => { window.__long = []; window.__drawn = performance.now(); new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__long.push([Math.round(e.duration), e.startTime > window.__drawn ? 'colouring' : 'load']); }).observe({ type: 'longtask', buffered: true }); return true; })()`);
      const started = Date.now();
      // A block over 40,000 characters is laid out in chunks (renderers/code), each coloured when it comes near the view; a smaller one is one
      // element. So the reader goes to what is still plain.
      await page.waitFor("(() => { const c = document.querySelector('.code-body code'); const chunks = c.querySelectorAll(':scope > .code-chunk'); const done = (e) => e.classList.contains('hljs') && (e.querySelector('.hl-piece') ? [...e.childNodes].every((n) => n.nodeType === 1) : Boolean(e.querySelector('.hljs-keyword'))); const left = [...(chunks.length ? chunks : [c])].find((e) => !done(e)); if (left) left.scrollIntoView({ block: 'center' }); return !left; })()", { what: 'all coloured', ms: 60000 });
      const got = await page.evaluate("(() => { const c = document.querySelector('.code-body code'); return { text: c.textContent, pieces: c.querySelectorAll('.hl-piece, .code-chunk').length, long: window.__long, comments: [...c.querySelectorAll('.hljs-comment')].every((e) => e.textContent.startsWith('/')) }; })()");
      assert.equal(got.text.trimEnd(), code, 'the text is whole and untouched');
      assert.equal(got.comments, true, 'no piece starts inside a comment');
      assert.ok(size < 20000 || got.pieces > 1, 'a long block is coloured in pieces');
      console.log(`# ${size} characters: ${got.pieces || 1} pieces, coloured in ${Date.now() - started} ms, long tasks [ms, phase] ${JSON.stringify(got.long)}`);
    } finally {
      await done();
    }
  });
}
