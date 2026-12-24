'use strict';
// TEMPORARY (branch fix/ci-mac): measurements on the hosted macOS runner; removed before review.
const cp = require('child_process');
const realSpawn = cp.spawn;
let gpu = false;
cp.spawn = (file, args, options) => realSpawn(file, gpu && Array.isArray(args) ? args.filter((a) => a !== '--disable-gpu') : args, options);
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Transcript } = require('../test/core/transcript-fixture');
const { tempDir, cleanup } = require('../test/core/helpers');
const browser = require('../test/page/browser');
const { StandIn } = require('../test/page/stand-in');
const { writeSynthetic } = require('../test/page/synthetic');
const { decodePng, inkHeight } = require('../test/page/png');
const { run } = require('./bench/scroll');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (tag, value) => console.log(`DIAG ${tag} ${JSON.stringify(value)}`);

async function openWith(chrome, server, transcript, view, before) {
  const file = path.join(tempDir('diag-'), 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const stand = new StandIn({ file, cwd: '/w/repo' });
  const page = await browser.openPage(chrome, server, view);
  page.onMessage = stand.attach(page);
  if (before) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: before });
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0");
  await page.frames();
  return { page, stand };
}

async function glyph(chrome, server) {
  const t = new Transcript();
  t.user('x');
  t.text('Prose with `inline code` in it.\n\n```js\nconst a = 1;\n```\n');
  for (const dpr of [1, 2]) {
    const { page } = await openWith(chrome, server, t, { width: 1000, height: 700, dpr });
    await sleep(300);
    await page.send('DOM.enable');
    await page.send('CSS.enable');
    const { root } = await page.send('DOM.getDocument', { depth: -1 });
    for (const selector of ['.md p', '.md p code.inline', 'figure.code code']) {
      const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector });
      const { fonts } = await page.send('CSS.getPlatformFontsForNode', { nodeId });
      const m = await page.evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)}); const s = getComputedStyle(el); const size = parseFloat(s.fontSize);
        const c = document.createElement('canvas'); c.width = 900; c.height = 900; const ctx = c.getContext('2d', { willReadFrequently: true });
        const measure = (px) => { ctx.font = px + 'px ' + s.fontFamily; const b = ctx.measureText('x'); return [b.actualBoundingBoxAscent, b.actualBoundingBoxDescent]; };
        const rows = (px) => { ctx.clearRect(0, 0, 900, 900); ctx.font = px + 'px ' + s.fontFamily; ctx.textBaseline = 'alphabetic'; const base = Math.round(px * 2 * ${dpr}) / ${dpr}; const dev = Math.round(px * ${dpr} * 10) / 10; ctx.font = dev + 'px ' + s.fontFamily; ctx.fillText('x', dev, dev * 2);
          const d = ctx.getImageData(0, 0, 900, 900).data; const strongest = []; for (let y = 0; y < Math.ceil(dev * 3); y++) { let a = 0; for (let x = 0; x < Math.ceil(dev * 3); x++) a = Math.max(a, d[(y * 900 + x) * 4 + 3]); if (a) strongest.push(a); }
          return { dev, alphas: strongest, over128: strongest.filter((a) => a >= 128).length, coverage: strongest.reduce((n, a) => n + a, 0) / 255 }; };
        return { size, family: s.fontFamily, atSize: measure(size), at200: measure(200), canvas: rows(size) };
      })()`);
      say(`glyph dpr${dpr} ${selector}`, { fonts: fonts.map((f) => f.familyName), ...m });
    }
    // The DOM's own rasteriser: one x per surface on white, read from a screenshot.
    const boxes = await page.evaluate(`(() => { const out = []; let k = 0; for (const sel of ['.md p', '.md p code.inline', 'figure.code code']) { const s = getComputedStyle(document.querySelector(sel));
      for (let n = 0; n < 4; n++) { const d = document.createElement('div'); d.style.cssText = 'position:fixed;z-index:999999;background:#fff;color:#000;width:30px;height:40px;line-height:40px;text-align:center;left:' + (10 + n * 34) + 'px;top:' + (10 + k * 44 + n * 0.25) + 'px';
        const x = document.createElement('span'); x.textContent = 'x'; x.style.fontFamily = s.fontFamily; x.style.fontSize = s.fontSize; d.append(x); document.body.append(d); out.push({ sel, x: 10 + n * 34, y: 11 + k * 44, w: 28, h: 37 }); } k++; } return out; })()`);
    await page.frames();
    const shot = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 200, height: 160, scale: 1 }, captureBeyondViewport: false });
    const img = decodePng(Buffer.from(shot.data, 'base64'));
    const by = {};
    for (const b of boxes) (by[b.sel] ||= []).push(inkHeight(img, { x: b.x * dpr, y: b.y * dpr, w: b.w * dpr, h: b.h * dpr }) / dpr);
    say(`glyph dom dpr${dpr} png${img.width}`, by);
    await page.evaluate("document.querySelectorAll('body > div[style*=\"999999\"]').forEach((d) => d.remove()), true");
    const sizes = [11.55, 11.8, 12.05, 12.3];
    const at = await page.evaluate(`(() => { const s = getComputedStyle(document.querySelector('.md p code.inline')); const fam = s.fontFamily; return ${JSON.stringify(sizes)}.map((size, n) => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;z-index:999999;background:#fff;color:#000;width:30px;height:40px;line-height:40px;text-align:center;top:10px;left:' + (10 + n * 34) + 'px'; const x = document.createElement('span'); x.textContent = 'x'; x.style.fontFamily = fam; x.style.fontSize = size + 'px'; d.append(x); document.body.append(d); return { size, x: 10 + n * 34 }; }); })()`);
    await page.frames();
    const again = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 200, height: 60, scale: 1 }, captureBeyondViewport: false });
    const picture = decodePng(Buffer.from(again.data, 'base64'));
    say(`glyph candidates dpr${dpr}`, at.map((b) => [b.size, inkHeight(picture, { x: b.x * dpr, y: 11 * dpr, w: 28 * dpr, h: 37 * dpr }) / dpr]));
    say(`glyph page dpr${dpr}`, await page.evaluate("[document.documentElement.style.getPropertyValue('--familiar-tx-inline-code-size'), document.documentElement.style.getPropertyValue('--familiar-tx-code-size')]"));
    await page.close();
  }
}

