'use strict';
// Tool-call rows at narrow widths (LC-200 to LC-209): nothing inside a row or a group header overflows it, the trailing items (the "Show the full
// text" link, the line count, the figures, the chevron) stay on one line, the group header keeps the space before its "·" counts, and the
// marks of every row sit on one left gutter. Real page at 320, 400 and 600 px. Skipped, with the reason, when no browser is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;
const WIDTHS = [320, 400, 600];
const SLACK = 0.5;
const CHEVRON = 12;
const GLYPH_OVERHANG = 2;
const SHOTS = process.env.FAMILIAR_SHOT_DIR ? path.resolve(process.env.FAMILIAR_SHOT_DIR) : undefined;
const DARK = {
  '--vscode-foreground': '#cccccc',
  '--vscode-descriptionForeground': '#9d9d9d',
  '--vscode-editor-background': '#1f1f1f',
  '--vscode-editorWidget-background': '#202020',
  '--vscode-editorWidget-border': '#454545',
  '--vscode-panel-border': '#2b2b2b',
  '--vscode-textCodeBlock-background': '#2b2b2b',
  '--vscode-textLink-foreground': '#4daafc',
  '--vscode-font-family': 'system-ui, sans-serif',
  '--vscode-font-size': '13px',
  '--vscode-editor-font-family': '"DejaVu Sans Mono", monospace',
  '--vscode-editorWarning-foreground': '#cca700',
  '--vscode-progressBar-background': '#0e70c0',
  '--vscode-charts-green': '#89d185',
  '--vscode-gitDecoration-addedResourceForeground': '#81b88b',
  '--vscode-gitDecoration-deletedResourceForeground': '#c74e39',
};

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

const LONG_COMMAND = 'cd /workspace/services/payments && npm run lint -- --max-warnings 0 && npm run typecheck && npm test -- --runInBand --coverage --reporter=spec --grep "retries the capture when the gateway times out"';
const lines = (n) => Array.from({ length: n }, (_, i) => `line ${i + 1} of the output`).join('\n');

function transcript() {
  const t = new Transcript({ start: Date.now() - 600000 });
  t.user('Run the checks and start two agents. '.repeat(6));
  t.thinking('Plan the order of the checks first.');
  const a = t.tool('Bash', { command: LONG_COMMAND, description: LONG_COMMAND });
  t.result(a.id, lines(47));
  const b = t.tool('Bash', { command: `${LONG_COMMAND} && ${LONG_COMMAND} && npm run build` });
  t.result(b.id, lines(41));
  const blocked = t.tool('Bash', { command: `rm -rf build && ${LONG_COMMAND}`, description: `Clean the build folder first. ${LONG_COMMAND} && ${LONG_COMMAND}` });
  t.result(blocked.id, `PreToolUse:Bash hook error: ${'Commands that delete files need a ticket id in the message. '.repeat(120)}`, { isError: true });
  const blockedEdit = t.tool('Edit', { file_path: '/workspace/.env', old_string: 'A=1', new_string: 'A=2' });
  t.result(blockedEdit.id, 'PreToolUse:Edit hook error: ' + 'Environment files are read only for agents. '.repeat(120), { isError: true });
  const quick = t.tool('Bash', { command: 'ls', description: 'List files' });
  t.result(quick.id, 'a\nb\nc');
  const agent = t.tool('Agent', { description: 'Check hooks', prompt: 'Check it', subagent_type: 'general-purpose' });
  t.result(agent.id, 'Done.', { extra: { toolUseResult: { totalTokens: 12400, totalToolUseCount: 3, totalDurationMs: 42000 } } });
  const quick2 = t.tool('Bash', { command: 'pwd', description: 'Where am I' });
  t.result(quick2.id, '/w\n/x');
  const js = t.tool('Edit', { file_path: '/workspace/src/gate.js', old_string: 'const retries = 3;', new_string: 'const retries = 5; // more\nreturn "ok";' });
  t.result(js.id, 'The file has been updated.');
  const r = t.tool('Read', { file_path: '/workspace/services/payments/src/gateway/adapters/very-long-adapter-name-for-the-capture-flow.js' });
  t.result(r.id, '1\tx\n2\ty\n');
  const e = t.tool('Edit', { file_path: '/workspace/services/payments/src/gateway/adapters/very-long-adapter-name-for-the-capture-flow.js', old_string: 'a', new_string: 'b\nc' });
  t.result(e.id, 'The file has been updated.');
  const g = t.tool('Agent', { description: 'Survey how other gateways retry a capture after a timeout', prompt: 'Survey', subagent_type: 'general-purpose', run_in_background: true });
  t.result(g.id, 'Async agent launched successfully.', { extra: { toolUseResult: { isAsync: true, agentId: 'agent-aaa1', status: 'async_launched' } } });
  return t.text_();
}

