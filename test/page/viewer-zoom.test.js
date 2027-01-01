'use strict';
// Zoom in the viewer tabs, measured in pixels: what is on the screen is whole and sharp at fit, in between and at the largest zoom, at
// each corner of the drawing and in its middle. Pictures have a known pattern of coloured cells; a diagram is compared with the same
// SVG drawn again with only the visible part as its viewBox.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');
const { decodePng } = require('./png');
const { startViewers, openViewer } = require('./viewer-server');
const { paintedPng } = require('../support/png');
const drawio = require('../webview/renderers/drawio/sample');
const excalidraw = require('../webview/renderers/excalidraw/sample');
const { SAMPLES } = require('./diagram-samples');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await startViewers();
  chrome = await browser.launchBrowser(executable);
});
test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
});

const colorOf = (i, j) => [40 + ((i * 53 + j * 97) % 200), 40 + ((i * 131 + j * 29) % 200), 40 + ((i * 17 + j * 71) % 200)];
const picture = (w, h, cell) => `data:image/png;base64,${paintedPng(w, h, (x, y) => colorOf(Math.floor(x / cell), Math.floor(y / cell))).toString('base64')}`;
function patternSvg(w, h, cell) {
  let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`;
  for (let j = 0; j * cell < h; j += 1) for (let i = 0; i * cell < w; i += 1) out += `<rect x="${i * cell}" y="${j * cell}" width="${cell}" height="${cell}" fill="rgb(${colorOf(i, j)})"/>`;
  return `${out}</svg>`;
}

const CORNERS = [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]];
const GRID = 24;
/** Levels (percent) the zoom is stepped to; the last one is the largest. */
const LEVELS = [200, 800, 3200];

const levelOf = (page) => page.evaluate("Number.parseInt(document.querySelector('.dgv-level').textContent, 10)");
const zoomTo = (page, percent) => page.evaluate(`(() => {
  const stage = document.querySelector('.dgv-stage');
  const level = () => Number.parseInt(document.querySelector('.dgv-level').textContent, 10);
  for (let i = 0; i < 40 && level() < ${percent}; i += 1) stage.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true }));
  return true;
})()`).then(() => page.frames());
const scrollTo = (page, fx, fy) => page.evaluate(`(() => {
  const s = document.querySelector('.dgv-stage');
  s.scrollLeft = ${fx} * (s.scrollWidth - s.clientWidth);
  s.scrollTop = ${fy} * (s.scrollHeight - s.clientHeight);
  return true;
})()`).then(() => page.frames());

/** The visible part of the stage and where the picture lies. */
const geometry = (page) => page.evaluate(`(() => {
  const s = document.querySelector('.dgv-stage');
  const i = s.querySelector('img');
  const a = s.getBoundingClientRect();
  const b = i.getBoundingClientRect();
  return { sx: Math.round(a.left + s.clientLeft), sy: Math.round(a.top + s.clientTop), cw: s.clientWidth, ch: s.clientHeight,
    ix: b.left, iy: b.top, iw: b.width, ih: b.height, nw: Number(i.getAttribute('width')) || i.naturalWidth, src: i.src, bg: getComputedStyle(s).backgroundColor };
})()`);
const screen = async (page) => decodePng(Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
const rgbAt = (image, x, y) => {
  const at = (y * image.width + x) * image.channels;
  return [image.data[at], image.data[at + 1], image.data[at + 2]];
};
const distance = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

/** Runs `measure` until it finds nothing wrong (a large picture is rastered after the frame), and returns its last answer. */
async function settledMeasure(measure) {
  const end = Date.now() + 5000;
  for (;;) {
    const found = await measure();
    if (!found.wrong || Date.now() > end) return found;
  }
}

/** Grid points of the visible stage compared with the pattern; a point near a cell edge, where an upscaled picture blends, is left out. */
function patternCheck(page, { w, h, cell, dpr }) {
  return async () => {
    const g = await geometry(page);
    const image = await screen(page);
    const zoom = g.iw / w;
    let seen = 0;
    let wrong = 0;
    for (let a = 0; a <= GRID; a += 1) {
      for (let b = 0; b <= GRID; b += 1) {
        const x = Math.floor((g.sx + 2 + (a / GRID) * (g.cw - 5)) * dpr);
        const y = Math.floor((g.sy + 2 + (b / GRID) * (g.ch - 5)) * dpr);
        const nx = ((x + 0.5) / dpr - g.ix) / zoom;
        const ny = ((y + 0.5) / dpr - g.iy) / zoom;
        if (nx < 1 || ny < 1 || nx > w - 1 || ny > h - 1) continue;
        // One screen pixel from a cell edge must already have the cell's own colour (sharp); a raster adds half a source pixel of blend.
        const margin = 0.6 + 2 / zoom;
        if ([nx % cell, ny % cell].some((v) => v < margin || v > cell - margin)) continue;
        seen += 1;
        if (distance(rgbAt(image, x, y), colorOf(Math.floor(nx / cell), Math.floor(ny / cell))) > 6) wrong += 1;
      }
    }
    return { seen, wrong };
  };
}

const PICTURES = [
  { name: 'a PNG in the image viewer', view: 'image', w: 800, h: 600, cell: 40, show: (c) => ({ type: 'show', n: 1, count: 1, url: picture(c.w, c.h, c.cell) }) },
  { name: 'a large PNG in the image viewer', view: 'image', w: 6000, h: 4000, cell: 250, show: (c) => ({ type: 'show', n: 1, count: 1, url: picture(c.w, c.h, c.cell) }) },
  { name: 'an SVG in the image viewer, at two pixels a point', view: 'image', w: 800, h: 600, cell: 40, dpr: 2, show: (c) => ({ type: 'show', n: 1, count: 1, url: `data:image/svg+xml;base64,${Buffer.from(patternSvg(c.w, c.h, c.cell)).toString('base64')}` }) },
  { name: 'an SVG block in the preview tab', view: 'preview', w: 4000, h: 3000, cell: 100, show: (c) => ({ type: 'show', id: 'a', lang: 'svg', name: '', source: patternSvg(c.w, c.h, c.cell), title: 'SVG' }) },
];

for (const c of PICTURES) {
  test(`zoom is whole and sharp at every corner: ${c.name}`, { skip }, async () => {
    const { page, send } = await openViewer(chrome, server, c.view, { dpr: c.dpr });
    try {
      await send(c.show(c));
      await page.waitFor("document.querySelector('.dgv-stage img') && document.querySelector('.dgv-level').textContent", { what: 'the picture', ms: 30000 });
      for (const level of [0, ...LEVELS]) {
        await zoomTo(page, level);
        for (const [fx, fy] of CORNERS) {
          await scrollTo(page, fx, fy);
          const found = await settledMeasure(patternCheck(page, { ...c, dpr: c.dpr || 1 }));
          assert.ok(found.seen > 100, `${level}% at ${fx},${fy}: only ${found.seen} points measured`);
          assert.equal(found.wrong, 0, `${level}% at ${fx},${fy}: ${found.wrong} of ${found.seen} points are not the picture`);
        }
      }
      assert.equal(await levelOf(page), 3200);
    } finally {
      await page.close();
    }
  });
}

/** The same SVG with only the part on screen as its viewBox, drawn on the stage's colour: what the stage must show. */
async function reference(g) {
  const zoom = g.iw / g.nw;
  const left = Math.max(g.ix, g.sx);
  const top = Math.max(g.iy, g.sy);
  const width = (Math.min(g.ix + g.iw, g.sx + g.cw) - left) / zoom;
  const height = (Math.min(g.iy + g.ih, g.sy + g.ch) - top) / zoom;
  assert.ok(width > 0 && height > 0, 'a part of the drawing is on screen');
  const svg = decodeURIComponent(g.src.slice(g.src.indexOf(',') + 1));
  const root = /<svg[^>]*>/.exec(svg)[0];
  const box = /viewBox="\s*([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([\d.eE]+)/.exec(root).slice(1).map(Number);
  const unit = box[2] / g.nw;
  const part = [box[0] + ((left - g.ix) / zoom) * unit, box[1] + ((top - g.iy) / zoom) * unit, width * unit, height * unit];
  const cut = root.replace(/\s(width|height|style)="[^"]*"/g, '').replace(/viewBox="[^"]*"/, `viewBox="${part.join(' ')}"`).replace('<svg', `<svg width="${width * zoom}" height="${height * zoom}"`);
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace(root, () => cut))}`;
  const page = await browser.openPage(chrome, server, { width: g.cw, height: g.ch });
  try {
    await page.send('Page.navigate', { url: 'about:blank' });
    await page.evaluate(`new Promise((done) => {
      document.body.style.cssText = 'margin:0;overflow:hidden;background:${g.bg}';
      const img = new Image();
      img.style.cssText = 'display:block;margin-left:${left - g.sx}px;margin-top:${top - g.sy}px';
      img.onload = () => done(true);
      img.src = ${JSON.stringify(url)};
      document.body.append(img);
    })`);
    await page.frames();
    return await screen(page);
  } finally {
    await page.close();
  }
}

