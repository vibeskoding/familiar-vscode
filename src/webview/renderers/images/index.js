'use strict';
// Pictures of a reply and SVG fences (WP4, docs/rendering.md). A ```svg block is a Source | Preview box that starts at the source. A
// Markdown image that names a local file is shown at once when the file is inside the session's folder, else on a click; a remote or data
// address stays the alt text. The host resolves the file (symlinks followed): the page only sends the key of the address it read.
const { h } = require('../../dom');
const { localImageRef, refKey } = require('../../../core/image-ref');
const { createPictureLoader, dataUrl } = require('./picture-loader');
const { svgUrl } = require('./svg');

async function render(source, { env }) {
  const url = svgUrl(source);
  const probe = new Image();
  probe.src = url;
  try {
    await probe.decode();
  } catch {
    throw new Error(env.t('render.images.badSvg'));
  }
  return { url };
}

/** The placeholder of a local picture: the alt text until the host's answer. Anything else falls back to the plain alt text. */
const markdown = ({ escapeHtml }) => ({
  renderer: {
    image({ href, text }) {
      if (!localImageRef(href)) return false;
      const label = text || href;
      return `<span class="reply-image" data-key="${refKey(href)}" data-alt="${escapeHtml(label)}"><span class="image-alt">${escapeHtml(label)}</span></span>`;
    },
  },
});

function page(env) {
  const { t, post, queue, resized, fullView, epoch } = env;
  let seen;

  const altOf = (box) => h('span', { class: 'image-alt', text: box.dataset.alt });

  function show(box, { url }) {
    const alt = box.dataset.alt;
    const img = h('img', { alt, draggable: 'false' });
    img.addEventListener('load', resized, { once: true });
    img.src = url;
    const label = t('render.images.open', { alt });
    box.replaceChildren(h('button', { type: 'button', class: 'reply-pic', 'data-act': 'reply-pic', 'aria-label': label, title: label }, img));
  }

  function fill(box, answer) {
    if (answer.state === 'shown') show(box, answer);
    else if (answer.state === 'ask') {
      box.replaceChildren(altOf(box), h('span', { class: 'reply-ask' },
        h('button', { type: 'button', class: 'link-button', 'data-act': 'reply-pic-load', text: t('render.images.show') }),
        h('span', { class: 'muted reply-path', text: answer.name })));
    } else {
      box.replaceChildren(altOf(box), ...(box.dataset.clicked ? [h('span', { class: 'muted reply-path', role: 'status', text: t('render.images.failed') })] : []));
    }
    resized();
  }

  const loader = createPictureLoader({ fill, send: (details) => post('render.replyImage', details) });

  const current = () => {
    if (seen !== epoch()) loader.clear();
    seen = epoch();
    return seen;
  };
  const cacheKey = (box) => `${current()}:${box.dataset.item}:${box.dataset.key}`;
  const details = (box) => ({ epoch: epoch(), item: Number(box.dataset.item), key: box.dataset.key });

  function enhance(node, item) {
    if (item.k !== 'assistant') return;
    for (const box of node.querySelectorAll('.reply-image')) {
      // A picture inside a link stays its alt text: a link never holds a button.
      if (box.closest('a')) continue;
      box.dataset.item = String(item.i);
      queue.whenVisible(box, () => loader.want(cacheKey(box), box, details(box)));
    }
  }

  return {
    enhance,
    actions: {
      'reply-pic': (target) => fullView.open(target.firstElementChild.cloneNode(), target.firstElementChild.alt),
      'reply-pic-load': (target) => {
        const box = target.closest('.reply-image');
        box.dataset.clicked = 'true';
        target.setAttribute('aria-disabled', 'true');
        loader.ask(cacheKey(box), box, { ...details(box), open: true });
      },
    },
    messages: {
      'render.replyImageData': (msg) => {
        if (msg.epoch !== current()) return;
        loader.answer(`${msg.epoch}:${msg.item}:${msg.key}`, { state: msg.state, name: msg.name, url: dataUrl(msg) });
      },
    },
  };
}

module.exports = {
  name: 'images',
  detect: require('./detect'),
  trust: 'click',
  preview: { render, strings: { aria: 'render.images.aria' } },
  markdown,
  page,
};
