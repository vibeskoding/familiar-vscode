'use strict';
// Familiar chat panel, webview side: the transcript (epic E3). Talks to the host only through the typed, versioned `transcript.*`
// messages of src/core/panel-protocol.js, and to the header script through `window.familiarPanel`. Every string reaches the page as
// text; the Markdown of a reply is rendered from a closed list of tags (markdown.js); a link is opened by the host after a check.
// The page keeps nothing the user would miss: the scroll position goes to the host and to the page's saved state (decision D-1), and a
// hidden panel's page is destroyed and rebuilt from the host's index.
const { svg } = require('../core/panel-icons');
const { h, markup } = require('./dom');
const { fitQuotes, toggleQuote, repaintQuotes } = require('./quote');
const { pinnedNodes } = require('./own-words');
const { waveSpan } = require('./wave');
const { mountBeat } = require('./beat');
const { mountBookmarks } = require('./bookmarks');
const { mountSideQuestion } = require('./sidequestion');
const { watchTables } = require('./table-fit');
const { liveTail } = require('./live-tail');
const { mountSelectionBar } = require('./selection-bar');
const { createFileLinks } = require('./file-links');
const { createLinkGesture } = require('./link-gesture');
const { createLinkCopy } = require('./link-copy');
const { mountClickFocus } = require('./click-focus');
const { mountAgents } = require('./agents');
const { mountDigest } = require('./digest');
const { mountSessionMenu } = require('./session-menu');
const { mountReport } = require('./report-dialog');
const { COPY: REPORT } = require('../core/report-copy');
const { mountQueue } = require('./queue');
const { createDigestCards } = require('./digest-card');
const { createAgentSub } = require('./agent-sub');
const { VirtualList } = require('./list');
const { ChatCopy } = require('./chat-copy');
const { isPrivate } = require('../core/copy-privacy');
const { createItemRenderer, COLLAPSE_ABOVE_LINES } = require('./render');
const { createTodoHeader } = require('./todo');
const { mountPluginPanel } = require('./plugin-panel');
const { createRenderer: createMarkdown } = require('./markdown');
const { createColourer } = require('./colour');
const { decorateSource } = require('./source-view');
const { linkCode } = require('./code-links');
const { createCodeBlocks } = require('./code-block');
const { createLongText, markdownInto } = require('./long-text');
const { showRows } = require('./table-rows');
const { watchDialogCode } = require('./dialog-code');
const { createPage: createRendererPage } = require('./renderers/registry');
const { jump: footnoteJump } = require('./footnotes');
const { safeUrl } = require('../core/panel-links');
const { watchCodeSize } = require('./code-size');
const { thumbnailOfBase64 } = require('./thumbnail');
const format = require('../core/panel-format');
const lineHeight = require('../core/line-height');
const foldText = require('../core/chat-fold');
const { MAX_DOM_ROWS } = require('../core/tool-summary');
const { MORE_ROWS } = require('./render');
const { createSessionStates } = require('./session-states');
const { writeMessage } = require('./clipboard');
const { createCopier } = require('./copy-feedback');
const { createCopyMenu } = require('./copy-menu');
const { createBlockCopy } = require('./block-copy');
const { mountRewind } = require('./rewind-dialog');
const { mountCommandView } = require('./command-view');
/** Records of a long group asked for in one page (about 100 calls). */
const ROWS_PAGE_RECORDS = 200;

/** Characters of a prompt that the pinned bar holds. */
const PINNED_CHARS = 300;
/** Parts (quote, reply) the pinned bar draws, one line each: the stylesheet hides any further one. */
const PINNED_PARTS = 2;
/** How long a bubble that is Sent waits for its transcript message before it goes by itself; a command may leave no message at all. */
const SENT_HOLD_MS = 10000;
const COMMAND_HOLD_MS = 1500;
/** A command the CLI ran and keeps no record of: its bubble says so this long, then goes (nothing in the transcript will replace it). */
const UNRECORDED_HOLD_MS = 6000;
/** How long a message that was jumped to stays highlighted (about 1.5 s), the name of its word highlight, the gap kept under the pinned bar and how many frames a jump waits for the item. */
const JUMP_MS = 1500;
const HIT_HIGHLIGHT = 'familiar-hit';
const PINNED_GAP = 8;
const MAX_REVEAL_FRAMES = 120;
const VERB_MS = 9000;
const ANNOUNCE_CHARS = 200;
const FALLBACK_COPY = Object.freeze({ strings: {}, verbs: ['Working'] });
/** A chat drawn from the client's copy says from when it is once the host has not confirmed it for this long. */
const COPY_NOTE_MS = 1000;
/** Items the host sends in one answer at most (transcript-session.js MAX_WINDOW). */
const WINDOW_ITEMS = 60;