/** The share of the visible stage that differs from the reference; edges differ a little by their smoothing. */
async function differing(page) {
  const g = await geometry(page);
  const shown = await screen(page);
  const wanted = await reference(g);
  await page.send('Page.bringToFront');
  let total = 0;
  let wrong = 0;
  for (let y = 2; y < g.ch - 2; y += 2) {
    for (let x = 2; x < g.cw - 2; x += 2) {
      total += 1;
      if (distance(rgbAt(shown, g.sx + x, g.sy + y), rgbAt(wanted, x, y)) > 60) wrong += 1;
    }
  }
  return wrong / total;
}

const DIAGRAMS = [
  ['a Mermaid diagram', 'mermaid', SAMPLES.flowchart],
  ['a draw.io drawing with several pages', 'drawio', drawio.PAGES],
  ['an Excalidraw scene', 'excalidraw', excalidraw.SCENE],
];

for (const [name, lang, source] of DIAGRAMS) {
  test(`zoom is whole and sharp at every corner: ${name} in the preview tab`, { skip }, async () => {
    const { page, send } = await openViewer(chrome, server, 'preview', { width: 600, height: 500 });
    try {
      await send({ type: 'show', id: 'a', lang, name: '', source, title: name });
      await page.waitFor("document.querySelector('.dgv-stage img') && document.querySelector('.dgv-level').textContent", { what: 'the drawing', ms: 30000 });
      for (const level of [200, 3200]) {
        await zoomTo(page, level);
        for (const [fx, fy] of CORNERS) {
          await scrollTo(page, fx, fy);
          const share = await differing(page);
          assert.ok(share < 0.015, `${level}% at ${fx},${fy}: ${(share * 100).toFixed(1)}% of the visible part differs`);
        }
      }
    } finally {
      await page.close();
    }
  });
}