async function open(width, text = transcript(), { expand = true } = {}) {
  const file = path.join(tempDir('test-toolrows-'), 's.jsonl');
  fs.writeFileSync(file, text);
  const stand = new StandIn({ file, scroll: null, working: { since: Date.now() - 5000, phase: 'run' }, bookmarks: [], live: true });
  const page = await browser.openPage(chrome, server, { width, height: 1400, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.group-head').length > 0", { what: 'the group' });
  if (expand) {
    await page.evaluate(`(() => { for (const g of document.querySelectorAll('.group-head[aria-expanded="false"]')) g.click(); return true; })()`);
    await page.waitFor("document.querySelectorAll('.row-line').length > 4", { what: 'the rows' });
    await page.evaluate(`(() => { for (const r of document.querySelectorAll('.row-line')) { const c = r.querySelector('.chev'); if (c && c.getAttribute('aria-expanded') === 'false') c.click(); } return true; })()`);
  }
  await page.evaluate(`(() => { for (const [k, v] of Object.entries(${JSON.stringify(DARK)})) document.documentElement.style.setProperty(k, v); document.body.style.background = 'var(--vscode-editor-background)'; return true; })()`);
  await page.frames();
  return page;
}

/** Boxes of every row line and group head, their children, and the user bubble, read in one call. */
const MEASURE = `(() => {
  const box = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const lineHeight = (e) => parseFloat(getComputedStyle(e).lineHeight) || 21;
  const kids = (host) => [...host.children].flatMap((c) => (c.matches('.ui-hit') ? [...c.children] : [c])).map((c) => ({ cls: c.className.toString(), box: box(c.matches('.icon-button') && c.querySelector('svg') ? c.querySelector('svg') : c), rects: c.getClientRects().length, lh: lineHeight(c), text: (c.textContent || '').trim().slice(0, 24) }));
  const part = (host) => ({ cls: host.className, box: box(host), scrollW: host.scrollWidth, clientW: host.clientWidth, kids: kids(host) });
  const bubble = document.querySelector('.tx-item.user .bubble');
  const col = document.querySelector('.tx-item.user');
  return {
    viewport: window.innerWidth,
    docScrollW: document.documentElement.scrollWidth,
    lines: [...document.querySelectorAll('.row-line')].map((l) => ({ ...part(l), row: l.parentElement.className, kind: l.parentElement.dataset.kind || '' })),
    heads: [...document.querySelectorAll('.group-head')].map((h) => ({ ...part(h), text: h.textContent.replace(/\\s+/g, ' ').trim() })),
    hooks: [...document.querySelectorAll('.hook')].map((b) => { const l = b.querySelector('.link-button'); return { box: box(b), link: l ? { ...box(l), rects: l.getClientRects().length, lh: lineHeight(l) } : { height: 0, rects: 0, lh: 21, left: 0, right: 0 } }; }),
    bubble: bubble ? { ...box(bubble), col: box(col) } : null,
    marks: [...document.querySelectorAll('.group-rows .row .dot')].map((d) => ({ kind: d.parentElement.parentElement.dataset.kind || 'think', state: d.dataset.state, ...box(d) })),
    gap: (() => {
      const x = document.querySelector('.group-head .suffix > span');
      if (!x) return null;
      const range = document.createRange();
      range.setStart(x.firstChild, 1);
      range.setEnd(x.firstChild, 2);
      const prev = x.parentElement.previousElementSibling;
      return { char: range.toString(), space: box(x).left, dotLeft: range.getBoundingClientRect().left, prevRight: box(prev).right };
    })(),
    centres: [...document.querySelectorAll('.row-line')].filter((l) => l.querySelector('.dot') && l.querySelector('.muted')).map((l) => {
      const first = l.querySelector('.kind') || l.querySelector('.muted');
      const f = box(first);
      const d = box(l.querySelector('.dot'));
      return { kind: l.parentElement.dataset.kind || 'think', dot: (d.top + d.bottom) / 2, text: (f.top + f.bottom) / 2 };
    }),
  };
})()`;

for (const width of WIDTHS) {
  test(`tool rows at ${width} px: no child overflows its row and the trailing items stay on one line`, { skip }, async () => {
    const page = await open(width);
    try {
      const m = await page.evaluate(MEASURE);
      assert.ok(m.lines.length >= 5, 'the rows are drawn');
      assert.ok(m.lines.some((l) => l.kids.some((k) => /link-button/.test(k.cls))), 'a row carries the full-text link');
      const blocked = m.lines.filter((l) => l.kids.some((k) => k.text === 'Blocked'));
      assert.ok(blocked.length >= 1, 'a blocked Bash row is drawn with its Blocked badge');
      for (const l of blocked) {
        const badge = l.kids.find((k) => k.text === 'Blocked');
        assert.ok(badge.rects <= 1 && badge.box.height <= badge.lh * 1.5, `the Blocked badge is ${badge.box.height} high, it wrapped`);
      }
      const hook = m.hooks;
      assert.ok(hook.length >= 1, 'the hook band of the blocked row is drawn with its full-text link');
      for (const h of hook) {
        assert.ok(h.link.height <= h.link.lh * 1.5 && h.link.rects <= 1, `the "Show the full text" link of the blocked row wraps: ${h.link.height} high`);
        assert.ok(h.link.rects === 1 && h.link.right <= h.box.right + SLACK && h.link.left >= h.box.left - SLACK, 'the link stays inside the hook band');
      }
      assert.ok(m.docScrollW <= m.viewport, `the page does not scroll sideways: ${m.docScrollW} against ${m.viewport}`);
      for (const host of [...m.lines, ...m.heads]) {
        const label = `${host.cls} ${host.row || ''} ${host.kind || ''} ${host.text || ''}`.trim();
        const inline = host.kids.filter((k) => k.cls !== 'dot' && k.box.width > 0);
        const centre = (k) => (k.box.top + k.box.bottom) / 2;
        for (const kid of inline) assert.ok(Math.abs(centre(kid) - centre(inline[0])) <= 6, `${label}: "${kid.cls}" is on a second line (centre ${centre(kid)} against ${centre(inline[0])})`);
        for (const kid of host.kids.filter((k) => k.box.width > 0)) {
          // The chevron button is centred on a point 4 from the row end (LC-142), so its box reaches past the row; its 12 px glyph must not.
          const end = /icon-button/.test(kid.cls) ? (kid.box.left + kid.box.right) / 2 + CHEVRON / 2 - GLYPH_OVERHANG : kid.box.right;
          assert.ok(end <= host.box.right + SLACK, `${label}: "${kid.cls}" ends at ${end}, past the row end ${host.box.right}`);
          assert.ok(kid.box.left >= host.box.left - SLACK, `${label}: "${kid.cls}" starts before the row`);
          if (/link-button|meta|chev|figs|suffix|group-chev|muted|tally/.test(kid.cls) && !/\bpath\b/.test(kid.cls)) {
            assert.equal(kid.rects <= 1, true, `${label}: "${kid.cls}" wraps`);
            assert.ok(kid.box.height <= kid.lh * 1.5, `${label}: "${kid.cls}" is ${kid.box.height} high, it wrapped`);
          }
        }
      }
    } finally {
      await page.close();
    }
  });

  test(`tool rows at ${width} px: the user bubble stays inside the column`, { skip }, async () => {
    const page = await open(width);
    try {
      await page.evaluate("document.getElementById('tx-scroller').scrollTop = 0, true");
      await page.waitFor("document.querySelector('.tx-item.user .bubble')", { what: 'the user bubble' });
      const m = await page.evaluate(MEASURE);
      assert.ok(m.bubble.right <= m.viewport + SLACK, `the bubble ends at ${m.bubble.right}, past the viewport ${m.viewport}`);
      assert.ok(m.bubble.right <= m.bubble.col.right + SLACK, 'the bubble stays inside its item');
    } finally {
      await page.close();
    }
  });
}

test('the group header keeps a space before the "·" of its counts', { skip }, async () => {
  const page = await open(600);
  try {
    const m = await page.evaluate(MEASURE);
    assert.ok(m.gap, 'a header carries a count');
    assert.equal(m.gap.char, '·');
    assert.ok(m.gap.dotLeft - m.gap.prevRight >= 3, `the "·" starts ${m.gap.dotLeft - m.gap.prevRight} after the text before it`);
  } finally {
    await page.close();
  }
});

for (const width of WIDTHS) {
  test(`tool rows at ${width} px: every row mark sits on one gutter, centred on the first line of its row`, { skip }, async () => {
    const page = await open(width);
    try {
      const m = await page.evaluate(MEASURE);
      const centres = m.marks.map((d) => (d.left + d.right) / 2);
      assert.ok(centres.length >= 5, 'the marks are drawn');
      centres.forEach((c, i) => assert.ok(Math.abs(c - centres[0]) <= 0.5, `mark ${i} (${m.marks[i].kind}) centre ${c} against ${centres[0]}`));
      const sizes = new Set(m.marks.filter((d) => d.state !== 'running').map((d) => Math.round(d.width)));
      assert.equal(sizes.size, 1, `the finished marks share one size: ${[...sizes]}`);
      assert.ok(m.centres.length >= 5);
      for (const c of m.centres) assert.ok(Math.abs(c.dot - c.text) <= 2, `${c.kind}: the mark centre ${c.dot} against the text centre ${c.text}`);
    } finally {
      await page.close();
    }
  });
}

test('design review: the rows at 320, 400 and 600 px are written to FAMILIAR_SHOT_DIR', { skip: skip || (SHOTS ? false : 'set FAMILIAR_SHOT_DIR to write the screenshots') }, async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const width of WIDTHS) {
    const page = await open(width);
    try {
      const shot = await page.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(SHOTS, `toolrows-${width}.png`), Buffer.from(shot.data, 'base64'));
      await page.evaluate("document.getElementById('tx-scroller').scrollTop = 1e6, true");
      await page.frames();
      const end = await page.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(SHOTS, `toolrows-${width}-end.png`), Buffer.from(end.data, 'base64'));
      fs.writeFileSync(path.join(SHOTS, `toolrows-${width}.json`), `${JSON.stringify(await page.evaluate(MEASURE), null, 1)}\n`);
    } finally {
      await page.close();
    }
  }
});