const SPY = `
  window.__log = [];
  const note = (e) => { if (window.__log.length < 4000) window.__log.push([Math.round(performance.now()), ...e]); };
  const d = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
  Object.defineProperty(Element.prototype, 'scrollTop', { configurable: true, get() { return d.get.call(this); }, set(v) {
    if (this.id === 'tx-scroller') note(['set', Math.round(v), Math.round(d.get.call(this)), this.scrollHeight, (new Error().stack || '').split('\\n').slice(2, 6).map((l) => l.trim().replace(/https?:\\/\\/[^/]+\\//, '')).join(' < ')]);
    d.set.call(this, v); } });
  document.addEventListener('scroll', (e) => { if (e.target.id === 'tx-scroller') note(['scroll', Math.round(e.target.scrollTop), e.target.scrollHeight]); }, true);
  window.addEventListener('message', (e) => note(['msg', e.data && e.data.type]));
  window.addEventListener('familiar:layout', () => note(['layout']));
`;

async function scroll(chrome, server) {
  const t = new Transcript();
  for (let i = 0; i < 300; i += 1) {
    t.user(`Question number ${i}`);
    t.text(`Answer ${i}\n\n${'A line of the answer that is long enough to wrap in a narrow panel. '.repeat(1 + (i % 7))}\n\n- item one\n- item two`);
  }
  let raced = 0;
  for (let k = 0; k < 40; k += 1) {
    const { page, stand } = await openWith(chrome, server, t, { width: 1000, height: 700 }, SPY);
    await page.evaluate("(() => { window.__log.push([Math.round(performance.now()), 'TEST-SCROLL']); const s = document.getElementById('tx-scroller'); s.scrollTop = s.scrollHeight * 0.4; return true; })()");
    await sleep(700);
    await page.frames();
    await stand.idle();
    const ok = Boolean(stand.scroll && stand.scroll.stick === false && stand.scroll.anchor > 50);
    const log = await page.evaluate('window.__log');
    const at = log.findIndex((e) => e[1] === 'TEST-SCROLL');
    const event = log.findIndex((e, n) => n > at && e[1] === 'scroll');
    const between = log.slice(at + 1, event < 0 ? at + 20 : event).filter((e, n) => n > 0);
    if (between.length) raced += 1;
    if (!ok || between.length) say(`scroll run${k}`, { ok, scroll: stand.scroll, between: between.slice(0, 12), after: ok ? undefined : log.slice(at, at + 30) });
    await page.close();
  }
  say('scroll raced runs of 40', raced);
}

