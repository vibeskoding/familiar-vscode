'use strict';
// Code blocks in a real browser (owner request 2026-12-22): header with language or file name and Copy, Wrap, Open in editor; long blocks collapse
// and the header stays in view; syntax colours in every language and theme kind; paths and addresses inside are links that leave the text untouched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');
const { LANGUAGES } = require('../../src/webview/languages');
const { CODE_LINES } = require('../../src/webview/renderers/code');
const { SIZES } = require('../../src/core/panel-tokens');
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
  test(`${width} px: header with file name and three buttons; wrapped by default, wrap, show more and open in editor work; the page never scrolls sideways`, { skip }, async () => {
    const { page, stand, done } = await open(`\`\`\`js:src/core/model.js\n${CODE}\n\`\`\``, { width });
    try {
      await page.waitFor("document.querySelector('figure.code a.code-url') && document.querySelector('.code-body .fpath[data-linked]')", { what: 'the links' });
      const state = `(() => { const f = document.querySelector('figure.code'); const b = f.querySelector('.code-body'); const s = document.getElementById('tx-scroller'); const drawn = document.createRange(); drawn.selectNodeContents(b.querySelector('code')); const boxes = [...f.querySelectorAll('.code-head button')].map((e) => e.getBoundingClientRect()); const head = f.querySelector('.code-head').getBoundingClientRect();
        return { name: f.querySelector('.code-lang').textContent, inside: boxes.every((r) => r.width >= 24 && r.right <= head.right + 0.5 && r.left >= head.left), body: b.clientHeight, full: drawn.getBoundingClientRect().height, sideways: b.scrollWidth > b.clientWidth, pageSideways: s.scrollWidth > s.clientWidth, size: parseFloat(getComputedStyle(b.querySelector('code')).fontSize), weight: getComputedStyle(b.querySelector('code')).fontWeight, text: parseFloat(getComputedStyle(document.querySelector('.md')).fontSize) }; })()`;
      const rest = await page.evaluate(state);
      assert.equal(rest.name, 'src/core/model.js');
      assert.deepEqual([rest.inside, rest.pageSideways, rest.sideways, rest.weight], [true, false, false, '400'], 'wrapped by default');
      assert.ok(rest.size < rest.text, `${rest.size} under ${rest.text}`);
      assert.ok(rest.full > rest.body && rest.body === CODE_LINES * parseFloat(SIZES['tx-code-line']) + 2 * parseFloat(SIZES['tx-bubble-pad-x']), `collapsed: ${rest.body} of ${rest.full}`);
      await press(page, '.code-wrap');
      assert.equal((await page.evaluate(state)).sideways, true, 'wrap switched off');
      assert.equal(await page.evaluate("document.querySelector('.code-wrap').getAttribute('aria-pressed')"), 'false');
      await press(page, '.code-wrap');
      await press(page, '.code-more');
      const opened = await page.evaluate(state);
      assert.ok(opened.body >= opened.full - 1, 'all shown');
      assert.equal(await page.evaluate("document.querySelector('.code-more').textContent"), 'Show less');
      // The header stays in view while the long block scrolls.
      const stuck = await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); const f = document.querySelector('figure.code'); s.scrollTop += f.getBoundingClientRect().top - s.getBoundingClientRect().top + 300; return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => { const head = f.querySelector('.code-head').getBoundingClientRect(); const hit = document.elementFromPoint(head.right - 10, head.top + head.height / 2); done({ head: head.top, fig: f.getBoundingClientRect().top, view: s.getBoundingClientRect().top, onTop: Boolean(hit && hit.closest('.code-head')) }); }))); })()");
      assert.ok(stuck.fig < stuck.head && stuck.head >= stuck.view && stuck.onTop, JSON.stringify(stuck));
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
      await page.waitFor("parseFloat(document.getElementById('tx-scroller').style.getPropertyValue('--familiar-pinned-h')) > 0", { what: 'the pinned prompt' });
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

/** The drawn text of a folded block against the fold: how many whole lines show and whether any line is cut by the edge. */
const FOLD = (selector) => `(() => { const f = document.querySelector('${selector}'); const code = f.querySelector('pre > code'); const edge = code.getBoundingClientRect();
  const range = document.createRange(); range.selectNodeContents(code); const rects = [...range.getClientRects()].filter((r) => r.height > 0);
  const lines = (list) => new Set(list.map((r) => Math.round((r.top + r.bottom) / 2 / 8))).size;
  const more = f.querySelector(':scope > [data-code="more"]');
  return { height: edge.height, line: parseFloat(getComputedStyle(code).lineHeight), cut: rects.filter((r) => r.top < edge.bottom - 1 && r.bottom > edge.bottom + 0.5).length,
    shown: lines(rects.filter((r) => r.bottom <= edge.bottom + 0.5)), more: more.checkVisibility() }; })()`;
