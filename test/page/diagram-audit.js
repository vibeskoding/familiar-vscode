'use strict';
// Draw diagram sources the way the chat page does (the built drawer, the panel's policy and tokens, the theme's variables), then measure
// each drawing in a plain page: the contrast of every text with what is painted behind it, the markers of numbered messages, and what
// covers a text.
const path = require('path');
const esbuild = require('esbuild');
const browser = require('./browser');
const { THEMES } = require('../webview/diagram-themes');

const ENTRY = `
  const { createDrawer } = require('./src/webview/renderers/mermaid/view');
  const { loadScript } = require('./src/webview/assets');
  const nonce = document.querySelector('script[nonce]').nonce;
  const draw = createDrawer({ load: () => loadScript(window.__assets + '/mermaid.js', nonce) });
  window.__draw = (source) => draw(source, 700).then((url) => ({ url }), (e) => ({ error: String(e.message).split('\\\\n')[0] }));
  window.__box = () => getComputedStyle(document.body).getPropertyValue('--familiar-dg-bg').trim();
`;

/** Runs in the plain page: `audit(url, boxColour)`. */
const AUDIT = `
window.__audit = (url, box) => {
  document.body.style.cssText = 'margin:0;background:' + box;
  const host = document.createElement('div');
  host.innerHTML = decodeURIComponent(url.slice(url.indexOf(',') + 1));
  document.body.replaceChildren(host);
  const svg = host.querySelector('svg');
  const box0 = svg.viewBox && svg.viewBox.baseVal && svg.viewBox.baseVal.width ? svg.viewBox.baseVal : svg.getBoundingClientRect();
  const view = { width: box0.width, height: box0.height };
  svg.style.cssText = 'max-width:none;width:' + view.width + 'px;height:' + view.height + 'px';
  svg.setAttribute('width', view.width);
  svg.setAttribute('height', view.height);
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (value) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = 'rgba(0,0,0,0)';
    ctx.fillStyle = value;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
  const lum = (c) => [0, 1, 2].map((i) => { const v = c[i] / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  const opacityOf = (el) => { let o = 1; for (let e = el; e && e !== host; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity); return o; };
  const paint = (el) => {
    const cs = getComputedStyle(el);
    const inSvg = el instanceof SVGElement;
    const value = inSvg ? cs.fill : cs.backgroundColor;
    if (!value || value === 'none' || value.startsWith('url(')) return undefined;
    const c = rgba(value);
    c[3] *= opacityOf(el) * (inSvg ? parseFloat(cs.fillOpacity) : 1);
    return c;
  };
  const texts = [...svg.querySelectorAll('text, foreignObject div')].filter((el) => {
    if (el.closest('defs, marker, symbol') || !el.textContent.trim()) return false;
    if (el.tagName === 'text') return true;
    return [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  });
  const faint = [];
  for (const el of texts) {
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const painted = el.tagName === 'text' ? [el, ...el.querySelectorAll('tspan')].reverse().find((t) => t.textContent.trim()) : el;
    const cs = getComputedStyle(painted);
    const ink = rgba(el.tagName === 'text' ? cs.fill : cs.color);
    ink[3] *= opacityOf(painted) * (el.tagName === 'text' ? parseFloat(cs.fillOpacity) : 1);
    // Everything under the middle of the text, topmost first; the sequence number's circle is a marker, which no hit test finds.
    const all = document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    const at = all.findIndex((e) => e === el || el.contains(e));
    const shape = (e) => e !== el && !el.contains(e) && !e.contains(el) && !['text', 'tspan', 'line'].includes(e.tagName) && host.contains(e);
    let back = rgba(box);
    for (const e of all.slice(at + 1).filter(shape).reverse()) { const c = paint(e); if (c) back = over(c, back); }
    // What is painted over a text dims the text and its backdrop alike.
    let front = ink;
    for (const e of all.slice(0, Math.max(at, 0)).filter(shape).reverse()) {
      const c = paint(e);
      if (!c) continue;
      back = over(c, back);
      front = [...over(c, over(front, back)), 1];
    }
    if (el.classList.contains('sequenceNumber')) {
      const circle = svg.querySelector('[id$="-sequencenumber"] circle');
      back = over(paint(circle), back);
    }
    const size = parseFloat(cs.fontSize);
    const need = size >= 24 || (size >= 18.66 && parseInt(cs.fontWeight, 10) >= 700) ? 3 : 4.5;
    const got = ratio(over(front, back), back);
    if (got < need) faint.push({ text: el.textContent.trim().slice(0, 30), ratio: Math.round(got * 10) / 10, on: back.map(Math.round).join(','), ink: ink.slice(0, 3).join(',') });
  }
  // Numbered messages: the circle stands out from the box and leaves every text readable.
  const numbers = [...svg.querySelectorAll('line[marker-start$="-sequencenumber)"]')];
  const circle = svg.querySelector('[id$="-sequencenumber"] circle');
  const covered = [];
  let markContrast;
  if (numbers.length) {
    markContrast = ratio(over(paint(circle), rgba(box)), rgba(box));
    const radius = Number(circle.getAttribute('r')) * parseFloat(getComputedStyle(numbers[0]).strokeWidth);
    const labels = [...svg.querySelectorAll('text:not(.sequenceNumber)')];
    for (const line of numbers) {
      const x = line.x1.baseVal.value;
      const y = line.y1.baseVal.value;
      for (const label of labels) {
        const b = label.getBBox();
        const dx = Math.max(b.x - x, 0, x - b.x - b.width);
        const dy = Math.max(b.y + 1 - y, 0, y - b.y - b.height + 1);
        if (b.width && dx * dx + dy * dy < (radius - 0.5) ** 2) covered.push(label.textContent.trim().slice(0, 30));
      }
    }
  }
  return { faint, numbers: numbers.length, markContrast, covered, width: view.width, height: view.height, texts: texts.length };
};
`;

/** Draw every `[name, source]` of `samples` in theme `name`; calls `each(name, result, plainPage)` with the audit of each drawing. */
async function auditTheme(chrome, server, theme, samples, each) {
  const { classes, variables } = THEMES[theme];
  const root = path.resolve(__dirname, '..', '..');
  const script = esbuild.buildSync({ stdin: { contents: ENTRY, resolveDir: root, sourcefile: 'audit.js' }, bundle: true, format: 'iife', write: false, logLevel: 'error' }).outputFiles[0].text;
  const page = await browser.openPage(chrome, server, { width: 900, height: 700, theme: classes[0] });
  const plain = await browser.openPage(chrome, server, { width: 1600, height: 1200, theme: classes[0] });
  try {
    await browser.load(page);
    await page.evaluate(`document.body.classList.add(...${JSON.stringify(classes)}); window.__assets = ${JSON.stringify(`${server.origin}/dist/webview`)};
      for (const [k, v] of Object.entries(${JSON.stringify(variables)})) document.documentElement.style.setProperty('--vscode-' + k, v); true`);
    await page.evaluate(`${script}; true`);
    await plain.send('Page.navigate', { url: `${server.origin}/nothing` });
    await plain.waitFor('document.body', { what: 'the plain page' });
    await plain.evaluate(`${AUDIT}; true`);
    const box = await page.evaluate('window.__box()');
    for (const [name, source] of samples) {
      const drawn = await page.evaluate(`window.__draw(${JSON.stringify(source)})`);
      const result = drawn.error ? drawn : await plain.evaluate(`window.__audit(${JSON.stringify(drawn.url)}, ${JSON.stringify(box)})`);
      await each(name, result, plain);
    }
  } finally {
    await page.close();
    await plain.close();
  }
}

module.exports = { auditTheme, THEMES };