async function traceOf(chrome, fn) {
  const events = [];
  let on = true;
  chrome.cdp.on('Tracing.dataCollected', (p) => { if (on) events.push(...p.value); });
  await chrome.cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink.user_timing', 'v8', 'toplevel', '__metadata'] } });
  await fn();
  const done = new Promise((resolve) => chrome.cdp.on('Tracing.tracingComplete', resolve));
  await chrome.cdp.send('Tracing.end');
  await done;
  on = false;
  return events;
}

/** The main-thread tasks over 40 ms, with the events inside each that took 3 ms or more. */
function longOf(events) {
  const main = new Set(events.filter((e) => e.name === 'thread_name' && e.args && e.args.name === 'CrRendererMain').map((e) => `${e.pid}/${e.tid}`));
  const tasks = events.filter((e) => e.ph === 'X' && e.name === 'RunTask' && e.dur > 40000 && main.has(`${e.pid}/${e.tid}`));
  return tasks.map((task) => ({
    ms: task.dur / 1000,
    cpu: task.tdur === undefined ? undefined : task.tdur / 1000,
    inside: events.filter((e) => e.ph === 'X' && e !== task && e.pid === task.pid && e.tid === task.tid && e.ts >= task.ts && e.ts + e.dur <= task.ts + task.dur && e.dur >= 3000)
      .sort((a, b) => b.dur - a.dur).slice(0, 14).map((e) => `${e.name}${e.args && e.args.data && e.args.data.url ? ` ${e.args.data.url.split("/").pop()}` : ""} ${(e.dur / 1000).toFixed(1)}/${e.tdur === undefined ? '?' : (e.tdur / 1000).toFixed(1)} +${((e.ts - task.ts) / 1000).toFixed(0)}${e.args && e.args.data && e.args.data.functionName ? ` ${e.args.data.functionName}` : ''}`),
  }));
}

async function budgets(chrome, server) {
  const file = path.join(tempDir('diag-budget-'), 's.jsonl');
  writeSynthetic(file, { records: 10000 });
  for (let round = 0; round < 3; round += 1) {
    const copy = path.join(tempDir('diag-budget-'), 's.jsonl');
    fs.copyFileSync(file, copy);
    const stand = new StandIn({ file: copy, cwd: '/w/repo' });
    const page = await browser.openPage(chrome, server, { width: 1000, height: 800 });
    page.onMessage = stand.attach(page);
    const phases = {};
    const collect = async (name) => { phases[name] = (await page.evaluate('window.__long.splice(0)')).map(Math.round); };
    const events = await traceOf(chrome, async () => {
      await page.send('Page.navigate', { url: `${server.origin}/` });
      while (!stand.session.size) await sleep(2);
      await page.waitFor("(() => { const s = document.getElementById('tx-scroller'); const r = [...document.querySelectorAll('#tx-rows > .tx-item')]; return r.length && r.slice(-3).every((x) => x.dataset.filled) && s.scrollHeight - s.scrollTop - s.clientHeight <= 8; })()", { ms: 30000 });
      await page.frames();
      await collect('open');
      for (let k = 80; k >= 0; k -= 1) {
        await page.evaluate(`(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = Math.floor((s.scrollHeight - s.clientHeight) * ${k / 80}); return true; })()`);
        await page.waitFor("[...document.querySelectorAll('#tx-rows > .tx-item')].every((e) => e.dataset.filled)", { ms: 15000 });
      }
      await collect('scroll');
      await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = s.scrollHeight; return true; })()");
      await sleep(500);
      await collect('toEnd');
      const tail = new Transcript({ start: Date.parse('2026-12-03T00:00:00Z') });
      tail.leaf = stand.session.index.uuid[stand.session.index.chain[stand.session.index.chain.length - 1]];
      for (let k = 0; k < 150; k += 1) {
        tail.lines = [];
        tail.user(`Live question ${k}`);
        tail.text(`Live answer ${k}: ${'words '.repeat(20 + (k % 30))}`);
        fs.appendFileSync(copy, tail.text_());
        await stand.grew();
        await sleep(25);
      }
      await page.frames();
      await stand.idle();
      await collect('append');
    });
    say(`budgets round${round}`, { phases, long: longOf(events) });
    await page.close();
  }
}

