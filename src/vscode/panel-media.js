'use strict';
// The pictures the chat page asks for beyond the ones of a sent message: those a tool returned and those a reply names. No `vscode`
// import: the transcript host (panel-transcript.js) passes itself in. The page sends numbers and keys only, never a path.
const { visibleLine } = require('../core/visible-text');
const protocol = require('../core/panel-protocol');
const { imageRefs, locate, readPicture } = require('./reply-images');
const { isPosition } = require('../core/image-viewer');
const { toolPlace } = require('../core/preview-entries');

const NOOP = () => {};

class PanelMedia {
  /** `host`: `current(entry, msg)` (the runtime of a message of the list the page holds), `post(entry, message)`, `placeOf(entry)`, `viewer` (the viewer tab, or undefined), `wholeItem(entry, tx, item)` and `walkOf(entry)` (the list it steps through). */
  constructor(host) {
    this.host = host;
  }

  register(router) {
    router
      .on('render.toolImage', (entry, msg) => this.onToolImage(entry, msg).catch(NOOP))
      .on('render.toolImageView', (entry, msg) => this.onToolImageView(entry, msg).catch(NOOP))
      .on('render.replyImage', (entry, msg) => this.onReplyImage(entry, msg).catch(NOOP));
  }

  /** Post `payload` unless the panel is gone or its list was rebuilt meanwhile. */
  answer(entry, msg, type, payload) {
    const tx = this.host.current(entry, msg);
    if (tx && !entry.disposed) this.host.post(entry, protocol.message(type, payload));
  }

  async onToolImage(entry, msg) {
    const tx = this.host.current(entry, msg);
    if (!tx) return;
    const found = await tx.session.resultImageOf(msg.item, msg.row, msg.n);
    const { epoch, item, row, n } = msg;
    this.answer(entry, msg, 'render.toolImageData', { epoch, item, row, n, ...(found ? { mime: found.mime, data: found.data } : {}) });
  }

  /** A click on a tool's picture: the viewer tab, which steps through the whole chat from there. */
  async onToolImageView(entry, msg) {
    const tx = this.host.current(entry, msg);
    if (!tx || !this.host.viewer) return;
    const { row, n } = msg;
    const item = await this.host.wholeItem(entry, tx, msg.item);
    if (item === undefined || !isPosition(n, await tx.session.resultImageCount(item, row))) return;
    await this.host.viewer.open(this.host.walkOf(entry), { kind: 'tool', item, row, n, key: toolPlace(item, row, n) });
  }

  async onReplyImage(entry, msg) {
    const tx = this.host.current(entry, msg);
    if (!tx) return;
    const { epoch, item, key } = msg;
    const answer = (state, extra = {}) => this.answer(entry, msg, 'render.replyImageData', { epoch, item, key, state, ...extra });
    const href = imageRefs((await tx.session.textOf(item)) || '').get(key);
    const place = this.host.placeOf(entry);
    const job = entry.state.cwd;
    const found = href && await locate(href, [place, { ...place, cwd: job }], { current: place.cwd, job, home: place.home });
    if (!found) return answer('none');
    const name = visibleLine(found.real);
    if (!found.inside && !msg.open) return answer('ask', { name });
    const picture = await readPicture(found.real);
    return answer(picture ? 'shown' : 'none', { name, ...picture });
  }
}

module.exports = { PanelMedia };