/** For every row with a chevron: the right edge of its last visible text and the left edge of the chevron glyph. */
const CHEVRONS = `(() => [...document.querySelectorAll('.row-line')].filter((l) => l.querySelector('.chev') && !l.querySelector('.chev.ghost')).map((l) => {
  const chev = l.querySelector('.chev');
  const glyph = chev.querySelector('svg').getBoundingClientRect();
  const parts = [...l.children].flatMap((c) => (c.matches('.ui-hit') ? [...c.children] : [c]));
  const texts = parts.filter((c) => c !== chev && !c.matches('.dot, .icon-button') && c.getBoundingClientRect().width > 0);
  const last = texts[texts.length - 1].getBoundingClientRect();
  const full = l.getBoundingClientRect();
  return { kind: l.parentElement.dataset.kind, last: last.right, glyph: glyph.left + (glyph.width - 12) / 2, glyphRight: glyph.left + (glyph.width + 12) / 2, rowRight: full.right, rowLeft: full.left, cut: parts.some((c) => c.scrollWidth > c.clientWidth + 1 || c.matches('.link-button')), meta: Boolean(l.querySelector('.meta:not(:empty)')), text: l.textContent.trim().slice(0, 30) };
}))()`;

for (const width of WIDTHS) {
  test(`tool rows at ${width} px: the chevron follows the last text, 10 px after the text (6 after the meta) of a short row and at the row end after a full one`, { skip }, async () => {
    const page = await open(width);
    try {
      const rows = await page.evaluate(CHEVRONS);
      const short = rows.filter((r) => !r.cut);
      const full = rows.filter((r) => r.cut);
      assert.ok(short.length >= 2, `short rows are drawn (${rows.length} rows)`);
      assert.ok(full.length >= 1, 'a row that fills the width is drawn');
      for (const r of short) assert.ok(Math.abs(r.glyph - r.last - (r.meta ? 6 : 10)) <= 2, `${r.kind} "${r.text}": the chevron starts ${r.glyph - r.last} after the text, not ${r.meta ? 6 : 10}`);
      for (const r of full) {
        assert.ok(r.glyph - r.last >= 3 && r.glyph - r.last <= 16, `${r.kind} "${r.text}": the chevron starts ${r.glyph - r.last} after the last text`);
        assert.ok(r.glyphRight <= r.rowRight + 2.5, `${r.kind}: the chevron ends past the row end`);
      }
    } finally {
      await page.close();
    }
  });
}

