'use strict';
// File links in the page: a path in the text is a link that shows a short form and opens the full one (docs/chat-panel/design/file-links.md).
// What is SHOWN is the path relative to the session folder (`src/core/model.js`), `~/…` under the home, else as written; what is CLICKED is the path
// exactly as written, sent to the host in `file.open` (the page never builds an absolute path, the host resolves it). What is COPIED is the text
// the transcript wrote: the span keeps it in `data-orig`, and the copy handler puts it back. One element per path (`span`, or the `code` chip itself),
// `role="link"` and `tabindex="0"`, no `href`, no `file:` address; every string reaches the DOM as text or an escaped attribute.
// Existence is asked lazily (`file.stat` on hover or focus) and only styles the link (`data-state`). Complexity: O(length) per scan; one listener per event type.
const { scanPaths, pathOf, displayPath, absoluteOf } = require('../core/path-scan');
const { h, markup } = require('./dom');
const { svg } = require('../core/panel-icons');

const ASK_AGAIN_MS = 4000;
const LINE_MAX = 2147483647;

/** `post(type, body)` is the host channel, `t(key, vars)` the copy lookup, `root` the element the notice is added to. Returns the handle described below. */
function createFileLinks({ post, t, root }) {
  let where = {};
  const asked = new Map();
  // The last answer per path, for an attachment chip drawn after it came.
  const states = new Map();
  let notice;

  const label = (info) => displayPath(info.path, where) + (info.suffix || '');
  const tip = (info) => absoluteOf(info.path, where) + (info.line ? `:${info.line}` : '');
  const attrs = (info, orig) => ({
    role: 'link', tabindex: '0', 'data-path': info.path, 'data-suffix': info.suffix || undefined, 'data-line': info.line, 'data-col': info.col, 'data-orig': orig, title: tip(info),
    'aria-label': t('link.file.open', { path: label(info) }),
  });

  const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const attrHtml = (map) => Object.entries(map).filter(([, v]) => v !== undefined).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');

  /** A chip of a file that is gone says so, in its label and to a screen reader. */
  function markChip(el, state) {
    el.dataset.state = state;
    const name = el.dataset.path.split(/[\\/]/).pop();
    const gone = state === 'missing';
    el.firstChild.textContent = gone ? t('link.file.gone', { name }) : name;
    el.setAttribute('aria-label', gone ? t('link.file.gone', { name }) : t('link.file.open', { path: name }));
  }

  return {
    /** The session folder and home the paths are shown against; the links already on the page are shown again (only text changes, nothing moves). */
    setPaths({ cwd, home }) {
      where = { cwd, home };
      for (const el of document.querySelectorAll('.fpath')) {
        const info = { path: el.dataset.path, suffix: el.dataset.suffix || '', line: el.dataset.line };
        el.textContent = label(info);
        el.title = tip(info);
        el.setAttribute('aria-label', t('link.file.open', { path: label(info) }));
      }
    },

    /** The Markdown renderer's seam: the HTML (escaped) of the link for text `orig` that is one path, as the `code` chip itself when `chip` is true. */
    html(hit, orig, chip) {
      const info = { path: hit.path, suffix: hit.suffix, line: hit.line, col: hit.col };
      const tag = chip ? 'code' : 'span';
      return `<${tag} class="${chip ? 'inline ' : ''}fpath"${attrHtml(attrs(info, orig))}>${esc(label(info))}</${tag}>`;
    },

    /** `text` as strings and link spans (DOM nodes): for the parts of the page that build nodes, not Markdown. */
    nodes(text) {
      const out = [];
      let at = 0;
      for (const hit of scanPaths(text)) {
        if (hit.start > at) out.push(text.slice(at, hit.start));
        const orig = text.slice(hit.start, hit.end);
        out.push(h('span', { class: 'fpath', ...attrs(hit, orig), text: label(hit) }));
        at = hit.end;
      }
      if (at < text.length) out.push(text.slice(at));
      return out;
    },

    where: () => where,

    /** A click or Enter on a link: the path as written goes to the host. */
    open(el) {
      const line = Number(el.dataset.line);
      const col = Number(el.dataset.col);
      post('file.open', { path: el.dataset.path, ...(Number.isInteger(line) && line > 0 && line <= LINE_MAX ? { line } : {}), ...(Number.isInteger(col) && col > 0 && col <= LINE_MAX ? { col } : {}) });
    },

    /** Hover or focus reached a link: ask the host whether it exists (not more than every few seconds per path). */
    reach(el) {
      const path = el.dataset.path;
      const now = Date.now();
      if (asked.has(path) && now - asked.get(path) < ASK_AGAIN_MS) return;
      asked.set(path, now);
      if (asked.size > 500) asked.delete(asked.keys().next().value);
      post('file.stat', { path });
    },

    /**
     * The chip of an attached file: its name, a click or Enter opens it. Whether it is still there is asked when it is drawn; a chip of a file
     * that is gone says so in words.
     */
    chip(path) {
      const name = path.split(/[\\/]/).pop();
      const el = h('button', { type: 'button', class: 'chip fchip', 'data-path': path, title: absoluteOf(path, where), 'aria-label': t('link.file.open', { path: name }) }, h('span', { text: name }));
      const known = states.get(path);
      if (known) markChip(el, known);
      this.reach(el);
      return el;
    },

    /** The host's answer: the state styles the links of that path; a symlink's real path joins the tooltip. */
    onStat(msg) {
      states.set(msg.path, msg.state);
      if (states.size > 500) states.delete(states.keys().next().value);
      for (const el of document.querySelectorAll('.fchip')) if (el.dataset.path === msg.path) markChip(el, msg.state);
      for (const el of document.querySelectorAll('.fpath')) {
        if (el.dataset.path !== msg.path) continue;
        el.dataset.state = msg.state;
        const info = { path: el.dataset.path, line: el.dataset.line };
        el.title = tip(info) + (msg.real ? `\n→ ${msg.real}` : '');
      }
    },

    /** An inline notice (not a dialog): the path is gone, not created yet, or refused. One element, reused; Dismiss or Escape closes it. */
    onNotice(msg) {
      const shown = displayPath(msg.path, where);
      const text = t(`link.file.${msg.kind}`, { path: shown });
      if (!notice) {
        const close = h('button', { type: 'button', class: 'icon-button tx-notice-close', 'aria-label': t('link.file.dismiss'), title: t('link.file.dismiss') });
        markup(close, svg('close'));
        notice = h('div', { class: 'tx-notice', role: 'status', hidden: true }, h('span', { class: 'tx-notice-text' }), close);
        close.addEventListener('click', () => { notice.hidden = true; });
        root.append(notice);
        notice.addEventListener('keydown', (event) => { if (event.key === 'Escape') notice.hidden = true; });
      }
      notice.firstChild.textContent = text;
      notice.hidden = false;
    },

    /**
     * The selected text with each fully selected link's display text put back to the text the transcript wrote (`data-orig`). A partly selected link
     * stays as shown. Time O(selection text + links inside it).
     */
    selectionText(selection) {
      const text = selection.toString();
      if (!selection.rangeCount) return text;
      const range = selection.getRangeAt(0);
      const start = range.commonAncestorContainer;
      const scope = start.nodeType === 1 ? start : start.parentElement;
      if (!scope) return text;
      const own = scope.closest && scope.closest('.fpath');
      const links = own ? [own] : Array.from(scope.querySelectorAll('.fpath'));
      let out = '';
      let at = 0;
      for (const el of links) {
        if (!range.intersectsNode(el) || !el.dataset.orig || el.dataset.orig === el.textContent) continue;
        const whole = range.comparePoint(el, 0) >= 0 && range.comparePoint(el, el.childNodes.length) <= 0;
        const found = whole ? text.indexOf(el.textContent, at) : -1;
        if (found < 0) continue;
        out += text.slice(at, found) + el.dataset.orig;
        at = found + el.textContent.length;
      }
      return out ? out + text.slice(at) : text;
    },

    /** Listen on the document: click, Enter and Space open; hover and focus ask; copy puts the original text back. Returns a function that removes them. */
    listen(signal) {
      const link = (event) => (event.target && event.target.closest ? event.target.closest('.fpath, .fchip') : null);
      const self = this;
      document.addEventListener('click', (event) => {
        const el = link(event);
        if (!el) return;
        const selection = window.getSelection();
        // A drag that ends on a link selects text; it does not open.
        if (selection && !selection.isCollapsed && selection.toString().length > 0 && selection.containsNode(el, true)) return;
        event.preventDefault();
        self.open(el);
      }, { signal });
      document.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const el = link(event);
        if (!el || event.target !== el) return;
        event.preventDefault();
        self.open(el);
      }, { signal });
      document.addEventListener('mouseover', (event) => { const el = link(event); if (el) self.reach(el); }, { signal });
      document.addEventListener('focusin', (event) => { const el = link(event); if (el) self.reach(el); }, { signal });
      document.addEventListener('copy', (event) => {
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed || !event.clipboardData) return;
        const text = self.selectionText(selection);
        if (text === selection.toString()) return;
        event.clipboardData.setData('text/plain', text);
        event.preventDefault();
      }, { signal });
    },
  };
}

module.exports = { createFileLinks, pathOf, scanPaths };
