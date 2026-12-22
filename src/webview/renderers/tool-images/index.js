'use strict';
// Pictures of a tool result (WP3, docs/rendering.md): a Read of an image, a screenshot. The bytes are in the transcript; render.js leaves
// a box under the row with the count, and this asks the host for each one when the box comes on screen. A click opens the image viewer.
const { h } = require('../../dom');
const { createPictureLoader, dataUrl } = require('../images/picture-loader');

function page(env) {
  const { t, post, queue, resized, epoch } = env;
  let seen;

  const muted = (key) => h('span', { class: 'muted tool-pic-note', text: t(key) });

  function fill(box, { url }) {
    if (!url) {
      box.replaceWith(muted('render.tool-images.missing'));
      resized();
      return;
    }
    const img = h('img', { alt: '', draggable: 'false' });
    img.addEventListener('load', resized, { once: true });
    img.addEventListener('error', () => {
      box.replaceWith(muted('render.tool-images.broken'));
      resized();
    }, { once: true });
    img.src = url;
    box.replaceChildren(img);
  }

  const loader = createPictureLoader({ fill, send: (details) => post('render.toolImage', details) });

  /** The requests and pictures of an earlier list of the transcript are not of this one. */
  const current = () => {
    if (seen !== epoch()) loader.clear();
    seen = epoch();
    return seen;
  };

  function enhance(node, item) {
    for (const holder of node.querySelectorAll('.tool-pics')) {
      if (holder.childElementCount) continue;
      const row = Number(holder.dataset.row);
      for (let n = 1; n <= Number(holder.dataset.n); n += 1) {
        const label = t('render.tool-images.open', { n });
        const box = h('button', { type: 'button', class: 'tool-pic', 'data-act': 'tool-pic', 'data-n': String(n), 'aria-label': label, title: label });
        holder.append(box);
        queue.whenVisible(box, () => loader.want(`${current()}:${item.i}:${row}:${n}`, box, { epoch: epoch(), item: item.i, row, n }));
      }
    }
  }

  return {
    enhance,
    actions: {
      'tool-pic': (target) => post('render.toolImageView', {
        epoch: epoch(), item: Number(target.closest('.tx-item').dataset.i), row: Number(target.closest('.tool-pics').dataset.row), n: Number(target.dataset.n),
      }),
    },
    messages: {
      'render.toolImageData': (msg) => {
        if (msg.epoch === current()) loader.answer(`${msg.epoch}:${msg.item}:${msg.row}:${msg.n}`, { url: dataUrl(msg) });
      },
    },
  };
}

module.exports = { name: 'tool-images', trust: 'inline', page };