const COLOURS = `(() => {
  const cs = (e, p) => (e ? getComputedStyle(e)[p] : null);
  const q = (s) => document.querySelector(s);
  const rows = [...document.querySelectorAll('.row')];
  const badge = q('.badge.blocked');
  const rowEnd = (e) => e.closest('.row-line').getBoundingClientRect().right;
  const box = (e) => e.getBoundingClientRect();
  const gaps = [...document.querySelectorAll('.badge.blocked')].map((b) => ({ kind: b.closest('.row').dataset.kind, gap: rowEnd(b) - box(b).right }));
  const add = q('.block.diff[data-file$=".js"] .diff-row.add code');
  const del = q('.diff-row.del .mk');
  return {
    gaps,
    badge: badge ? { w: box(badge).width, h: box(badge).height, bg: cs(badge, 'backgroundColor'), ink: cs(badge, 'color'), size: cs(badge, 'fontSize'), gap: rowEnd(badge) - box(badge).right, dot: cs(badge.closest('.row').querySelector('.dot'), 'backgroundColor') } : null,
    head: (() => { const h = [...document.querySelectorAll('.group-head')].find((x) => x.querySelector('.blocked-count')); return h ? { mark: cs(h.querySelector('.mark'), 'backgroundColor'), count: cs(h.querySelector('.blocked-count'), 'color') } : null; })(),
    card: { cmd: cs(q('.block.cmd'), 'backgroundColor'), edge: cs(q('.block.cmd'), 'borderTopColor'), hook: cs(q('.hook'), 'backgroundColor'), diff: cs(q('.block.diff'), 'backgroundColor'), diffEdge: cs(q('.block.diff'), 'borderTopColor') },
    diff: { add: cs(q('.diff-row.add'), 'backgroundColor'), del: cs(q('.diff-row.del'), 'backgroundColor'), word: cs(q('.diff-row.add .word'), 'backgroundColor'), ln: cs(q('.diff-row .ln'), 'color'), mk: cs(del, 'color'), keyword: Boolean(add && add.querySelector('.hljs-keyword, .hljs-string, .hljs-number')), words: document.querySelectorAll('.diff-row .word').length },
    agents: rows.filter((r) => r.dataset.kind === 'agent' && r.dataset.state !== 'running').map((r) => { const c = r.querySelector('.chev'); const t = r.querySelector('.tally'); return { ghost: c.classList.contains('ghost'), op: cs(c, 'opacity'), tally: t ? { text: t.textContent, gap: rowEnd(t) - box(t).right, ink: cs(t, 'color'), size: cs(t, 'fontSize') } : null }; }),
  };
})()`;

