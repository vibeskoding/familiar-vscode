'use strict';
// File links in the page (docs/chat-panel/design/file-links.md): a path in the text becomes a link only when the host finds it. The renderers emit a
// candidate (`span.fpath`, or the `code` chip itself, with `data-path`); the page asks the host in batches (`file.stat`), never while drawing, and a
// candidate that exists gets `data-linked` (`file` or `dir`), `role="link"` and `tabindex="0"`; one that does not stays plain text.
// What is SHOWN is the path relative to the session folder (`src/core/model.js`), `~/…` under the home, else as written; what is CLICKED is the path
// exactly as written, sent in `file.open` (the page never builds an absolute path, the host resolves it). What is COPIED is the text the transcript
// wrote (`data-orig`). No `href`, no `file:` address; every string reaches the DOM as text or an escaped attribute. Which click opens is the
// gate's (link-gesture.js). Complexity: O(length) per scan, O(elements) per answer; one listener per event type, one observer.
const { scanPaths, pathOf, codePathOf, displayPath, absoluteOf } = require('../core/path-scan');
const { h, markup } = require('./dom');
const { svg } = require('../core/panel-icons');
const { writtenSlice } = require('./renderers/code');
const { withoutCuts } = require('../core/text-parts');

/** A path is not asked about again within this time (the host caches its answer as long). */
const ASK_AGAIN_MS = 4000;
/** Questions gathered for this long go to the host in one message. */
const BATCH_MS = 30;
/** Paths per message: a larger set goes in several messages, none is left out. */
const BATCH_PATHS = 100;
/** Answers kept (oldest dropped, then asked again): a transcript of any size holds bounded memory. */
const KEEP_ANSWERS = 5000;
const LINE_MAX = 2147483647;

/** The text of the link `el` and what the transcript wrote for it; nothing to put back when `range` covers a part of it or it is shown as written. */
function selectedOfLink(range, el) {
  const { orig } = el.dataset;
  const whole = orig && orig !== el.textContent && range.comparePoint(el, 0) >= 0 && range.comparePoint(el, el.childNodes.length) <= 0;
  return whole ? { shown: el.textContent, written: orig } : {};
}

/** What `range` covers of the code chunk `el`, as shown and as written. O(length of the chunk). */
function selectedOfChunk(range, el) {
  const part = document.createRange();
  part.selectNodeContents(el);
  const all = part.toString();
  let from = 0;
  if (range.comparePoint(el, 0) < 0) {
    part.setEnd(range.startContainer, range.startOffset);
    from = part.toString().length;
    part.selectNodeContents(el);
  }
  if (range.comparePoint(el, el.childNodes.length) > 0) part.setEnd(range.endContainer, range.endOffset);
  const to = part.toString().length;
  return { shown: all.slice(from, to), written: writtenSlice(el, from, to) };
}

/**
 * `post(type, body)` is the host channel, `t(key, vars)` the copy lookup, `root` the element the notice is added to, `hint()` the "Ctrl+click to
 * open" line. Returns the handle described below.
 */
