'use strict';
// draw.io diagrams (WP14): our own drawing of the file (general, basic, flowchart, UML, ER and BPMN shapes; no draw.io code or
// stencils are bundled), shown as an image, so nothing of a file runs or loads. A file with several pages has a page picker.
const { isDark } = require('../mermaid/view');
const { naturalSize } = require('../../diagram-zoom');
const { h } = require('../../dom');

const urlOf = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
/** The page each source shows, so a redraw (theme change) keeps it. */
const chosen = new Map();

/** The drawing code (lib.js), loaded on the first diagram only. */
async function library(env) {
  await env.loadAsset('drawio.js');
  if (!globalThis.__familiarDrawio) throw new Error('diagram library missing');
  return globalThis.__familiarDrawio;
}

async function drawUrl(page, env) {
  const { drawPage } = await library(env);
  return urlOf(drawPage(await page.load(), { dark: isDark(document.body) }).svg);
}

/** A guard that tripped, said in the panel's words. */
const explained = (error, env) => (error.code === 'TOO_LARGE' ? new Error(env.t('render.drawio.tooLarge')) : error);

function picture(url, name, env) {
  const img = h('img', { alt: name, draggable: 'false' });
  const set = (next) => {
    const size = naturalSize(next);
    img.width = Math.round(size.width);
    img.height = Math.round(size.height);
    img.src = next;
    env.resized();
  };
  set(url);
  return { img, set };
}

function pickerNode(source, pages, first, url, env) {
  const nameOf = (i) => pages[i].name || env.t('render.drawio.pageNumber', { n: i + 1 });
  const select = h('select', { class: 'rnd-pages', 'aria-label': env.t('render.drawio.pages') },
    pages.map((_, i) => h('option', { value: i, selected: i === first }, nameOf(i))));
  const status = h('div', { class: 'rnd-status', role: 'status' });
  const image = picture(url, nameOf(first), env);
  let turn = 0;
  select.addEventListener('change', async () => {
    const i = Number(select.value);
    const mine = turn += 1;
    chosen.set(source, i);
    status.textContent = '';
    try {
      const next = await drawUrl(pages[i], env);
      if (mine !== turn) return;
      image.set(next);
      image.img.alt = nameOf(i);
    } catch (error) {
      if (mine === turn) status.textContent = env.t('render.error', { message: explained(error, env).message });
    }
  });
  return h('div', { class: 'rnd-paged' }, select, status, image.img);
}

async function render(source, { env }) {
  const { pagesOf } = await library(env);
  let pages;
  let first;
  let url;
  try {
    pages = await pagesOf(source);
    if (!pages) throw new Error(env.t('render.drawio.notDrawio'));
    first = chosen.get(source) < pages.length ? chosen.get(source) : 0;
    url = await drawUrl(pages[first], env);
  } catch (error) {
    throw explained(error, env);
  }
  return pages.length === 1 ? { url } : { node: pickerNode(source, pages, first, url, env) };
}

module.exports = {
  name: 'drawio',
  detect: require('./detect'),
  trust: 'inline',
  preview: {
    themed: true,
    size: naturalSize,
    strings: { aria: 'render.drawio.aria' },
    render,
  },
};