async function openBlocked(width) {
  const page = await open(width);
  await page.waitFor("document.querySelector('.diff-row.add .hljs-keyword, .diff-row.add .hljs-number, .diff-row.add .hljs-string')", { what: 'the syntax colours of the diff', ms: 8000 });
  return page;
}

for (const width of WIDTHS) {
  test(`tool rows at ${width} px: the blocked pill, the cards, the diff and the agent meta carry the measured colours`, { skip }, async () => {
    const page = await openBlocked(width);
    try {
      const m = await page.evaluate(COLOURS);
      assert.ok(m.badge, 'a blocked row is drawn');
      assert.equal(Math.round(m.badge.w), 58);
      assert.equal(m.badge.h, 15.5);
      assert.equal(m.badge.size, '12px');
      assert.equal(m.badge.bg, 'rgb(53, 43, 29)');
      assert.equal(m.badge.ink, 'rgb(225, 192, 141)');
      assert.equal(m.badge.dot, 'rgb(225, 192, 141)');
      assert.ok(Math.abs(m.badge.gap) <= 0.5, `the pill ends ${m.badge.gap} from the row end`);
      assert.ok(m.gaps.some((g) => g.kind === 'edit') && m.gaps.length >= 2, 'a blocked Edit row and a blocked Bash row are drawn');
      for (const g of m.gaps) assert.ok(Math.abs(g.gap) <= 0.5, `the ${g.kind} row's pill ends ${g.gap} from the row end`);
      assert.ok(m.head, 'the group header counts the blocked call');
      assert.equal(m.head.count, 'rgb(225, 192, 141)');
      // docs/ui-standard.md section 7: a tool body is a code box, with the fill and the edge of a fenced block (textCodeBlock, widget border).
      assert.equal(m.card.cmd, 'rgb(43, 43, 43)');
      assert.equal(m.card.edge, 'rgb(69, 69, 69)');
      assert.equal(m.card.hook, 'rgb(40, 41, 42)');
      assert.equal(m.card.diff, 'rgb(43, 43, 43)');
      assert.equal(m.card.diffEdge, 'rgb(69, 69, 69)');
      assert.equal(m.diff.add, 'rgb(34, 54, 43)');
      assert.equal(m.diff.del, 'rgb(57, 40, 39)');
      assert.equal(m.diff.word, 'rgb(43, 89, 61)');
      assert.equal(m.diff.ln, 'rgb(152, 152, 153)');
      assert.equal(m.diff.mk, 'rgb(231, 163, 162)');
      assert.ok(m.diff.keyword, 'the added code keeps its syntax colours');
      assert.ok(m.diff.words >= 1, 'the changed words keep their highlight over the syntax colours');
      const agent = m.agents.find((a) => a.tally);
      assert.ok(agent, 'an agent row carries its tally');
      for (const a of m.agents) assert.ok(a.ghost && a.op === '0', 'an agent row shows no chevron at rest');
      assert.equal(agent.tally.text, '12.4k tokens \u00b7 3 tools \u00b7 42s');
      assert.ok(Math.abs(agent.tally.gap) <= 0.5, `the tally ends ${agent.tally.gap} from the row end`);
      assert.equal(agent.tally.ink, 'rgb(152, 152, 153)');
      assert.equal(agent.tally.size, '12px');
    } finally {
      await page.close();
    }
  });
}

