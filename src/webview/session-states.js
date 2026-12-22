'use strict';
// Familiar chat panel, webview side: the session-level states. In the transcript column: the welcome of a new session, the starting and
// loading lines, the deleted-session state without a transcript. In the slot above the composer: the read-only line, the live-switch line and
// the deleted-session box. Every string reaches the page as text; the art and glyphs are our own shapes drawn with DOM calls, in
// `currentColor`. The decisions (timing, who holds, which slot) are in src/core/session-state.js.
const { h } = require('./dom');
const { statusLine, nextChangeMs, slotState, LIVE_LINE_MS } = require('../core/session-state');

const SVG_NS = 'http://www.w3.org/2000/svg';

/** An `<svg>` of `size` px on a 24 by 24 grid with `shapes` ([tag, attributes]); stroke only, `currentColor`, decorative. */
function drawing(size, shapes, cls) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [name, value] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false', class: cls })) svg.setAttribute(name, value);
  for (const [tag, attrs] of shapes) {
    const shape = document.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attrs)) shape.setAttribute(name, value);
    svg.append(shape);
  }
  return svg;
}

/** Our own art for the welcome: two speech bubbles, the nearer one with three dots. No brand mark, no star or asterisk shape. */
const art = (size) => drawing(size, [
  ['path', { d: 'M4 5h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H9l-3 3v-3H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z', opacity: '0.55' }],
  ['path', { d: 'M10 10h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-1v3l-3-3h-6a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2z' }],
  ['path', { d: 'M13 14.5h.01M16 14.5h.01M19 14.5h.01', 'stroke-width': '2.2' }],
], 'ses-art');

/** The glyph of a session that is gone: a circle with a slash. */
const goneGlyph = (size) => drawing(size, [['circle', { cx: '12', cy: '12', r: '9' }], ['path', { d: 'M5.6 5.6l12.8 12.8' }]], 'ses-glyph');

/** The glyph of a read-only line: an eye. */
const eyeGlyph = (size) => drawing(size, [['path', { d: 'M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z' }], ['circle', { cx: '12', cy: '12', r: '3' }]], 'ses-glyph');

/** The turning arc of a loading line (icon-map: loading; the turn goes on under reduced motion). */
const spinner = () => drawing(12, [['path', { d: 'M12 3a9 9 0 1 0 9 9' }]], 'ses-spinner');

/**
 * `{ status, root, box, region, t, post, focusComposer }`: the status element, the composer region and its box, the copy lookup, the post to the
 * host. Returns `{ show(status, count), session(msg) }`; `show` is the transcript's status and its row count, `session` a `composer.session`.
 */