(function transcript() {
  const panel = window.familiarPanel;
  if (!panel) return;
  const { remember } = panel;
  /**
   * What is asked about an item while the list is still the client's copy waits for the host's list: the host knows no item of an old copy. It goes
   * out once the two are seen to be the same list, else it is dropped.
   */
  let later = [];
  const post = (type, payload) => {
    if (stale && payload && payload.epoch !== undefined) later.push([type, payload]);
    else panel.post(type, payload);
  };
  const nonce = document.currentScript ? document.currentScript.nonce : '';
  const byId = (id) => document.getElementById(id);
  const root = byId('transcript');
  const el = { scroller: byId('tx-scroller'), spacer: byId('tx-spacer'), rows: byId('tx-rows'), status: byId('tx-status'), latest: byId('tx-latest'), dot: byId('tx-dot'), pinned: byId('tx-pinned') };
  const assets = root.dataset.assets;
  // The task list is a header button with a popover under it (owner order 2026-12-22); the rows it leaves in the transcript are drawn by render.js.
  const todoHeader = createTodoHeader({ button: byId('todo'), header: byId('header'), panel: byId('panel'), t: (key, vars) => t(key, vars), nodesOf: (text) => files.nodes(text) });
  const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

  let jumpTimer;
  const isCopy = (value) => isObject(value) && isObject(value.strings);
  const inPage = JSON.parse((byId('familiar-tx-copy') || { textContent: 'null' }).textContent);
  let copy = isCopy(inPage) ? inPage : FALLBACK_COPY;
  const t = (key, vars) => {
    const template = Object.prototype.hasOwnProperty.call(copy.strings, key) ? copy.strings[key] : key;
    return vars ? template.replace(/\{(\w+)\}/g, (whole, name) => (vars[name] === undefined ? whole : String(vars[name]))) : template;
  };

  // Every link opens with the modifier or the keyboard only (link-gesture.js); a path the host finds is a link that opens it as written (file-links.js).
  const filesAbort = new AbortController();
  const gesture = createLinkGesture({ t });
  gesture.listen(filesAbort.signal);
  mountClickFocus({ composerId: 'cmp-text', scrollerId: 'tx-scroller', signal: filesAbort.signal });
  const files = createFileLinks({ post, t, root, hint: gesture.hint });
  files.listen(filesAbort.signal);
  const codeBlocks = createCodeBlocks({ post, t, pinned: el.pinned, scroller: el.scroller, header: byId('header') });
  codeBlocks.listen(filesAbort.signal);

  // What the page keeps for the list: which groups and rows the user opened, which replies are bookmarked, whether the session works.
  const ui = {
    files, bookmarks: new Set(), openGroups: new Set(), closedGroups: new Set(), openRows: new Map(), full: new Map(), more: new Map(), large: new Map(), limit: new Map(), working: null, hope: null, compacting: false, ownCompactions: new Set(), contextLimit: undefined, live: false, lastIndex: -1, delivery: new Map(), unfolded: new Set(), openBubbles: new Set(), openTables: new Set(), openFolds: new Set(), owners: new Map(), pics: new Map(), focus: document.body.dataset.focus === 'true',
    /**
     * The thumbnail of picture `n` of item `item` as a data URL, or undefined while it is not there (not asked, on its way, or not in the transcript).
     * The first call asks the host for the picture; the answer is turned into a small thumbnail and the page keeps only that, never the bytes.
     * Held by item and number; cleared when the list is rebuilt.
     */
    picture(item, n) {
      const key = `${item}:${n}`;
      const known = this.pics.get(key);
      if (known) return known.url;
      this.pics.set(key, { url: undefined });
      post('transcript.image', { epoch, item, n });
      return undefined;
    },
    /** Ask the host for the page of large record `rec` of item `item` that starts at byte `from`. */
    askLarge(item, rec, from) {
      post('transcript.large', { epoch, item, rec, from });
    },
    /** The last item of the turn: plugin lines after it are not part of it. O(lines at the end, one per plugin in a run). */
    lastTurnIndex() {
      let index = this.lastIndex;
      while (list.itemAt(index)?.k === 'plugin') index -= 1;
      return index;
    },
    workingLast(index) {
      return this.working !== null && index === this.lastTurnIndex();
    },
    /**
     * The rows of a tools item as the page holds them: the full rows of the window plus the pages fetched since (`drawable`), the calls
     * still only counted (`stubs`), how many of them no page has brought yet, and how many full rows are drawn now (`limit`).
     */
    groupRows(item) {
      const fetched = this.more.get(item.i);
      const loaded = fetched ? fetched.rows : [];
      const loadedCalls = loaded.filter((r) => r.kind !== 'think').length;
      const stubs = item.rows.filter((r) => r.stub);
      const rest = stubs.slice(loadedCalls);
      const extra = Math.max(0, (item.more || 0) - Math.max(0, loadedCalls - stubs.length));
      return { drawable: [...item.rows.filter((r) => !r.stub), ...loaded], stubs: rest, remainingCalls: rest.length + extra, limit: this.limit.get(item.i) || MAX_DOM_ROWS };
    },
  };
  let epoch = 0;
  let seq = 0;
  let list;
  /** The client's copy of this chat (chat-copy.js). `stale` while the list on screen is that copy and the host has not confirmed it. */
  const chatCopy = new ChatCopy({ store: window.familiarStore, post, source: () => ({ n: list.n, at: (i) => list.itemAt(i), drawn: list.drawn.keys() }) });
  let stale = false;
  let replaying = false;
  /** The host knows that the view is at the end. */
  let toldStick = false;
  let noteTimer;
  /** The windows of the copy the host was asked about and has not answered: `from -> to`. */
  const rechecks = new Map();
  /** What was open before focus view was turned on; undefined while it is off, or when the page started with it on. */
  let beforeFocus;
  let colourer;
  let formats;
  let digestCards;
  let queueView;
  let itemRenderer;
  let agentSub;
  let tick;
  let verbTimer;
  const live = h('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  root.append(live);

  const markdown = createMarkdown(t, { files });
  const planMarkdown = createMarkdown(t, { files, verbatim: true });
  // A plan card (media/panel/cards.js) draws its plan as the transcript and the review tab do: the same escaping, the same long-text parts.
  const drawPlan = (box, source, key) => markdownInto(box, source, { long: ui.long, render: planMarkdown, key, root: null });
  const renderMarkdown = (source) => markdown(source);
  const pluginPanel = mountPluginPanel({ root: byId('plugin-panel'), toggle: byId('plg-toggle'), box: byId('cmp-box'), cards: byId('crd'), post, focusNext: () => byId('cmp-text'), ensureIcon: panel.ensureIcon });
  const copier = createCopier({ t, clip: (text) => post('transcript.clip', { text }), announce: (text) => { live.textContent = text; } });
  /** A clipboard write that no button waits for: its answer is taken off the queue all the same. */
  // A web address or a found path has a Copy link button while the pointer or the focus is on it (link-copy.js).
  createLinkCopy({ t, copier, root, where: () => files.where() }).listen(filesAbort.signal);
  const clipQuietly = (text, done = () => {}) => copier.request(undefined, () => post('transcript.clip', { text }), done);
  /** The Markdown of the reply whose row holds `button`, when the page holds it all (a user message and an over-large reply do not). */
  const replyOf = (button) => {
    const item = button.closest('.actions-row') && list.itemAt(itemOf(button));
    return item && item.k === 'assistant' ? item.md : '';
  };
  const blockCopy = createBlockCopy({ t, copier, menu: createCopyMenu(), replyOf, renderMarkdown });

  /** A part of a long message drawn after the message is on the page gets what the whole item got: formats, digest cards, quotes. */
  function enhancePart(part) {
    const node = part.closest('.tx-item');
    const item = node && (node.dataset.client ? { id: node.dataset.client } : list.itemAt(Number(node.dataset.i)));
    if (!item) return;
    if (item.k === 'assistant' && digestCards) for (const figure of part.querySelectorAll('figure.code[data-digest]')) digestCards.hydrate(figure, item);
    formats.enhance(part, { ...item, id: `${item.id || item.i}#${part.dataset.partN}` });
    fitQuotes(part);
  }

  function build() {
    ui.root = el.scroller;
    ui.long = createLongText({ onFill: enhancePart });
    ui.long.listen(filesAbort.signal);
    colourer = createColourer({ assets, nonce, done: (piece, code) => {
      if (code.closest('figure.code')) linkCode(piece, files);
      decorateSource(piece, code);
    } });
    formats = createRendererPage({
      t, post, assets, nonce,
      epoch: () => epoch,
      resized: () => list.schedule(),
      colour: (code, word) => colourer.colour(code, word),
      restoreCode: (figure, key) => codeBlocks.restore(figure, key),
      copySource: (target) => copier.plain(target, target.closest('figure').source || ''),
    });
    Object.assign(actions, formats.actions, blockCopy.actions);
    agentSub = createAgentSub({ t, post, refresh: (index) => redraw(index), running: (item, row) => row.state === 'pending' && (row.bg ? ui.live : ui.workingLast(item.i)) });
    itemRenderer = createItemRenderer({ t, ui, renderMarkdown: (source) => markdown(source), renderPlan: planMarkdown, locale: undefined, agentBody: (row, item) => agentSub.body(row, item) });
    list = new VirtualList({
      scroller: el.scroller, spacer: el.spacer, rows: el.rows,
      render: safeRender,
      settle: settleItem,
      want: (from, to) => post('transcript.want', { epoch, from, to, ...(chatCopy.lostAny() ? { whole: true } : {}) }),
      onScroll: (scroll) => {
        remember({ scroll });
        // At the end is at the end, whatever item is on top there: a reply being written moves nothing the host has to know.
        if (!(scroll.stick && toldStick)) post('transcript.scroll', { scroll });
        toldStick = scroll.stick;
      },
      onPin: showPinned,
      onStick: (stick) => {
        el.latest.hidden = stick;
        if (stick) el.dot.hidden = true;
      },
    });
    // A new width wraps the text differently: the collapsed state of every drawn message is worked out again.
    let width = el.rows.clientWidth;
    const fitWidth = () => {
      if (el.rows.clientWidth === width) return;
      width = el.rows.clientWidth;
      for (const node of list.drawn.values()) if (node.dataset.filled) fitBubble(node);
      list.schedule();
    };
    new ResizeObserver(fitWidth).observe(el.rows);
    // Wide chat: the text wraps anew in one step, and the line the reader is at stays where it is.
    window.addEventListener('familiar:width', (event) => {
      event.preventDefault();
      list.keepPlace(() => {
        event.detail.apply();
        fitWidth();
      });
    }, { signal: filesAbort.signal });
  }

  /**
   * A user message collapses to two lines only when it renders to more than COLLAPSE_ABOVE_LINES lines at the current width (Q-24), counted after
   * layout, so a short or wide message is never clamped and a narrow one is. Called on a drawn item (attached to the page) and again when the width changes.
   * O(1) per bubble: one style read and one height read.
   */
  function fitBubble(node) {
    fitQuotes(node);
    fitNotice(node);
    const bubble = node.querySelector('.bubble');
    const text = bubble && bubble.querySelector('.bubble-text');
    if (!text) return;
    // Measured as if expanded: a collapsed bubble cuts its quote shorter, and a count taken then would answer differently the next time.
    bubble.classList.remove('clampable');
    const style = getComputedStyle(text);
    const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5;
    const many = Math.round(text.scrollHeight / line) > COLLAPSE_ABOVE_LINES;
    bubble.classList.toggle('clampable', many);
    if (!many) bubble.classList.remove('expanded');
    const chev = bubble.querySelector('.bubble-chev');
    if (chev) chev.hidden = !many;
  }

  /**
   * A notice is one line: when its text does not fit (an ellipsis), the line and its chevron open it; one that fits and has no detail has neither.
   * An open notice keeps its chevron to close. O(1) per notice: one width read.
   */
  function fitNotice(node) {
    if (!node.classList.contains('notice') && !node.classList.contains('one-line')) return;
    if (node.hasAttribute('data-detail') || node.classList.contains('open')) return;
    const toggle = node.querySelector('.notice-toggle');
    if (!toggle) return;
    const cut = [...node.querySelectorAll('.note-text')].some((text) => text.scrollWidth > text.clientWidth + 1);
    toggle.hidden = !cut;
    const line = node.querySelector('.notice-line');
    if (!line) return;
    if (cut) line.dataset.act = 'notice';
    else delete line.dataset.act;
  }

  /** What the reader opened by a change of the drawn nodes alone is opened again on a fresh copy of the item, then its bubble is fitted. */
  function settleItem(node) {
    const index = Number(node.dataset.i);
    if (ui.openBubbles.has(index)) showBubble(node.querySelector('.bubble'), true);
    node.querySelectorAll('.table').forEach((table, n) => {
      const button = table.querySelector('[data-act="table-more"]');
      if (button && ui.openTables.has(`${index}:${n}`)) showRows(button, true, t);
    });
    fitBubble(node);
  }

  /** Open or close a long prompt. */
  function showBubble(bubble, open) {
    const chev = bubble && bubble.querySelector('.bubble-chev');
    if (!chev) return;
    bubble.classList.toggle('expanded', open);
    chev.setAttribute('aria-expanded', String(open));
    chev.setAttribute('aria-label', t(open ? 'trn.collapseMsg' : 'trn.expandMsg'));
  }

  /** Show or hide the rows of a table past the first 50; they are kept as text until first asked for, so a huge table costs no DOM at rest. */
  /** `set` holds `key` exactly when `open`. */
  function keep(set, key, open) {
    if (open) set.add(key);
    else set.delete(key);
  }

  /**
   * Draw one item; an item that cannot be drawn (any exception while building it) becomes a muted error row, never an empty list: the
   * items around it still draw.
   */
  function safeRender(item) {
    claim(item);
    try {
      return enhance(itemRenderer.render(item), item);
    } catch {
      return itemRenderer.render({ i: item.i, k: 'error', text: t('err.render') });
    }
  }

  /**
   * What the reader opened is kept by item index. Another conversation in the same page (a rewrite, a followed session) puts another item at
   * an index: what was opened there is dropped, or that item would be open without a click. O(entries held), only when the item changed.
   */
  function claim(item) {
    const owner = ui.owners.get(item.i);
    if (owner !== undefined && item.from !== undefined && owner !== item.from) {
      for (const state of [ui, beforeFocus]) if (state) forgetIndex(state, item.i);
    }
    if (item.from !== undefined) ui.owners.set(item.i, item.from);
  }

  /** What the formats do to a drawn item (Markdown made them as plain blocks): renderers/registry.js. */
  function enhance(node, item) {
    // A decision block of a reply of this session becomes a card (the Bookmarks pane and the side question draw replies of other sessions: plain code there).
    if (item.k === 'assistant' && digestCards) for (const figure of node.querySelectorAll('figure.code[data-digest]')) digestCards.hydrate(figure, item);
    return formats.enhance(node, item);
  }

  // ---------- status, pinned prompt, working line ----------

  // The welcome, the starting and loading lines and the deleted state; the read-only line above the composer (src/webview/session-states.js).
  const sessionStates = createSessionStates({
    status: el.status, bar: byId('load-bar'), region: byId('composer-region'), box: byId('cmp-box'), t, post,
    focusComposer: () => {
      const box = byId('cmp-text');
      // Never from a page without the focus: that would take it from a quick pick or the command palette.
      if (box && document.hasFocus() && (document.activeElement === document.body || !document.activeElement)) box.focus();
    },
  });
  const showStatus = (status, count, note) => sessionStates.show(status, count, note);
  // The page is loading until the host says otherwise: a load slower than the flash threshold shows the bar.
  showStatus('loading', 0);
  // A composer.session that arrives before the copy (transcript.init) waits for it: a raw key must never reach the page.
  let earlySession;

  /** `next` is how far below the view top the next prompt starts, when it is close: the bar then leaves as that prompt arrives. */
  function showPinned(item, next) {
    if (!item) {
      el.pinned.hidden = true;
      el.pinned.replaceChildren();
      el.pinned.style.removeProperty('--familiar-tx-pinned-next');
      return;
    }
    if (next === undefined) el.pinned.style.removeProperty('--familiar-tx-pinned-next');
    else el.pinned.style.setProperty('--familiar-tx-pinned-next', `${next}px`);
    if (el.pinned.dataset.i === String(item.i) && !el.pinned.hidden) return;
    el.pinned.dataset.i = String(item.i);
    // A picture's token reads as its label, as in the bubble's chip: the bar never shows `[Image #1]`.
    const words = item.text.replace(/\[Image #(\d+)\]/g, (_, n) => t('trn.attach.n', { n }));
    const text = words.slice(0, PINNED_CHARS * 4).replace(/\s+/g, ' ').slice(0, PINNED_CHARS);
    const bar = h('button', { class: 'pinned-bar', type: 'button', 'aria-label': `${t('trn.pinned.aria')}: ${text}` },
      h('span', { class: 'pinned-text', 'aria-hidden': 'true' }, pinnedNodes(words, PINNED_CHARS)));
    bar.addEventListener('click', () => {
      list.scrollToIndex(item.i);
      el.scroller.focus({ preventScroll: true });
    });
    const wrap = h('div', { class: 'pinned-wrap' }, bar);
    el.pinned.replaceChildren(wrap);
    el.pinned.hidden = false;
    const label = bar.querySelector('.pinned-text');
    const lines = [...label.querySelectorAll(':scope > :is(.pinned-quote, .pinned-rest)')];
    if (label.scrollHeight > label.clientHeight || lines.length > PINNED_PARTS || lines.some((line) => line.scrollWidth > line.clientWidth)) {
      bar.classList.add('clamped');
      wrap.append(pinnedToggle(bar));
    }
  }

  /** The chevron of a cut pinned prompt: it opens the prompt in place and closes it again; the bar itself still scrolls to the message. */
  function pinnedToggle(bar) {
    const more = markup(h('button', { class: 'icon-button pinned-chev', type: 'button' }), svg('chevron-down'));
    const paint = (open) => {
      const name = t(open ? 'trn.collapseMsg' : 'trn.expandMsg');
      more.setAttribute('aria-expanded', String(open));
      more.setAttribute('aria-label', name);
      more.title = name;
    };
    paint(false);
    more.addEventListener('click', () => paint(bar.classList.toggle('open')));
    return more;
  }

  // The jump button is centred on the column itself, whatever the scrollbar gutters do to the scroller (LC-049). Set on the button's parent, so the disc
  // cleared around the button (transcript.css) shares the centre.
  const placeLatest = () => {
    const column = el.spacer.getBoundingClientRect();
    const box = el.latest.parentElement;
    box.style.setProperty('--familiar-tx-column-centre', `${column.left - box.getBoundingClientRect().left + column.width / 2}px`);
  };
  // The panel, the header or the dock changed height (panel.js sets the paddings in the same frame): a view at the end stays at the end, so the last
  // line never slips under the composer. A reader who scrolled up is not moved.
  const keepEnd = () => {
    if (list && list.stick) list.scrollToEnd();
  };
  new ResizeObserver(() => {
    placeLatest();
    keepEnd();
  }).observe(el.scroller);
  placeLatest();
  window.addEventListener('familiar:layout', keepEnd);

  const tail = h('div', { class: 'tx-tail' });
  el.scroller.append(tail);
  // The messages Familiar holds are the last content of the chat (they scroll with it and cover nothing): after the working line, above the box.
  const queueList = h('div', { class: 'qi-list', id: 'cmp-queue-items', role: 'list', hidden: true });
  tail.append(queueList);
  /** The working line (and the compaction row) sits after what was sent and before what is still held. */
  const placeLine = (node) => {
    if (node.nextSibling !== queueList) tail.insertBefore(node, queueList);
    beat.look();
  };
  let paintWorking = () => {};

  let workingPhase;
  /** The line to show: the host's working state, or the one a send promised before the host had answered (`setHope`, from the composer). */
  const workingNow = () => ui.working || (ui.hope ? ui.hope : null);

  /** A send promises (on) or withdraws (off) the working line before the host has said anything; the host's own state, when it has one, wins. */
  function setHope(on) {
    ui.hope = on ? { since: Date.now(), phase: 'think' } : null;
    renderWorking();
  }

  /** A compaction is running (the host knows: it sent `/compact`): a row with the wavy line replaces the working line until the boundary arrives. */
  function setCompacting(on) {
    const next = Boolean(on);
    if (next === ui.compacting) return;
    ui.compacting = next;
    renderWorking();
  }

  /** The boundaries of the compactions Familiar started; the dividers on screen are drawn again when the list changes. */
  function setOwnCompactions(uuids) {
    if (uuids.length === ui.ownCompactions.size && uuids.every((u) => ui.ownCompactions.has(u))) return;
    ui.ownCompactions = new Set(uuids);
    list.rows.querySelectorAll('.tx-item.compact').forEach((node) => redraw(Number(node.dataset.i)));
  }

  function renderCompacting() {
    tail.querySelector('.working')?.remove();
    stopTimers();
    workingPhase = undefined;
    let row = tail.querySelector('.compacting-row');
    if (!row) row = h('div', { class: 'compacting-row', role: 'status' }, waveSpan('rule'), h('span', { class: 'label', text: t('trn.compacting') }), waveSpan('rule'));
    placeLine(row);
    list.syncNow();
    if (list.stick) list.scrollToEnd();
  }

  function renderWorking() {
    if (ui.compacting) {
      renderCompacting();
      return;
    }
    tail.querySelector('.compacting-row')?.remove();
    const kept = tail.querySelector('.working');
    const now = workingNow();
    // An append that finds the line already drawn for the same phase leaves it alone: drawing it again re-rolled the verb and restarted the dots on every append.
    if (kept && now && workingPhase === now.phase && tick !== undefined) {
      placeLine(kept);
      paintWorking();
      list.syncNow();
      if (list.stick) list.scrollToEnd();
      return;
    }
    kept?.remove();
    stopTimers();
    if (!now) return;
    workingPhase = now.phase;
    // The start is read at every paint: the line can stand over from one turn into the next (a queued message).
    const drawnAt = Date.now();
    const startedAt = () => (workingNow() && workingNow().since) || drawnAt;
    const verbs = copy.verbs.length ? copy.verbs : FALLBACK_COPY.verbs;
    let verb = now.phase === 'compact' ? t('work.compacting') : verbs[Math.floor(Math.random() * verbs.length)];
    const line = h('div', { class: 'working', role: 'status', 'aria-live': 'off' },
      h('span', { class: 'dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
      h('span', { class: 'verb' }),
      h('span', { class: 'elapsed' }),
      h('span', { class: 'tokens' }));
    const verbText = line.querySelector('.verb');
    const elapsedText = line.querySelector('.elapsed');
    const tokenText = line.querySelector('.tokens');
    const paint = () => {
      verbText.textContent = t('work.verb', { verb });
      elapsedText.textContent = format.duration(Date.now() - startedAt(), t);
      // `shown` is the CLI's own rounded figure (3.4k); it is drawn as written, never made to look exact.
      const { tokens, shown } = workingNow() || {};
      tokenText.textContent = tokens > 0 ? t('work.tokens', { n: shown || tokens.toLocaleString() }) : '';
    };
    paint();
    paintWorking = paint;
    placeLine(line);
    tick = setInterval(paint, 1000);
    if (now.phase !== 'compact') verbTimer = setInterval(() => { verb = verbs[Math.floor(Math.random() * verbs.length)]; paint(); }, VERB_MS);
    list.syncNow();
    if (list.stick) list.scrollToEnd();
  }

  function stopTimers() {
    if (tick !== undefined) clearInterval(tick);
    if (verbTimer !== undefined) clearInterval(verbTimer);
    tick = undefined;
    verbTimer = undefined;
  }

  /** The pending bubbles in the order they were sent: the oldest first, after the reply being written and ahead of the working line. */
  function placePending(bubble) {
    const last = [...tail.children].reverse().find((node) => node.classList.contains('pending') && node !== bubble) || tail.querySelector('.tx-live');
    if (last) last.after(bubble);
    else tail.prepend(bubble);
  }

  /** Draw item `index` again for a change the host made: the reader did nothing, so a view at the end stays there. */
  function redraw(index) {
    list.refresh(index, undefined, { host: true });
  }

  /** The view follows the end after the preview changed, unless the reader scrolled up. */
  function followPreview() {
    list.syncNow();
    if (list.stick) list.scrollToEnd();
  }

  /** The drawing of the preview on screen (live-tail.js) and its text: the host sends what comes after the part that stands. */
  let drawing;
  let previewText = '';
  const whole = (text, at) => (at ? previewText.slice(0, at) + text : text);

  /**
   * The reply being written, above the held messages and the working line. It is drawn from the session's screen until the transcript
   * holds it; an empty text removes it. `held`: the text stops before a table still being written, which a quiet line under it says.
   */
  function setPreview(text, held = false) {
    previewText = text;
    let node = tail.querySelector('.tx-live');
    if (drawing && (!text || drawing.box !== node)) {
      drawing.dispose();
      drawing = undefined;
    }
    if (!text) {
      if (!node) return;
      node.remove();
    } else {
      if (!node) {
        node = h('div', { class: 'tx-live', role: 'group', 'aria-label': t('trn.live') });
        tail.prepend(node);
      }
      drawing = drawing || liveTail(node, followPreview);
      drawing.show(text);
      if (held) node.dataset.held = t('trn.live.table');
      else delete node.dataset.held;
    }
    followPreview();
  }

  /** The pending removal of each bubble that is Sent and waits for its transcript message. */
  const sentTimers = new Map();
  /** The messages an item of the list holds: none of them gets a bubble again, whatever still speaks of it (the store of an earlier page answers after the list came). O(messages sent). */
  const recorded = new Set();

  /** The thumbnails the box held for each waiting message (picture number to data URL), kept for the later delivery updates that carry no pictures. */
  const pendingPics = new Map();

  /** The text of each waiting bubble, kept so it can be drawn again when the strings arrive (a chip's label is a string). */
  const pendingText = new Map();

  /** The text of a quote's button: "Show more" while cut, "Show less" while open. */
  const quoteLabel = (open) => t(open ? 'trn.collapseMsg' : 'trn.quote.more');

  /** The message text of a waiting bubble: the same view as a sent one, each picture token a chip (with its thumbnail when the box held one, without it otherwise). */
  function paintText(bubble, clientId) {
    const text = pendingText.get(clientId);
    if (text === undefined) return;
    const box = bubble.querySelector('.bubble-text');
    if (!copyReady()) box.replaceChildren();
    else if (itemRenderer) {
      repaintQuotes(box, quoteLabel, () => box.replaceChildren(...itemRenderer.pendingParts(text, pendingPics.get(clientId), clientId)));
      formats.enhance(box, { id: clientId });
    } else box.textContent = text;
  }

  /** True once the page has its strings (`transcript.init`): before that a delivery line stays empty, because a key must never be drawn in place of its text. */
  const copyReady = () => Object.keys(copy.strings).length > 0;

  /** The line under a waiting bubble: Sending, Queued, or Not sent with Retry. */
  function paintLine(bubble, clientId, state) {
    const line = bubble.querySelector('.delivery');
    line.replaceChildren();
    line.dataset.state = state;
    if (!copyReady()) return;
    if (state === 'sending') line.textContent = t('trn.send.sending');
    else if (state === 'queued') line.textContent = t('trn.send.queued');
    else if (state === 'unrecorded') line.textContent = t('trn.send.unrecorded');
    else if (state === 'failed' || state === 'unconfirmed') {
      line.append(h('span', { text: t(state === 'failed' ? 'trn.send.failed' : 'queue.unconfirmed') }), ' ', h('button', { type: 'button', class: 'link-button', 'data-act': 'retry', 'data-client': clientId, text: t('trn.retry') }),
        h('button', { type: 'button', class: 'mini-button report-link', 'data-report': 'composer', 'data-report-code': 'send.failed', 'aria-label': REPORT.reportLabel }));
    }
  }

  /** The strings arrived after a waiting bubble was drawn (the host sends the waiting messages as the page opens): draw its line and the queue bar again. */
  function repaintDeliveries() {
    for (const [clientId, bubble] of ui.delivery) {
      paintText(bubble, clientId);
      paintLine(bubble, clientId, bubble.dataset.state);
    }
  }

  /** A message typed in this panel and not yet in the transcript (FC-TRN-21): drawn under the list with its delivery line. */
  function setDelivery(clientId, state, text, pics) {
    let bubble = ui.delivery.get(clientId);
    if (state === 'gone') {
      removeDelivery(clientId);
      return;
    }
    // Sent is not the moment to go: the bubble stays, its line cleared, until the transcript message that replaces it is drawn (`settled`).
    // Unrecorded has no such message: its line says so for a moment, then the bubble goes.
    if (state === 'sent' || state === 'unrecorded') {
      if (!bubble) return;
      bubble.dataset.state = state;
      paintLine(bubble, clientId, state);
      const hold = state === 'unrecorded' ? UNRECORDED_HOLD_MS : /^\s*[/!]/.test(pendingText.get(clientId)) ? COMMAND_HOLD_MS : SENT_HOLD_MS;
      if (state === 'unrecorded' || !sentTimers.has(clientId)) {
        clearTimeout(sentTimers.get(clientId));
        sentTimers.set(clientId, setTimeout(() => removeDelivery(clientId), hold));
      }
      return;
    }
    if (recorded.has(clientId)) return;
    const created = !bubble;
    if (created) {
      bubble = h('div', { class: 'tx-item user pending', 'data-client': clientId }, h('div', { class: 'bubble' }, h('div', { class: 'bubble-text' })), h('div', { class: 'delivery' }));
      ui.delivery.set(clientId, bubble);
      placePending(bubble);
    }
    bubble.dataset.state = state;
    if (isObject(pics)) pendingPics.set(clientId, pics);
    if (typeof text === 'string') pendingText.set(clientId, text);
    paintText(bubble, clientId);
    paintLine(bubble, clientId, state);
    // Sending is a request to follow the conversation: a new bubble (or a Send now) snaps the view to the end in this task, instantly and even
    // when the reader had scrolled up, and again once the next frame's layout has settled (a late row height must not leave it under the composer).
    if (created || state === 'sending') snapToEnd();
    else if (list.stick) list.scrollToEnd();
  }

  function snapToEnd() {
    list.scrollToEnd();
    requestAnimationFrame(() => {
      if (list.stick) list.scrollToEnd();
    });
  }

  /** The items just given hold these waiting messages: they are drawn now and the bubbles, or the rows above the box, go in the same task, so no frame shows both or neither. */
  function settleDeliveries(ids) {
    if (!Array.isArray(ids) || !ids.length) return;
    for (const id of ids) recorded.add(id);
    if (queueView) queueView.settle(ids);
    if (!ids.some((id) => ui.delivery.has(id))) return;
    list.syncNow();
    for (const id of ids) removeDelivery(id);
    if (list.stick) list.scrollToEnd();
  }

  /** Remove the pending bubble of `clientId` (Sent, a send that was refused and whose text went back into the box, or an entry taken back). */
  function removeDelivery(clientId) {
    const bubble = ui.delivery.get(clientId);
    if (bubble) bubble.remove();
    ui.delivery.delete(clientId);
    clearTimeout(sentTimers.get(clientId));
    sentTimers.delete(clientId);
    pendingPics.delete(clientId);
    pendingText.delete(clientId);
  }

  /** The words of a search hit are marked inside the message with the CSS Custom Highlight API (no markup is added to the message), then released. */
  function markTerms(node, terms) {
    if (!terms.length || !window.CSS || !CSS.highlights || typeof Highlight !== 'function') return;
    const words = foldText.words(terms.join(' '));
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const starts = [];
    const nodes = [];
    let all = '';
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      starts.push(all.length);
      nodes.push(text);
      all += text.nodeValue;
    }
    const at = (offset) => {
      let lo = 0;
      let hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= offset) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    };
    const ranges = foldText.ranges(foldText.foldLoose(all), words).map(([start, end]) => {
      const first = at(start);
      const last = at(Math.max(start, end - 1));
      const range = document.createRange();
      range.setStart(nodes[first], start - starts[first]);
      range.setEnd(nodes[last], end - starts[last]);
      return range;
    });
    if (ranges.length) CSS.highlights.set(HIT_HIGHLIGHT, new Highlight(...ranges));
  }

  function clearJump() {
    window.clearTimeout(jumpTimer);
    if (window.CSS && CSS.highlights) CSS.highlights.delete(HIT_HIGHLIGHT);
    for (const node of el.rows.querySelectorAll('.tx-flash')) node.classList.remove('tx-flash');
  }

  /** Scroll so that the top of `node` clears the pinned prompt bar (it floats over the top of the list), when the bar covers it. */
  function clearPinned(node) {
    if (el.pinned.hidden) return;
    const covered = el.pinned.getBoundingClientRect().bottom - node.getBoundingClientRect().top;
    if (covered > 0) el.scroller.scrollTop = Math.max(0, el.scroller.scrollTop - covered - PINNED_GAP);
  }

  /**
   * Scroll to item `index` (the list asks the host for the window around it when it is not drawn yet), keep it clear of the pinned bar, flash it for
   * JUMP_MS and mark the words of a search hit inside it. Waits for the item to arrive. A flash is a tint of its own under reduced motion (motion.css).
   */
  function reveal(index, terms = []) {
    clearJump();
    list.scrollToIndex(index);
    let frames = 0;
    const flash = () => {
      const node = list.elementAt(index);
      const folded = node && node.classList.contains('folded');
      if (folded) {
        openFold(list.itemAt(index).fold.id, true);
        list.scrollToIndex(index);
      }
      if (folded || !(node && node.dataset.filled)) {
        if ((frames += 1) < MAX_REVEAL_FRAMES) requestAnimationFrame(flash);
        return;
      }
      clearPinned(node);
      requestAnimationFrame(() => clearPinned(node));
      node.classList.add('tx-flash');
      markTerms(node, terms);
      jumpTimer = window.setTimeout(clearJump, JUMP_MS);
    };
    requestAnimationFrame(flash);
  }

  /** Drop what is held for item `index`: the keys that are the index, or text whose first number is it (`3:0` a row, `n3` a notice). */
  function forgetIndex(state, index) {
    const held = (key) => (typeof key === 'number' ? key === index : Number((/\d+/.exec(key) || [])[0]) === index);
    for (const name of ['openGroups', 'closedGroups', 'openRows', 'unfolded', 'openBubbles', 'openTables']) {
      if (state[name]) for (const key of [...state[name].keys()]) if (held(key)) state[name].delete(key);
    }
  }

  /** `shift` older items now stand before the ones on screen: the drawn pictures and what the reader opened keep their item. O(entries held). */
  function shiftItemState(shift) {
    // A key is an item index, or text whose first number is one (`3:0` a row, `n3` a notice).
    const moved = (key) => (typeof key === 'number' ? key + shift : key.replace(/\d+/, (i) => String(Number(i) + shift)));
    ui.pics = new Map([...ui.pics].map(([key, value]) => [moved(key), value]));
    ui.owners = new Map([...ui.owners].map(([key, value]) => [moved(key), value]));
    for (const state of [ui, beforeFocus]) {
      if (!state) continue;
      for (const name of ['openGroups', 'closedGroups', 'unfolded', 'openBubbles', 'openTables']) if (state[name]) refill(state[name], [...state[name]].map(moved));
      refill(state.openRows, [...state.openRows].map(([key, value]) => [moved(key), value]));
    }
  }

  /** Put `entries` in place of the content of a Set or Map, which the Agents pane may hold a reference to. */
  function refill(held, entries) {
    held.clear();
    for (const entry of entries) {
      if (held instanceof Map) held.set(...entry);
      else held.add(entry);
    }
  }

  /**
   * Focus view (FC-TRN-10): every tool-call group and row closes, each stays as its header line and opens on request. What was open or
   * closed before is kept aside and comes back when it is turned off. Groups and rows are keyed by item index; the other keys of
   * `openGroups` (notices, shell output, compaction summaries, system notes) are not tool calls and stay as they are. O(entries held).
   */
  function setFocus(on) {
    if (on === ui.focus) return;
    ui.focus = on;
    const groups = [...ui.openGroups];
    const others = groups.filter((key) => typeof key !== 'number');
    if (on) {
      beforeFocus = { openGroups: new Set(groups), closedGroups: new Set(ui.closedGroups), openRows: new Map(ui.openRows) };
      refill(ui.openGroups, others);
      ui.closedGroups.clear();
      ui.openRows.clear();
    } else {
      const earlier = beforeFocus || { openGroups: new Set(), closedGroups: new Set(), openRows: new Map() };
      refill(ui.openGroups, [...others, ...[...earlier.openGroups].filter((key) => typeof key === 'number')]);
      refill(ui.closedGroups, earlier.closedGroups);
      refill(ui.openRows, earlier.openRows);
      beforeFocus = undefined;
    }
    list.refreshAll();
  }

  // ---------- the client's copy ----------

  /**
   * Draw the chat from the client's copy, before the host has said anything (docs/chat-panel/local-first.md). It never shows as working, waiting or
   * live; what a click asks for carries no epoch the host knows, so nothing is done on the word of an old copy. O(items held).
   */
  function showCopy(held) {
    stale = true;
    const saved = (panel.api && panel.api.getState() || {}).scroll;
    list.reset({ est: held.est, from: 0, items: [], scroll: null });
    for (const item of held.items) list.setItems(item.i, [item], false);
    ui.lastIndex = held.est.length - 1;
    list.stick = !isObject(saved) || saved.stick !== false;
    list.place(saved);
    list.syncNow();
    list.place(saved);
    showStatus('ready', held.est.length);
    replaying = true;
    for (const msg of [...held.facts, ...(held.session ? [held.session] : [])]) window.dispatchEvent(new MessageEvent('message', { data: msg }));
    replaying = false;
    noteTimer = setTimeout(() => {
      tail.prepend(h('div', { class: 'copy-note', role: 'status', text: t('trn.copy.from', { time: new Date(held.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) }) }));
      if (list.stick) list.scrollToEnd();
    }, COPY_NOTE_MS);
    window.dispatchEvent(new CustomEvent('familiar:copied'));
  }

  /** The host has given the list: what is on screen is no copy any more. True when it was one. */
  function endStale() {
    const was = stale;
    stale = false;
    dropCopyNote();
    return was;
  }

  function dropCopyNote() {
    clearTimeout(noteTimer);
    tail.querySelector('.copy-note')?.remove();
  }

  /** The items of the copy that lie before the ones the host just sent: it looks at those too, and sends the ones that differ. O(items held). */
  function recheck(before) {
    for (const { from, to } of list.heldBefore(before)) for (let at = from; at < to; at += WINDOW_ITEMS) recheckWindow(at, Math.min(to, at + WINDOW_ITEMS));
  }

  function recheckWindow(from, to) {
    rechecks.set(from, to);
    post('transcript.want', { epoch, from, to });
  }

  /** The host's answer may stop early (it reads at most so many bytes at once): the rest of the window is asked for too. */
  function recheckRest(from, count) {
    const to = rechecks.get(from);
    rechecks.delete(from);
    if (count > 0 && from + count < to) recheckWindow(from + count, to);
  }

  // ---------- messages from the host ----------

  const handlers = {
    'copies.drop': (msg) => chatCopy.drop(Array.isArray(msg.keys) ? msg.keys : [], msg.all === true).catch(() => undefined),
    // The chat line height changed: the scaled tokens go on the root, over the stylesheet's (the default clears them); the list measures again.
    'panel.lineHeight': (msg) => {
      const root = document.documentElement.style;
      const values = lineHeight.lineTokens(msg.percent / 100);
      for (const name of lineHeight.SCALED) root.removeProperty(`--familiar-${name}`);
      for (const [name, value] of Object.entries(values)) root.setProperty(`--familiar-${name}`, value);
      list.refreshAll();
    },
    'file.paths': (msg) => {
      gesture.setMultiCursor(msg.multiCursor);
      files.setPaths(msg);
    },
    'file.stat': (msg) => files.onStat(msg),
    'file.notice': (msg) => files.onNotice(msg),
    'agents.subItems': (msg) => agentSub.onItems(msg),
    'transcript.init'(raw) {
      if (isCopy(raw.copy)) copy = { strings: raw.copy.strings, verbs: Array.isArray(raw.copy.verbs) ? raw.copy.verbs : [] };
      // The host still reads the file: the copy on screen says more than an empty list.
      if (stale && raw.status === 'loading') return;
      const msg = chatCopy.readInit(raw);
      const wasStale = endStale();
      repaintDeliveries();
      if (queueView) queueView.refresh();
      // The older history arrived behind a list that shows the latest page: what the reader sees stays where it is, only the numbers move.
      const history = Number.isInteger(msg.history) ? msg.history : wasStale ? 0 : undefined;
      const place = history === undefined ? undefined : list.position();
      epoch = msg.epoch;
      seq = 0;
      rechecks.clear();
      ui.full.clear();
      if (history === undefined) {
        ui.pics.clear();
        ui.unfolded.clear();
        ui.openBubbles.clear();
        ui.openTables.clear();
        ui.openFolds.clear();
      } else shiftItemState(history);
      ui.more.clear();
      ui.large.clear();
      ui.limit.clear();
      ui.bookmarks = new Set(Array.isArray(msg.bookmarks) ? msg.bookmarks : []);
      ui.working = isObject(msg.working) ? msg.working : null;
      ui.live = msg.live === true;
      ui.lastIndex = msg.n - 1;
      showStatus(msg.status, msg.n);
      if (earlySession) sessionStates.session(earlySession);
      earlySession = undefined;
      let scroll = isObject(msg.scroll) ? msg.scroll : null;
      if (place) scroll = place.stick ? null : { anchor: place.anchor + history, offset: place.offset, stick: false };
      const met = wasStale && list.meet(msg);
      const asked = later;
      later = [];
      if (wasStale && !met) ui.pics.clear();
      if (!met) list.reset({ est: msg.est, from: msg.from, items: msg.items, scroll });
      else recheck(msg.from);
      for (const [type, payload] of met ? asked : []) post(type, { ...payload, epoch });
      settleDeliveries(msg.settled);
      setPreview(msg.preview || '', msg.previewHeld === true);
      renderWorking();
      todoHeader.set(msg.todos);
    },
    'transcript.todos'(msg) {
      todoHeader.set(msg.todos);
    },
    'transcript.items'(msg) {
      if (msg.epoch !== epoch) return;
      list.setItems(msg.from, chatCopy.readItems(msg).items);
      settleDeliveries(msg.settled);
      recheckRest(msg.from, msg.items.length);
    },
    'transcript.append'(raw) {
      if (raw.epoch !== epoch) return;
      if (raw.seq !== seq + 1) {
        post('ready');
        return;
      }
      const msg = chatCopy.readAppend(raw);
      seq = msg.seq;
      ui.lastIndex = msg.n - 1;
      const stuck = list.append(msg);
      // In the same task as the records are drawn: the preview never stands beside its record, nor goes before it.
      if (typeof msg.preview === 'string') {
        list.syncNow();
        setPreview(whole(msg.preview, msg.previewAt), msg.previewHeld === true);
      }
      settleDeliveries(msg.settled);
      showStatus(msg.n > 0 ? 'ready' : 'empty', msg.n);
      // A plugin's line alone is nothing new to read.
      if (!stuck && !(msg.items.length && msg.items.every((i) => i && i.k === 'plugin'))) el.dot.hidden = false;
      const reply = msg.items.find((i) => i && i.k === 'assistant' && i.last === 2);
      if (reply && stuck) announceReply(reply.md);
      if (workingNow()) renderWorking();
    },
    'transcript.pluginPanel'(msg) {
      pluginPanel.set(msg);
    },
    'transcript.preview'(msg) {
      if (typeof msg.text === 'string') setPreview(whole(msg.text, msg.at), msg.held === true);
    },
    'transcript.full'(msg) {
      if (msg.epoch !== epoch) return;
      const item = list.itemAt(msg.item);
      const key = item && (item.k === 'user' || item.k === 'assistant') ? `${msg.item}:msg` : `${msg.item}:${msg.row}${msg.part && msg.part !== 'out' ? `:${msg.part}` : ''}`;
      ui.full.set(key, msg.text);
      redraw(msg.item);
    },
    // A picture of a prompt: shrunk to a thumbnail off the page thread and put into every box that waits for it; no answer data means the transcript does not hold it.
    'transcript.imageData'(msg) {
      if (msg.epoch !== epoch || typeof msg.mime !== 'string' || typeof msg.data !== 'string') return;
      const key = `${msg.item}:${msg.n}`;
      thumbnailOfBase64(msg.mime, msg.data).then((url) => {
        if (!url || msg.epoch !== epoch) return;
        ui.pics.set(key, { url });
        for (const box of el.rows.querySelectorAll(`[data-pic="${key}"]`)) {
          box.classList.add('has-img');
          box.replaceChildren(h('img', { class: 'thumb-img', src: url, alt: '' }));
        }
      });
    },
    // The picture of a waiting bubble that was drawn without one (after a reload, or for an item the host held); a bubble that is gone gets nothing.
    'input.picture'(msg) {
      if (typeof msg.mime !== 'string' || typeof msg.data !== 'string') return;
      thumbnailOfBase64(msg.mime, msg.data).then((url) => {
        const bubble = url && ui.delivery.get(msg.clientId);
        if (!bubble) return;
        pendingPics.set(msg.clientId, { ...pendingPics.get(msg.clientId), [msg.n]: url });
        paintText(bubble, msg.clientId);
      });
    },
    'transcript.largePage'(msg) {
      if (msg.epoch !== epoch) return;
      const state = ui.large.get(msg.rec);
      if (!state || state.next !== msg.from) return;
      state.parts.push(msg.text);
      state.next = msg.next;
      state.total = msg.total;
      state.waiting = false;
      redraw(msg.item);
    },
    'transcript.rowsPage'(msg) {
      if (msg.epoch !== epoch) return;
      const fetched = ui.more.get(msg.item) || { rows: [], next: msg.from };
      if (fetched.next !== msg.from) return;
      fetched.rows.push(...msg.rows);
      fetched.next = msg.next;
      ui.more.set(msg.item, fetched);
      redraw(msg.item);
    },
    'composer.session'(msg) {
      if (copy === FALLBACK_COPY) earlySession = msg;
      else sessionStates.session(msg);
    },
    'transcript.status'(msg) {
      // A first load that failed says so over the client's copy too: that copy has no epoch the host knows, and would wait for news for ever.
      const failedLoad = stale && msg.status === 'error';
      if (failedLoad) dropCopyNote();
      if (failedLoad || msg.epoch === epoch) showStatus(msg.status, list.n, msg.note);
    },
    'transcript.working'(msg) {
      const working = isObject(msg.working) ? msg.working : null;
      const live = msg.live === true;
      // A new token count or start time changes the working line only: a group drawn again would fold what the reader unfolded.
      const changed = live !== ui.live || Boolean(working) !== Boolean(ui.working) || Boolean(working && working.phase !== ui.working.phase);
      ui.working = working;
      ui.live = live;
      if (changed) list.rows.querySelectorAll('.tx-item.group').forEach((node) => redraw(Number(node.dataset.i)));
      list.rows.querySelectorAll('.rewind').forEach((node) => {
        const off = Boolean(ui.working);
        const label = node.getAttribute('aria-label');
        if (off) node.setAttribute('aria-disabled', 'true');
        else node.removeAttribute('aria-disabled');
        node.title = off ? t('trn.act.off') : label;
      });
      renderWorking();
    },
    'transcript.reveal'(msg) {
      if (msg.epoch === epoch && msg.item < list.n) reveal(msg.item, Array.isArray(msg.terms) ? msg.terms.filter((term) => typeof term === 'string') : []);
    },
    'transcript.bookmarks'(msg) {
      const before = ui.bookmarks;
      ui.bookmarks = new Set(Array.isArray(msg.ids) ? msg.ids : []);
      // A bookmarked reply is never folded away.
      for (const [index, { item }] of list.cache) if (item.fold && before.has(item.id) !== ui.bookmarks.has(item.id)) list.refresh(index, undefined, { host: true });
      for (const node of el.rows.querySelectorAll('[data-act="bookmark"]')) paintBookmark(node, ui.bookmarks.has(node.dataset.id));
    },
    'transcript.copied'(msg) {
      if (msg.epoch === epoch) copied(msg.item, msg.ok);
    },
    'transcript.clipped'(msg) {
      copier.done(msg.ok);
    },
    async 'transcript.clipboard'(msg) {
      if (msg.epoch !== epoch || typeof msg.text !== 'string' || !Array.isArray(msg.pictures)) return;
      const ok = await writeMessage(msg);
      // The words alone, through the host, when the page may not write: the pictures are left behind.
      if (!ok && msg.text) clipQuietly(msg.text);
      if (msg.epoch === epoch) copied(msg.item, ok || Boolean(msg.text));
    },
    'transcript.rewindAsk'(msg) {
      if (msg.epoch === epoch) rewindDialog.ask(msg);
    },
    'command.view'(msg) {
      commandView.show(msg);
    },
    'command.loading'(msg) {
      commandView.loading(msg);
    },
    'transcript.rewindResult'(msg) {
      rewindDialog.result(msg);
    },
  };

  function copied(item, ok) {
    const node = list.elementAt(item);
    const button = node && node.querySelector('[data-act="copy"]');
    if (button) copier.show(button, ok);
  }

  const commandView = mountCommandView({ root: document.getElementById('panel'), post, t });
  const rewindDialog = mountRewind({ root: document.getElementById('panel'), post, t, announce: (text) => { live.textContent = text; } });

  // Before every other listener (capture): a reader's scroll whose event has not arrived yet counts before any handler of a message follows the end.
  window.addEventListener('message', () => list.catchUp(), true);

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!isObject(msg) || msg.v !== panel.protocol || typeof msg.type !== 'string') return;
    // What the page draws from its own copy comes through here as well: it is no news of the host.
    if (!replaying) chatCopy.onMessage(msg);
    if (Object.prototype.hasOwnProperty.call(handlers, msg.type)) handlers[msg.type](msg);
    else formats.message(msg);
  });

  /** A new reply is announced once, politely, while the view follows the end: its first words. */
  function announceReply(text) {
    live.textContent = text.replace(/\s+/g, ' ').slice(0, ANNOUNCE_CHARS);
  }

  // ---------- clicks (delegated) ----------

  const itemOf = (node) => {
    const item = node.closest('.tx-item');
    return item && item.dataset.i !== undefined ? Number(item.dataset.i) : -1;
  };

  /** `wasOpen`: the header said it was expanded. A group that runs is open by itself, so closing it is remembered apart (FC-CGP-01). */
  function toggleGroup(index, wasOpen) {
    if (wasOpen) {
      ui.openGroups.delete(index);
      ui.closedGroups.add(index);
    } else {
      ui.openGroups.add(index);
      ui.closedGroups.delete(index);
    }
    list.refresh(index, { kind: 'group', open: ui.openGroups.has(index) });
  }

  /**
   * The reader opened something in a group: it stays open when its last running call ends, which would fold a group that is open only because it
   * runs. A group the reader closed keeps its choice.
   */
  function holdGroup(index) {
    if (!ui.closedGroups.has(index)) ui.openGroups.add(index);
  }

  function toggleRow(index, row) {
    const item = list.itemAt(index);
    const found = item && item.rows ? [...ui.groupRows(item).drawable].find((r) => (r.ri !== undefined ? r.ri : -1) === row) : undefined;
    if (!found) return;
    const key = `${index}:${row}`;
    const open = ui.openRows.has(key) ? ui.openRows.get(key) : found.open === true && !ui.focus;
    ui.openRows.set(key, !open);
    if (!open) holdGroup(index);
    list.refresh(index, { kind: 'row', row, open: !open });
  }

  /** Show or hide the earlier lines of the run of closing lines `id`: every reply of it that the page holds is drawn again. O(items held). */
  function openFold(id, open) {
    keep(ui.openFolds, id, open);
    for (const [index, { item }] of list.cache) if (item.fold && item.fold.id === id) list.refresh(index);
  }

  /** Draw the bookmark button of a reply in state `on`: the solid green glyph, the pressed state, the label and tooltip. */
  function paintBookmark(node, on) {
    node.classList.toggle('on', on);
    node.setAttribute('aria-pressed', String(on));
    const label = t(on ? 'trn.bookmark.off' : 'trn.bookmark');
    node.setAttribute('aria-label', label);
    node.title = label;
  }

  const actions = {
    group: (target) => toggleGroup(itemOf(target), (target.closest('.group-head') || target).getAttribute('aria-expanded') === 'true' || target.classList.contains('collapse')),
    row: (target) => toggleRow(itemOf(target), Number(target.closest('[data-row]').dataset.row)),
    'compact-now': () => post('composer.compact'),
    'sign-in': () => post('login.signIn'),
    compact: (target) => {
      const key = `c${itemOf(target)}`;
      if (ui.openGroups.has(key)) ui.openGroups.delete(key);
      else ui.openGroups.add(key);
      list.refresh(itemOf(target));
    },
    fold: (target) => {
      const index = itemOf(target);
      const { id } = list.itemAt(index).fold;
      // The line that was clicked stays where it is; the others open above it.
      list.holdAt(index);
      openFold(id, !ui.openFolds.has(id));
    },
    'shell-part': (target) => {
      const key = `s${itemOf(target)}:${target.dataset.row}`;
      if (ui.openGroups.has(key)) ui.openGroups.delete(key);
      else ui.openGroups.add(key);
      list.refresh(itemOf(target));
    },
    notice: (target) => {
      const key = `n${itemOf(target)}`;
      if (ui.openGroups.has(key)) ui.openGroups.delete(key);
      else ui.openGroups.add(key);
      list.refresh(itemOf(target));
    },
    sysnote: (target) => {
      const { key } = target.closest('[data-key]').dataset;
      if (ui.openGroups.has(key)) ui.openGroups.delete(key);
      else {
        ui.openGroups.add(key);
        holdGroup(itemOf(target));
      }
      list.refresh(itemOf(target));
    },
    'quote-more': (target) => {
      toggleQuote(target, quoteLabel);
      list.schedule();
    },
    bubble: (target) => {
      const bubble = target.closest('.bubble');
      const open = !bubble.classList.contains('expanded');
      const index = itemOf(target);
      list.holdAt(index);
      keep(ui.openBubbles, index, open);
      showBubble(bubble, open);
      list.schedule();
    },
    // A reply is written by the page, formatted; a message, and a reply the page does not hold whole, by the host, and its check shows only once
    // the host says the text is on the clipboard (`transcript.copied`), never before.
    copy: (target) => {
      const source = replyOf(target);
      if (source) blockCopy.copyReply(target, source, 'rich');
      else post('transcript.copy', { epoch, item: itemOf(target) });
    },
    rewind: (target) => {
      if (target.getAttribute('aria-disabled') !== 'true') post('transcript.rewind', { epoch, item: itemOf(target) });
    },
    // The glyph shows the new state at once; the host's list (`transcript.bookmarks`) then confirms or corrects it.
    bookmark: (target) => {
      const on = !ui.bookmarks.has(target.dataset.id);
      if (on) ui.bookmarks.add(target.dataset.id);
      else ui.bookmarks.delete(target.dataset.id);
      paintBookmark(target, on);
      target.classList.remove('pop');
      void target.offsetWidth;
      target.classList.add('pop');
      target.addEventListener('animationend', () => target.classList.remove('pop'), { once: true });
      live.textContent = t(on ? 'trn.bookmarked' : 'bm.removed');
      post('transcript.bookmark', { epoch, id: target.dataset.id });
    },
    file: (target) => post('transcript.file', { epoch, item: itemOf(target), row: Number(target.dataset.row) }),
    full: (target) => {
      if (target.closest('.group-rows')) holdGroup(itemOf(target));
      post('transcript.full', { epoch, item: itemOf(target), row: Number(target.dataset.row), ...(target.dataset.part ? { part: target.dataset.part } : {}) });
    },
    plan: (target) => post('transcript.plan', { epoch, item: itemOf(target), row: Number(target.dataset.row) }),
    'view-image': (target) => post('transcript.view', { epoch, item: itemOf(target), n: Number(target.dataset.n) }),
    'more-rows': (target) => {
      const index = itemOf(target);
      const item = list.itemAt(index);
      if (!item) return;
      const view = ui.groupRows(item);
      ui.limit.set(index, view.limit + MORE_ROWS);
      const fetched = ui.more.get(index);
      const next = fetched ? fetched.next : item.parsed;
      // Rows already fetched are shown at once; when they run out, the next page is read from the file.
      if (view.drawable.length < view.limit + MORE_ROWS && next !== undefined && next < item.recs) post('transcript.rows', { epoch, item: index, from: next, to: next + ROWS_PAGE_RECORDS });
      list.refresh(index);
    },
    open: (target) => post('transcript.open', { epoch, item: itemOf(target) }),
    'large-more': (target) => {
      const rec = Number(target.dataset.rec);
      const state = ui.large.get(rec);
      if (!state || state.waiting || state.next === undefined) return;
      state.waiting = true;
      target.setAttribute('aria-disabled', 'true');
      ui.askLarge(itemOf(target), rec, state.next);
    },
    'more-out': (target) => {
      list.holdAt(itemOf(target));
      ui.unfolded.add(target.dataset.fold);
      if (target.closest('.group-rows')) holdGroup(itemOf(target));
      target.previousElementSibling.classList.remove('clipped');
      target.remove();
      list.schedule();
    },
    'table-more': (target) => {
      const open = target.getAttribute('aria-expanded') !== 'true';
      const index = itemOf(target);
      const at = [...target.closest('.tx-item').querySelectorAll('.table')].indexOf(target.closest('.table'));
      list.holdAt(index);
      keep(ui.openTables, `${index}:${at}`, open);
      showRows(target, open, t);
      list.schedule();
    },
    diff: (target) => post('transcript.openDiff', { id: target.dataset.id }),
    'agent-open': (target) => post('agents.transcript', { ref: target.dataset.id }),
    'agent-earlier': (target) => agentSub.earlier(target.dataset.id),
    retry: (target) => window.dispatchEvent(new CustomEvent('familiar:retry', { detail: { clientId: target.dataset.client } })),
  };

  // A line that opens and closes (tool row, notice, compaction line) takes the click from its text to its chevron (`.ui-hit`), never on the empty rest of
  // the line, and not at the end of a drag, a selection, the later clicks of a double click, or on a link or button inside it (those match their own
  // data-act first).
  const CLICK_SLOP = 4;
  const TOGGLES = new Set(['row', 'notice', 'sysnote', 'compact']);
  let pointerDown;
  el.scroller.addEventListener('pointerdown', (event) => {
    pointerDown = { x: event.clientX, y: event.clientY };
  }, true);
  /** True when the click ended a selection or a drag over `line`, or is the second click of a double click. A key press (detail 0) always counts. */
  function endsSelection(event, line) {
    if (event.detail === 0) return false;
    if (event.detail > 1) return true;
    if (pointerDown && Math.hypot(event.clientX - pointerDown.x, event.clientY - pointerDown.y) >= CLICK_SLOP) return true;
    if (event.target.closest('button')) return false; // the chevron itself is a deliberate target; a selection left in the line does not block it
    const selection = window.getSelection();
    return Boolean(selection && selection.rangeCount && !selection.isCollapsed && selection.containsNode(line, true));
  }

  el.scroller.addEventListener('click', (event) => {
    // A file link opens its path (file-links.js); the row or bubble around it does not also toggle.
    if (event.target.closest('.fpath[data-linked]')) return;
    const link = event.target.closest('a[data-url]');
    if (link) {
      event.preventDefault();
      const url = safeUrl(link.dataset.url);
      if (url) post('transcript.link', { url });
      return;
    }
    const note = event.target.closest('a[data-fn], a[data-fn-back]');
    if (note) {
      event.preventDefault();
      footnoteJump(note);
      return;
    }
    const target = event.target.closest('[data-act]');
    if (!target || !el.scroller.contains(target)) return;
    if (TOGGLES.has(target.dataset.act) && endsSelection(event, target.closest('.ui-hit') || target)) return;
    const act = actions[target.dataset.act];
    if (act) act(target);
    // A click of the mouse must not leave the focus on a reply's action button: the row shows on focus, and would stay shown after the pointer left.
    if (event.detail > 0 && target.matches('.actions-row button')) target.blur();
  });

  // The row under a user bubble (Rewind, time) exists only once the pointer or focus reached the message (DOM budget); a bubble is a tab stop, Rewind follows it in the order.
  const reachBubble = (event) => {
    const bubble = event.target.closest && event.target.closest('.tx-item.user .bubble');
    if (!bubble || bubble.closest('.pending')) return;
    itemRenderer.reachUser(bubble, list.itemAt(Number(bubble.parentElement.dataset.i)));
  };
  el.scroller.addEventListener('mouseover', reachBubble);
  el.scroller.addEventListener('focusin', reachBubble);

  el.latest.addEventListener('click', () => {
    list.scrollToEnd();
    el.scroller.focus({ preventScroll: true });
  });

  // ---------- selection toolbar: Copy, Quote (FC-CMP-13) and Side question for the text selected in the transcript ----------

  let sideQuestion;
  const token = (name) => Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(`--familiar-${name}`)) || 0;
  const selectionBar = mountSelectionBar({
    root, rows: el.rows, scroller: el.scroller, t, copy: clipQuietly, textOf: (selection) => files.selectionText(selection),
    composer: () => (window.familiarComposer && typeof window.familiarComposer.insertQuote === 'function' ? window.familiarComposer : undefined),
    side: () => sideQuestion,
    ensureIcon: panel.ensureIcon,
    gap: token('sel-gap'), margin: token('sel-margin'), inset: token('sel-caret-inset'),
  });

  // ---------- code size, theme, lifecycle ----------

  build();
  chatCopy.start(showCopy);
  watchCodeSize(el.scroller, filesAbort.signal);
  const unwatchTables = watchTables(document.body, t('tbl.region'));
  // The dialogs (Agents, Decisions) draw the same Markdown outside the list.
  const dialogCode = watchDialogCode({
    scroller: el.scroller, colour: (code, word) => colourer.colour(code, word), actions,
    openLink: (link) => {
      const url = safeUrl(link.dataset.url);
      if (url) post('transcript.link', { url });
    },
  });

  const beat = mountBeat({ protocol: panel.protocol });
  const themeWatcher = new MutationObserver(() => formats.themeChanged());
  themeWatcher.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('pagehide', () => {
    chatCopy.flush();
    beat.dispose();
    stopTimers();
    selectionBar.dispose();
    if (drawing) drawing.dispose();
    filesAbort.abort();
    themeWatcher.disconnect();
    unwatchTables();
    list.dispose();
    agentSub.dispose();
    formats.dispose();
    colourer.clear();
    ui.long.clear();
    dialogCode.dispose();
  });

  window.familiarTranscript = Object.freeze({ setFocus, setOwnCompactions, setCompacting, setContextLimit: (n) => { ui.contextLimit = Number.isFinite(n) && n > 0 ? n : undefined; }, setDelivery, removeDelivery, setHope, scrollToEnd: () => list.scrollToEnd(), isPrivate, drawPlan });
  // ---- E7b ---- The body of the Bookmarks pane: its replies are drawn with this page's Markdown renderer and highlighter.
  mountBookmarks({ panel, t, renderMarkdown, decorate: (node, key) => enhance(node, { id: key, i: key }) });
  // The side question popup (/btw): its answers use the same renderer and highlighter.
  sideQuestion = mountSideQuestion({ panel, t, copier, renderMarkdown, long: ui.long, decorate: (node, key) => enhance(node, { id: key, i: key }) });
  // ---- Wave 3 ---- The Agents pane (it shares the Bookmarks pane's slot) and the inline transcript of an Agent row.
  mountAgents({
    panel, t, renderMarkdown, openRows: ui.openRows, sessionTitle: () => (document.getElementById('title') || {}).textContent || '',
    // The agent's own tool calls are drawn by the transcript's group renderer, as one synthetic item with an index no list item has.
    renderTools: (rows, index) => {
      ui.openGroups.add(index);
      return itemRenderer.render({ i: index, k: 'tools', aside: true, rows, parsed: rows.length, recs: rows.length });
    },
  });
  // The session menu of the header and the Manage Directory dialog.
  mountSessionMenu({ root: document.getElementById('panel'), post, protocol: panel.protocol });
  // Report Issue: the dialog, the "Report" buttons next to errors and the page's own error reports.
  mountReport({ root: document.getElementById('panel'), post, protocol: panel.protocol });
  // The held queue above the box: the host's `queue.items`, one dashed item per message that waits for the end of the turn.
  queueView = mountQueue({ panel, t, ready: copyReady, onChange: () => {
    queueList.setAttribute('aria-label', t('queue.aria'));
    // A view at the end stays at the end; a reader who scrolled up is not moved.
    list.syncNow();
    if (list.stick) list.scrollToEnd();
  } });
  if (queueView) {
    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg && typeof msg === 'object' && msg.v === panel.protocol && msg.type === 'queue.items') queueView.onItems(msg);
    });
  }
  // The decision digest: the footer chip's count and the dialog that lists every question and decision of the session.
  const digest = mountDigest({ panel, t, renderMarkdown });
  if (digest) {
    // The inline cards: the host's rows (`digest.state`) and whether the digest is on (`digest.counts`). They send keys and indexes only.
    const cardText = (key, vars) => {
      const text = t(key, vars);
      return text === key ? '' : text;
    };
    digestCards = createDigestCards({ renderMarkdown, post, t: cardText, locale: navigator.language || 'en', openDialog: digest.open });
    const cardHandlers = { 'digest.state': (msg) => digestCards.onState(msg.rows), 'digest.counts': (msg) => digestCards.onCounts(msg) };
    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object' || msg.v !== panel.protocol || !Object.prototype.hasOwnProperty.call(cardHandlers, msg.type)) return;
      cardHandlers[msg.type](msg);
    });
  }
}());