test('a group of thoughts only rests as a thinking row: grey dot, muted text, no chevron', { skip }, async () => {
  const t = new Transcript({ start: Date.now() - 600000 });
  t.user('Think about it.');
  t.thinking('Weigh the options for the retry policy.');
  t.text('Done thinking.');
  const page = await open(400, t.text_(), { expand: false });
  try {
    const m = await page.evaluate(`(() => {
      const h = document.querySelector('.group-head.think-only');
      if (!h) return null;
      const cs = (e) => getComputedStyle(e);
      return { mark: cs(h.querySelector('.mark')).backgroundColor, ink: cs(h.querySelector('.sentence')).color, chev: cs(h.querySelector('.group-chev')).display, text: h.textContent.trim() };
    })()`);
    assert.ok(m, 'the thinking group is drawn');
    assert.equal(m.mark, 'rgb(104, 104, 105)');
    assert.equal(m.ink, 'rgb(152, 152, 153)');
    assert.equal(m.chev, 'none');
  } finally {
    await page.close();
  }
});

test('a finished group with a blocked call leads with the amber mark and its count', { skip }, async () => {
  const t = new Transcript({ start: Date.now() - 600000 });
  t.user('Clean up.');
  const blocked = t.tool('Bash', { command: 'rm -rf build', description: 'Clean the build folder' });
  t.result(blocked.id, 'PreToolUse:Bash hook error: Commands that delete files need a ticket id.', { isError: true });
  t.text('It was blocked.');
  const page = await open(400, t.text_(), { expand: false });
  try {
    const m = await page.evaluate(`(() => {
      const h = [...document.querySelectorAll('.group-head')].find((x) => x.querySelector('.blocked-count'));
      return h ? { mark: getComputedStyle(h.querySelector('.mark')).backgroundColor, count: getComputedStyle(h.querySelector('.blocked-count')).color, text: h.textContent } : null;
    })()`);
    assert.ok(m, 'the header counts the blocked call');
    assert.equal(m.mark, 'rgb(225, 192, 141)');
    assert.equal(m.count, 'rgb(225, 192, 141)');
    assert.match(m.text, /\S · 1 blocked/);
  } finally {
    await page.close();
  }
});