function createFileLinks({ post, t, root, hint }) {
  let where = {};
  const answers = new Map();
  const askedAt = new Map();
  const queue = new Set();
  let flushTimer;
  let recheckTimer;
  let notice;

  const label = (info) => displayPath(info.path, where) + (info.suffix || '');
  const infoOf = (el) => ({ path: el.dataset.path, suffix: el.dataset.suffix || '', line: el.dataset.line, later: el.dataset.later !== undefined });
  const kindOf = (answer) => (answer && answer.state !== 'missing' ? (answer.state === 'dir' ? 'dir' : 'file') : undefined);
  const tip = (info, answer) => `${absoluteOf(info.path, where)}${info.line ? `:${info.line}` : ''}${answer.real ? `\n\u2192 ${answer.real}` : ''}\n${hint()}`;
  /** The attributes that make a found path a link; empty for one that is not found (yet). */
  function linkAttrs(info) {
    const answer = answers.get(info.path);
    const kind = kindOf(answer);
    if (!kind) return {};
    // A later piece of a path that a code block's colours cut in two: clickable, but the first piece is the link for the keyboard and a reader.
    if (info.later) return { 'data-linked': kind, title: tip(info, answer) };
    return { 'data-linked': kind, role: 'link', tabindex: '0', title: tip(info, answer), 'aria-label': t('link.file.open', { path: label(info) }) };
  }
  const attrs = (info, orig) => {
    want(info.path);
    return { 'data-path': info.path, 'data-suffix': info.suffix || undefined, 'data-line': info.line, 'data-col': info.col, 'data-orig': orig, 'data-later': info.later ? '' : undefined, ...linkAttrs(info) };
  };

  /** Queue a question about `path` unless one was asked lately. */
  function want(path) {
    const at = askedAt.get(path);
    if (at !== undefined && Date.now() - at < ASK_AGAIN_MS) return;
    askedAt.delete(path);
    askedAt.set(path, Date.now());
    if (askedAt.size > KEEP_ANSWERS) askedAt.delete(askedAt.keys().next().value);
    queue.add(path);
    if (!flushTimer) flushTimer = setTimeout(flush, BATCH_MS);
  }

  function flush() {
    flushTimer = undefined;
    const paths = [...queue];
    queue.clear();
    for (let i = 0; i < paths.length; i += BATCH_PATHS) post('file.stat', { paths: paths.slice(i, i + BATCH_PATHS) });
  }

  /** Make `el` a link, or plain text again, as the latest answer says. */
  function paint(el) {
    const now = linkAttrs(infoOf(el));
    for (const name of ['data-linked', 'role', 'tabindex', 'title', 'aria-label']) {
      if (now[name] === undefined) el.removeAttribute(name);
      else if (el.getAttribute(name) !== now[name]) el.setAttribute(name, now[name]);
    }
  }

  const drawn = () => document.querySelectorAll('.fpath');

  /** Paths on screen that are not links may exist by now (a Write just ran): ask again. */
  function recheck() {
    for (const el of drawn()) if (!el.dataset.linked) want(el.dataset.path);
  }

  /** Drawn or patched-in content: paint what is known, ask about the rest, and later look again at what was not found. */
  function onAdded(records) {
    let added = false;
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        added = true;
        for (const el of node.matches('.fpath') ? [node] : node.querySelectorAll('.fpath')) {
          if (answers.has(el.dataset.path)) paint(el);
          else want(el.dataset.path);
        }
      }
    }
    if (added && !recheckTimer) recheckTimer = setTimeout(() => { recheckTimer = undefined; recheck(); }, ASK_AGAIN_MS);
  }

  const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const attrHtml = (map) => Object.entries(map).filter(([, v]) => v !== undefined).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
  const node = (info, orig, cls, text) => h('span', { class: cls, ...attrs(info, orig), text });

  /** A chip of a file that is gone says so, in its label and to a screen reader. */
  function markChip(el, state) {
    el.dataset.state = state;
    const name = el.dataset.path.split(/[\\/]/).pop();
    const gone = state === 'missing';
    el.firstChild.textContent = gone ? t('link.file.gone', { name }) : name;
    el.setAttribute('aria-label', gone ? t('link.file.gone', { name }) : t('link.file.open', { path: name }));
  }

  return {
    /** The session folder and home the paths are shown against: the text on the page is shown again and every path is asked about again. */
    setPaths({ cwd, home }) {
      where = { cwd, home };
      askedAt.clear();
      for (const el of drawn()) {
        // Code blocks (no `data-orig`) and mentions show the text as written.
        if (el.dataset.orig !== undefined && el.dataset.label === undefined && !el.classList.contains('mention')) el.textContent = label(infoOf(el));
        paint(el);
        want(el.dataset.path);
      }
      for (const el of document.querySelectorAll('.fchip')) {
        el.title = absoluteOf(el.dataset.path, where);
        delete el.dataset.tip;
        want(el.dataset.path);
      }
    },

    /** The Markdown renderer's seam: the HTML (escaped) of the link for text `orig` that is one path, as the `code` chip itself when `chip` is true. */
    html(hit, orig, chip) {
      const info = { path: hit.path, suffix: hit.suffix, line: hit.line, col: hit.col };
      const tag = chip ? 'code' : 'span';
      return `<${tag} class="${chip ? 'inline ' : ''}fpath"${attrHtml(attrs(info, orig))}>${esc(label(info))}</${tag}>`;
    },

    /** The candidate around the label `inner` (rendered HTML) of a Markdown link to a file: the label stays as written. */
    wrap(hit, inner) {
      const info = { path: hit.path, suffix: hit.suffix, line: hit.line, col: hit.col };
      return `<span class="fpath"${attrHtml({ ...attrs(info, undefined), 'data-label': '' })}>${inner}</span>`;
    },

    /** `text` as strings and candidate spans (DOM nodes): for the parts of the page that build nodes, not Markdown. */
    nodes(text) {
      const out = [];
      let at = 0;
      for (const hit of scanPaths(text)) {
        if (hit.start > at) out.push(text.slice(at, hit.start));
        const orig = text.slice(hit.start, hit.end);
        out.push(node(hit, orig, 'fpath', label(hit)));
        at = hit.end;
      }
      if (at < text.length) out.push(text.slice(at));
      return out;
    },

    /** A piece of a path inside a code block, showing the code's own text; `first` marks the keyboard's piece. */
    piece(hit, text, first) {
      return node({ path: hit.path, suffix: hit.suffix, line: hit.line, col: hit.col, later: !first }, undefined, 'fpath', text);
    },

    /** The chip of a file mention of a sent message (`@src/a.js`, `@"a b.js"`), a candidate when it names a path; the text stays as written. */
    mention(written) {
      const quoted = written.startsWith('@"');
      const path = written.slice(quoted ? 2 : 1, quoted ? -1 : undefined);
      const hit = quoted ? { path, suffix: '' } : codePathOf(path) || pathOf(path);
      return hit ? node(hit, written, 'mention fpath', written) : h('span', { class: 'mention', text: written });
    },

    where: () => where,

    /** A click or Enter on a link: the path as written goes to the host. */
    open(el) {
      const line = Number(el.dataset.line);
      const col = Number(el.dataset.col);
      post('file.open', { path: el.dataset.path, ...(Number.isInteger(line) && line > 0 && line <= LINE_MAX ? { line } : {}), ...(Number.isInteger(col) && col > 0 && col <= LINE_MAX ? { col } : {}) });
    },

    /** Hover or focus reached a path: ask whether it is (still) there. */
    reach(el) {
      want(el.dataset.path);
    },

    /**
     * The chip of an attached file: its name, a click or Enter opens it. Whether it is still there is asked when it is drawn; a chip of a file
     * that is gone says so in words.
     */
    chip(path) {
      const name = path.split(/[\\/]/).pop();
      const el = h('button', { type: 'button', class: 'chip fchip', 'data-path': path, title: absoluteOf(path, where), 'aria-label': t('link.file.open', { path: name }) }, h('span', { text: name }));
      const known = answers.get(path);
      if (known) markChip(el, known.state);
      want(path);
      return el;
    },

    /** The host's answers: the paths found become links, the others stay plain text. */
    onStat({ results }) {
      const answered = new Set();
      for (const { path, state, real } of results) {
        answers.delete(path);
        answers.set(path, { state, real });
        answered.add(path);
      }
      for (const el of document.querySelectorAll('.fchip')) if (answered.has(el.dataset.path)) markChip(el, answers.get(el.dataset.path).state);
      while (answers.size > KEEP_ANSWERS) answers.delete(answers.keys().next().value);
      for (const el of drawn()) if (answered.has(el.dataset.path)) paint(el);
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
     * The selected text with each fully selected link's display text put back to the text the transcript wrote (`data-orig`), and the tokens of a
     * huge code block to their characters (renderers/code); a line cut between two parts of a long message is one line again (text-parts.js). A partly
     * selected link stays as shown. Time O(selection text + links inside it).
     */
    selectionText(selection) {
      const text = withoutCuts(selection.toString());
      if (!selection.rangeCount) return text;
      const range = selection.getRangeAt(0);
      const start = range.commonAncestorContainer;
      const scope = start.nodeType === 1 ? start : start.parentElement;
      if (!scope) return text;
      const own = scope.closest && (scope.closest('.code-chunk[data-typed]') || scope.closest('.fpath'));
      const drawnOtherwise = own ? [own] : Array.from(scope.querySelectorAll('.fpath, .code-chunk[data-typed]'));
      let out = '';
      let at = 0;
      for (const el of drawnOtherwise) {
        if (!range.intersectsNode(el)) continue;
        const { shown, written } = el.dataset.typed ? selectedOfChunk(range, el) : selectedOfLink(range, el);
        const found = written === undefined || !shown ? -1 : text.indexOf(shown, at);
        if (found < 0) continue;
        out += text.slice(at, found) + written;
        at = found + shown.length;
      }
      return out ? out + text.slice(at) : text;
    },

    /**
     * Listen on the document: a click or Enter or Space on a link opens it (the gate already refused a plain click), hover and focus ask, copy puts
     * the original text back, and new content is asked about. `signal` removes everything.
     */
    listen(signal) {
      const at = (event, selector) => (event.target && event.target.closest ? event.target.closest(selector) : null);
      const self = this;
      document.addEventListener('click', (event) => {
        const el = at(event, '.fpath[data-linked], .fchip');
        if (!el) return;
        const selection = window.getSelection();
        // A drag that ends on a link selects text; it does not open.
        if (selection && !selection.isCollapsed && selection.toString().length > 0 && selection.containsNode(el, true)) return;
        event.preventDefault();
        self.open(el);
      }, { signal });
      document.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const el = at(event, '.fpath[data-linked], .fchip');
        if (!el || event.target !== el) return;
        event.preventDefault();
        self.open(el);
      }, { signal });
      document.addEventListener('mouseover', (event) => { const el = at(event, '.fpath, .fchip'); if (el) self.reach(el); }, { signal });
      document.addEventListener('focusin', (event) => { const el = at(event, '.fpath, .fchip'); if (el) self.reach(el); }, { signal });
      window.addEventListener('focus', recheck, { signal });
      const observer = new MutationObserver(onAdded);
      observer.observe(document.body, { childList: true, subtree: true });
      signal.addEventListener('abort', () => {
        observer.disconnect();
        clearTimeout(flushTimer);
        clearTimeout(recheckTimer);
      }, { once: true });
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
