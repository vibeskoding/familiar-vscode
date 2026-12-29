'use strict';
// Familiar chat panel, webview side: the History popover (contract FC-HDR-10), a list of the messages of THIS chat. A search field and a
// list under the title row; it is a combobox: the focus stays in the field, Up and Down move the highlighted row, Enter jumps to the message,
// Escape closes and gives the focus back to the History button, or, when Find (the keybinding) opened the popover, to where it was.
// With no words the list holds the user's own messages, newest first; with words it holds the user's messages and the assistant's
// replies that contain them, each with a "You" or "AI" marker and a snippet with the hit marked.
// The host owns the index and the search (the page holds only pages of the transcript): this page sends the words typed, the number of rows it
// wants and the entry index of the row chosen, and shows what the host answers, live. Every string reaches the page as text (textContent, title,
// aria-label), never as markup; a hit is marked with <mark> elements built from ranges, not from the text.
(function history() {
  const bridge = window.familiarPanel;
  if (!bridge) return;
  const byId = (id) => document.getElementById(id);
  const el = { button: byId('history'), pop: byId('history-pop'), search: byId('history-search'), list: byId('history-list'), status: byId('history-status') };
  const DEBOUNCE_MS = 150;
  const OPTION_PREFIX = 'history-option-';
  const SVG = 'http://www.w3.org/2000/svg';
  const ELLIPSIS = '…';

  /** Rows one request adds; the host's first page is the same size. The next page is asked for when the end of the list is scrolled near. */
  const PAGE_ROWS = 100;
  /** How many row heights before the end of the list the next page is asked for. */
  const PREFETCH_ROWS = 6;
  let isOpen = false;
  let rows = [];
  let active = -1;
  let timer;
  let shownQuery = '';
  let asked = 0;
  let more = false;
  /** What had the focus when the keybinding opened the popover; undefined when the History button did. */
  let origin;

  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const fill = (template, vars) => template.replace(/\{(\w+)\}/g, (whole, name) => (Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole));
  const text = (name, vars = {}) => fill(el.pop.dataset[name.replace(/-(\w)/g, (_, c) => c.toUpperCase())] || '', vars);
  const isPair = (pair) => Array.isArray(pair) && pair.length === 2 && Number.isInteger(pair[0]) && Number.isInteger(pair[1]);
  const isRow = (row) => isObject(row) && Number.isInteger(row.n) && Number.isInteger(row.i) && (row.role === 'you' || row.role === 'ai') && typeof row.label === 'string'
    && typeof row.time === 'string' && typeof row.tip === 'string' && Number.isInteger(row.pics) && Array.isArray(row.marks) && row.marks.every(isPair);

  /** The highlighted row shows once the keys move or words are typed (Enter then jumps to it), never because the popover opened (owner, 2026-12-25). */
  const showActive = (on) => { el.pop.dataset.keys = String(on); };

  /** Highlights the row at `index`; an index outside the rows highlights none, and Enter then opens none. */
  function setActive(index, { scroll = true } = {}) {
    active = index < rows.length ? index : -1;
    for (const option of el.list.children) option.setAttribute('aria-selected', String(Number(option.dataset.n) === active));
    if (active < 0) {
      el.search.removeAttribute('aria-activedescendant');
      return;
    }
    el.search.setAttribute('aria-activedescendant', `${OPTION_PREFIX}${active}`);
    if (scroll) byId(`${OPTION_PREFIX}${active}`).scrollIntoView({ block: 'nearest' });
  }

  /** One row on (`by` 1) or back (-1), around the ends; with none highlighted, the first or the last. */
  function stepActive(by) {
    setActive(active < 0 && by < 0 ? rows.length - 1 : (active + by + rows.length) % rows.length);
  }

  /** The label of a row: the snippet with its marked ranges as <mark> children and an ellipsis where the text goes on. */
  function labelOf(row) {
    const label = document.createElement('span');
    label.className = 'history-label';
    if (row.lead) label.append(ELLIPSIS);
    let at = 0;
    for (const [start, end] of row.marks) {
      if (start < at || end > row.label.length || end <= start) continue;
      label.append(row.label.slice(at, start));
      const mark = document.createElement('mark');
      mark.textContent = row.label.slice(start, end);
      label.append(mark);
      at = end;
    }
    label.append(row.label.slice(at));
    if (row.trail) label.append(ELLIPSIS);
    return label;
  }

  function picsOf(row) {
    const pics = document.createElement('span');
    pics.className = 'history-pics';
    const title = row.pics === 1 ? text('pics') : text('pics-n', { n: row.pics });
    pics.title = title;
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(SVG, 'use');
    if (bridge.ensureIcon) bridge.ensureIcon('image');
    use.setAttribute('href', '#ci-image');
    svg.append(use);
    pics.append(svg);
    return pics;
  }

  function option(row, mode) {
    const item = document.createElement('li');
    item.className = 'ui-row history-option';
    item.id = `${OPTION_PREFIX}${row.n}`;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', 'false');
    item.dataset.n = String(row.n);
    item.dataset.i = String(row.i);
    item.dataset.role = row.role;
    item.title = row.tip;
    const who = row.role === 'you' ? text('you') : text('ai');
    item.setAttribute('aria-label', [mode === 'search' ? who : '', row.label, row.pics ? text('pics') : '', row.time].filter(Boolean).join(', '));
    const parts = [];
    if (mode === 'search') {
      const role = document.createElement('span');
      role.className = 'history-role';
      role.textContent = who;
      parts.push(role);
    }
    parts.push(labelOf(row));
    if (row.pics) parts.push(picsOf(row));
    const time = document.createElement('span');
    time.className = 'history-time';
    time.textContent = row.time;
    parts.push(time);
    item.append(...parts);
    return item;
  }

  function statusOf(msg) {
    if (msg.state === 'loading') return text('loading');
    if (msg.state === 'error') return text('error');
    if (msg.rows.length === 0 && msg.state === 'searching') return text('searching', { n: 0 });
    if (msg.rows.length === 0) return msg.query.trim() ? text('no-match', { query: msg.query.trim() }) : text('empty');
    if (msg.state === 'searching') return text('searching', { n: msg.rows.length });
    if (msg.more) return text('count-more', { n: msg.rows.length });
    return msg.rows.length === 1 ? text('count-one') : text('count', { n: msg.rows.length });
  }

  /** Ask for the next page when the end of the list is near (or the list does not fill its box), once for each size. */
  function wantMore() {
    if (!isOpen || !more || asked > rows.length) return;
    const first = el.list.firstElementChild;
    const rowHeight = first ? first.getBoundingClientRect().height : 0;
    const near = el.list.scrollHeight - el.list.scrollTop - el.list.clientHeight <= PREFETCH_ROWS * rowHeight;
    if (!near && el.list.scrollHeight > el.list.clientHeight) return;
    asked = rows.length + PAGE_ROWS;
    bridge.post('history.query', { query: el.search.value, rows: asked });
  }

  /** The host's last answer, and the list that stays still under the pointer: rows added at the end move none, a new message on top moves all. */
  let answer;
  const still = bridge.steady(el.pop, () => show(answer));
  const movesRows = (next) => rows.some((row, k) => !next[k] || next[k].i !== row.i);

  /** The host's answer: only the one for what the field holds now counts (an older keystroke's answer arrives late). */
  function show(msg) {
    if (!isOpen || typeof msg.query !== 'string' || msg.query !== el.search.value || !Array.isArray(msg.rows)) return;
    const fresh = msg.query !== shownQuery;
    answer = msg;
    if (still.holds(() => !fresh && movesRows(msg.rows.filter(isRow)))) {
      el.status.textContent = statusOf(msg);
      return;
    }
    const keep = !fresh && active >= 0 && rows[active] ? rows[active].i : -1;
    const wasAt = active;
    rows = msg.rows.filter(isRow);
    more = msg.more === true;
    const top = el.list.scrollTop;
    el.list.replaceChildren(...rows.map((row) => option(row, msg.mode)));
    el.list.scrollTop = fresh ? 0 : top;
    el.list.hidden = rows.length === 0;
    el.status.textContent = statusOf(msg);
    if (msg.state === 'error') el.status.append(reportButton());
    shownQuery = msg.query;
    if (fresh) asked = 0;
    const kept = keep < 0 ? -1 : rows.findIndex((row) => row.i === keep);
    const at = fresh ? 0 : kept >= 0 ? kept : Math.min(Math.max(wasAt, 0), rows.length - 1);
    setActive(el.pop.dataset.keys === 'true' ? at : -1, { scroll: fresh || kept < 0 });
    wantMore();
  }

  function reportButton() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mini-button report-link';
    button.setAttribute('data-report', 'history');
    button.setAttribute('aria-label', 'Report this problem');
    return button;
  }

  const popup = { isOpen: () => isOpen, close: () => close(false), contains: (node) => el.pop.contains(node) || el.button.contains(node) };

  /** `from` is where the focus goes back to; without it, the History button. */
  function open(from) {
    // A modal popup makes the rest of the panel inert: History would open behind it, with no focus.
    if (el.button.closest('[inert]')) return;
    origin = from;
    bridge.opened(popup);
    still.closed();
    isOpen = true;
    rows = [];
    more = false;
    asked = 0;
    shownQuery = '';
    el.search.value = '';
    showActive(false);
    el.list.replaceChildren();
    el.status.textContent = '';
    el.pop.hidden = false;
    bridge.placePopover(el.pop, el.button);
    el.button.setAttribute('aria-expanded', 'true');
    el.search.focus();
    bridge.post('history.open');
  }

  function returnFocus() {
    const usable = origin && origin !== document.body && origin.isConnected && !origin.closest('[hidden], [inert]');
    (usable ? origin : el.button).focus();
  }

  function close(restoreFocus) {
    if (!isOpen) return;
    isOpen = false;
    window.clearTimeout(timer);
    el.pop.hidden = true;
    el.button.setAttribute('aria-expanded', 'false');
    bridge.post('history.close');
    if (restoreFocus) returnFocus();
  }

  /** Jump to the message of row `n`: the popover closes and the host tells the transcript where to scroll. */
  function choose(n) {
    const row = rows.find((r) => r.n === n);
    if (!row) return;
    isOpen = false;
    window.clearTimeout(timer);
    el.pop.hidden = true;
    el.button.setAttribute('aria-expanded', 'false');
    bridge.post('history.choose', { i: row.i });
    el.button.focus();
  }

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!isObject(msg) || msg.v !== bridge.protocol) return;
    if (msg.type === 'history') show(msg);
    else if (msg.type === 'history.toggle') (isOpen ? close(true) : open(document.activeElement));
  });

  el.button.addEventListener('click', () => {
    origin = undefined;
    if (isOpen) close(true);
    else open();
  });
  el.search.addEventListener('input', () => {
    showActive(el.search.value !== '');
    if (el.search.value === '') setActive(-1);
    window.clearTimeout(timer);
    timer = window.setTimeout(() => bridge.post('history.query', { query: el.search.value }), DEBOUNCE_MS);
  });
  el.list.addEventListener('scroll', wantMore, { passive: true });
  el.search.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') showActive(true);
    if (event.key === 'ArrowDown') {
      stepActive(1);
      if (active === rows.length - 1) wantMore();
    } else if (event.key === 'ArrowUp') {
      stepActive(-1);
    } else if (event.key === 'Enter') {
      choose(active);
    } else if (event.key === 'Escape') {
      close(true);
    } else {
      return;
    }
    event.preventDefault();
  });
  el.list.addEventListener('mousedown', (event) => event.preventDefault());
  el.list.addEventListener('click', (event) => {
    const item = event.target instanceof Element ? event.target.closest('.history-option') : null;
    if (item) choose(Number(item.dataset.n));
  });
  el.pop.addEventListener('focusout', (event) => {
    if (!(event.relatedTarget instanceof Node) || (!el.pop.contains(event.relatedTarget) && event.relatedTarget !== el.button)) close(false);
  });
  document.addEventListener('pointerdown', (event) => {
    if (isOpen && event.target instanceof Node && !el.pop.contains(event.target) && !el.button.contains(event.target)) close(false);
  });
}());