function createSessionStates({ status, region, box, t, post, focusComposer }) {
  const slot = h('div', { class: 'ses-slot', id: 'ses-slot', role: 'status', hidden: true });
  box.before(slot);
  const view = { status: 'ready', count: 0 };
  const held = { readOnly: false, holder: null, takeover: false, live: false, claudePanel: null };
  let lineTimer;
  let liveTimer;
  let since = 0;
  let lastPainted;
  let welcomed = false;

  const button = (key, onClick, cls) => {
    const b = h('button', { type: 'button', class: `ses-button ${cls || ''}`.trim(), text: t(key) });
    b.addEventListener('click', onClick);
    return b;
  };
  const goSessions = () => post('session.goSessions');

  function clearLine() {
    if (lineTimer !== undefined) clearTimeout(lineTimer);
    lineTimer = undefined;
  }

  /** The loading or starting line, then again when the text changes (blank, line, slow). */
  function paintLine() {
    clearLine();
    if (view.status !== 'loading' && view.status !== 'starting') return;
    const elapsed = Date.now() - since;
    const { key } = statusLine(view.status, elapsed);
    status.replaceChildren(...(key ? [h('div', { class: 'ses-line' }, spinner(), h('span', { text: t(key) }))] : []));
    const next = nextChangeMs(view.status, elapsed);
    if (next !== undefined) lineTimer = setTimeout(paintLine, next);
  }

  function paintStatus() {
    const { status: state, count } = view;
    status.dataset.state = state;
    status.replaceChildren();
    status.hidden = false;
    clearLine();
    if (state === 'ready' && count > 0) status.hidden = true;
    else if (state === 'missing' && count > 0) status.hidden = true;
    else if (state === 'loading' || state === 'starting') paintLine();
    else if (state === 'missing') status.append(goneGlyph(24), h('div', { class: 'ses-sentence', text: t('st.deleted') }), button('st.deleted.go', goSessions));
    else if (state === 'error') status.append(h('div', { class: 'status-body', text: t('st.error') }));
    else if (count === 0) {
      status.append(art(48), h('div', { class: 'status-title', text: t('st.empty.title') }), h('div', { class: 'status-body', text: t('st.empty.body') }), button('st.empty.tour', () => post('session.tour'), 'ses-link'));
      if (!welcomed) {
        welcomed = true;
        focusComposer();
      }
    } else status.hidden = true;
  }

  function paintSlot() {
    const state = slotState({ deleted: view.status === 'missing' && view.count > 0, readOnly: held.readOnly, liveSwitch: held.live, claudePanel: held.claudePanel });
    region.dataset.slot = state;
    slot.dataset.state = state;
    slot.hidden = state === 'composer';
    slot.replaceChildren();
    if (state === 'deleted') slot.append(goneGlyph(16), h('span', { class: 'ses-slot-text', text: t('st.deleted') }), button('st.deleted.go', goSessions));
    else if (state === 'live') slot.append(h('span', { class: 'ses-slot-text', text: t('st.live') }));
    else if (state === 'held') paintHeld();
    else if (state === 'readonly') {
      const unknown = !held.holder;
      const client = held.holder || t('st.readonly.unknown');
      slot.append(eyeGlyph(16), h('span', { class: 'ses-slot-text' }, h('span', { text: t('st.readonly', { client }) }), unknown ? h('span', { class: 'ses-slot-note', text: t('st.readonly.wait') }) : undefined), button('st.readonly.take', () => {
        held.takeover = true;
        post('session.takeover');
      }));
    }
  }

  /** The Claude Code panel holds the session: Continue here and Show tab only for a tab of this window, else what to do. */
  function paintHeld() {
    const { where, tab } = held.claudePanel;
    const here = where === 'here';
    const note = here && !tab ? h('span', { class: 'ses-slot-note', text: t('st.held.noTab') }) : undefined;
    slot.append(eyeGlyph(16), h('span', { class: 'ses-slot-text' }, h('span', { text: t(here ? 'st.held' : 'st.held.other', { client: held.holder }) }), note));
    if (here && tab) slot.append(button('st.readonly.take', () => post('session.takeover')), button('st.held.show', () => post('session.showTab')));
  }

  function endLive() {
    liveTimer = undefined;
    held.live = false;
    const had = document.hasFocus();
    paintSlot();
    if (had) focusComposer();
  }

  return {
    /** The transcript's status (`ready`, `empty`, `loading`, `starting`, `missing`, `error`) with its row count. */
    show(state, count) {
      const waiting = state === 'loading' || state === 'starting';
      if (waiting && view.status !== state) since = Date.now();
      view.status = state;
      view.count = count;
      paintStatus();
      paintSlot();
    },
    /** A `composer.session`: the line shows while the host says read-only; when the holder lets go the live line shows for 4 seconds (FC-SES-07). */
    session(msg) {
      const readOnly = msg.readOnly === true;
      const letGo = held.readOnly && !readOnly && !held.takeover && !held.claudePanel;
      held.claudePanel = msg.claudePanel || null;
      held.readOnly = readOnly;
      held.holder = typeof msg.holder === 'string' ? msg.holder : null;
      if (!held.holder) held.takeover = false;
      if (letGo) {
        held.live = true;
        if (liveTimer !== undefined) clearTimeout(liveTimer);
        liveTimer = setTimeout(endLive, LIVE_LINE_MS);
      }
      // Repainted only on a change: a repaint per poll would drop the keyboard focus from the banner's buttons.
      const painted = JSON.stringify([held.readOnly, held.holder, held.claudePanel, held.live]);
      if (painted !== lastPainted) paintSlot();
      lastPainted = painted;
    },
  };
}

module.exports = { createSessionStates };