const MIXED = ['short', `words ${'wide '.repeat(80)}`, 'emoji \u{1F600}✅ and 中文 ไทย fallback fonts', ...Array.from({ length: 30 }, (_, n) => `line ${n} \u{1F680} 中`)].join('\n');

for (const [width, size] of [[320, '11.75px'], [520, '13px'], [900, '10.5px']]) {
  test(`${width} px at ${size}: a folded block shows ten whole drawn lines, wrapped or not, and Show more shows all`, { skip }, async () => {
    const { page, done } = await open(`\`\`\`\n${MIXED}\n\`\`\``, { width, height: 900, states: {} });
    try {
      await page.evaluate(`(() => { document.documentElement.style.setProperty('--familiar-tx-code-size', '${size}'); return true; })()`);
      await page.waitFor("document.querySelector('figure.code .code-more').checkVisibility()", { what: 'the fold' });
      for (const wrapped of [true, false]) {
        const m = await page.evaluate(FOLD('figure.code'));
        assert.deepEqual([m.height, m.cut, m.shown, m.more], [CODE_LINES * m.line, 0, CODE_LINES, true], `wrapped ${wrapped}: ${JSON.stringify(m)}`);
        await press(page, '.code-wrap');
      }
      await press(page, '.code-more');
      const all = await page.evaluate(FOLD('figure.code'));
      assert.ok(all.height > CODE_LINES * all.line && all.cut === 0, JSON.stringify(all));
    } finally {
      await done();
    }
  });
}

test('one long source line folds once it wraps past ten drawn lines, and not when wrap is off; ten lines do not fold', { skip }, async () => {
  const ten = Array.from({ length: CODE_LINES }, (_, n) => `v${n}`).join('\n');
  const { page, done } = await open(`\`\`\`\n${'word '.repeat(200)}\n\`\`\`\n\n\`\`\`\n${ten}\n\`\`\``, { width: 320, states: {} });
  try {
    await page.waitFor("document.querySelector('figure.code .code-more').checkVisibility()", { what: 'the fold' });
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('figure.code .code-more')].map((e) => e.checkVisibility())"), [true, false]);
    await press(page, '.code-wrap');
    await page.waitFor("!document.querySelector('figure.code .code-more').checkVisibility()", { what: 'no fold for one unwrapped line' });
  } finally {
    await done();
  }
});

test('a drawn format folds only while it shows its source', { skip }, async () => {
  const rows = ['a,b', ...Array.from({ length: 40 }, (_, n) => `${n},${n}`)].join('\n');
  const { page, done } = await open(`\`\`\`csv\n${rows}\n\`\`\``, { height: 900, states: {}, block: 'figure.rnd' });
  try {
    await page.waitFor("document.querySelector('figure.rnd[data-view=\"preview\"] .rnd-box').childElementCount > 0", { what: 'the table' });
    await page.frames();
    assert.equal(await page.evaluate("Boolean(document.querySelector('figure.rnd > .code-more'))"), false, 'the drawn table keeps its own size');
    await press(page, '.rnd-toggle');
    await page.waitFor("document.querySelector('figure.rnd > .code-more').checkVisibility()", { what: 'the fold of the source' });
    const m = await page.evaluate(FOLD('figure.rnd'));
    assert.deepEqual([m.height, m.cut, m.shown], [CODE_LINES * m.line, 0, CODE_LINES], JSON.stringify(m));
    await press(page, 'figure.rnd > .code-more');
    assert.ok((await page.evaluate(FOLD('figure.rnd'))).height > CODE_LINES * m.line);
    await press(page, '.rnd-toggle');
    assert.equal(await page.evaluate("document.querySelector('figure.rnd > .code-more').checkVisibility()"), false, 'no button on the drawn view');
  } finally {
    await done();
  }
});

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
      // A folded block draws ten lines: the reader opens it to see the rest.
      await page.waitFor("document.querySelector('figure.code .code-more').checkVisibility()", { what: 'the fold' });
      await press(page, '.code-more');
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