async function baseline(chrome, server, label) {
  const page = await browser.openPage(chrome, server, { width: 1000, height: 800 });
  await page.send('Page.navigate', { url: `${server.origin}/empty` });
  await sleep(300);
  await page.evaluate(`(() => { document.body.innerHTML = Array.from({ length: 3000 }, (_, i) => '<p style="font:14px Arial">Line ' + i + ' of a plain page with nothing but text on it, to be scrolled by the wheel</p>').join(''); window.__f = []; let last = performance.now(); const tick = (t) => { window.__f.push(t - last); last = t; if (window.__f.length < 1000) requestAnimationFrame(tick); }; requestAnimationFrame(tick); return true; })()`);
  await sleep(1500);
  const idle = await page.evaluate('window.__f.splice(0).slice(2)');
  for (let k = 0; k < 150; k += 1) {
    await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 500, y: 400, deltaX: 0, deltaY: 120 });
    await sleep(16);
  }
  const moving = await page.evaluate('window.__f.slice(1)');
  const q = (a) => { const s = [...a].sort((x, y) => x - y); return { n: s.length, p50: Math.round(s[s.length >> 1] * 10) / 10, p95: Math.round(s[Math.floor(s.length * 0.95)] * 10) / 10 }; };
  say(`baseline ${label}`, { idle: q(idle), wheel: q(moving) });
  await page.close();
}

(async () => {
  browser.ensureBuilt();
  say('machine', { cores: os.cpus().length, cpu: os.cpus()[0].model, memGb: Math.round(os.totalmem() / 2 ** 30), platform: process.platform, release: os.release() });
  const exe = browser.findBrowser();
  const server = await browser.startServer();
  const steps = (process.env.DIAG_STEPS || 'glyph,scroll,budgets,frames').split(',');
  for (const flag of process.env.DIAG_STEPS === 'budgets' ? [false] : [false, true]) {
    gpu = flag;
    const chrome = await browser.launchBrowser(exe, { ttlMs: 900000 });
    const label = flag ? 'gpu-default' : 'disable-gpu';
    try {
      const info = await chrome.cdp.send('SystemInfo.getInfo');
      say(`gpu ${label}`, { devices: info.gpu.devices.map((d) => d.deviceString), features: info.gpu.featureStatus, version: (await chrome.cdp.send('Browser.getVersion')).product });
      if (steps.includes('frames')) for (let k = 0; k < 3; k += 1) await baseline(chrome, server, `${label} ${k}`);
      if (!flag) {
        if (steps.includes('glyph')) await glyph(chrome, server);
        if (steps.includes('scroll')) await scroll(chrome, server);
        if (steps.includes('budgets')) await budgets(chrome, server);
      }
    } finally {
      await chrome.close();
    }
    if (steps.includes('frames')) {
      const out = await run({ records: 6000 });
      say(`bench ${label}`, out.results.map((r) => ({ name: r.name, load1: r.load1, frame: r.frame, longTasks: r.longTasks, layoutMs: r.layoutMs, recalcMs: r.recalcMs, scriptMs: r.scriptMs, taskMs: r.taskMs })));
    }
  }
  await server.close();
  cleanup();
})().catch((err) => { console.error(err); process.exitCode = 1; });
