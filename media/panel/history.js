'use strict';
// Familiar chat panel, webview side: the History popover (contract FC-HDR-10). A search field and a list of past sessions under the
// title row; it is a combobox: the focus stays in the field, Up and Down move the highlighted row, Enter opens it, Escape closes.
// The host owns the list and the session ids: this page sends the words typed and the number of the row chosen, and shows what the
// host answers. Every string reaches the page as text (textContent, title, aria-label), never as markup.
(function history() {
  const bridge = window.familiarPanel;
  if (!bridge) return;
  const byId = (id) => document.getElementById(id);
  const el = { button: byId('history'), pop: byId('history-pop'), search: byId('history-search'), list: byId('history-list'), status: byId('history-status'), more: byId('history-more') };
  const DEBOUNCE_MS = 120;
  const OPTION_PREFIX = 'history-option-';

  /** Rows one press of Show more adds (the host's first page is the same size); a new query starts again at the first page. */
  const PAGE_ROWS = 100;
  let keepActive = false;
  let isOpen = false;
  let rows = [];
  let active = -1;
  let timer;

  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const fill = (template, vars) => template.replace(/\{(\w+)\}/g, (whole, name) => (Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole));
  const text = (name, vars = {}) => fill(el.pop.dataset[name] || '', vars);

  function setActive(index) {
    active = rows.length ? (index + rows.length) % rows.length : -1;
    for (const option of el.list.children) option.setAttribute('aria-selected', String(Number(option.dataset.n) === active));
    if (active < 0) {
      el.search.removeAttribute('aria-activedescendant');
      return;
    }
    el.search.setAttribute('aria-activedescendant', `${OPTION_PREFIX}${active}`);
    byId(`${OPTION_PREFIX}${active}`).scrollIntoView({ block: 'nearest' });
  }

  function option(row) {
    const item = document.createElement('li');
    item.className = 'history-option';
    item.id = `${OPTION_PREFIX}${row.n}`;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', 'false');
    item.dataset.n = String(row.n);
    item.title = row.folder;
    item.setAttribute('aria-label', [row.label, row.folder, row.time].filter(Boolean).join(', '));
    const label = document.createElement('span');
    label.className = 'history-label';
    label.textContent = row.label;
    const time = document.createElement('span');
    time.className = 'history-time';
    time.textContent = row.time;
    const folder = document.createElement('span');
    folder.className = 'history-folder';
    folder.textContent = row.folder;
    item.append(label, folder, time);
    return item;
  }

  function statusOf(msg) {
    if (msg.state === 'loading') return text('loading');
    if (msg.state === 'error') return text('error');
    if (msg.total === 0) return msg.query.trim() ? text('noMatch', { query: msg.query.trim() }) : text('empty');
    const count = msg.total === 1 ? text('countOne') : text('count', { n: msg.total });
    return msg.total > msg.rows.length ? `${count} · ${text('more', { n: msg.rows.length })}` : count;
  }

  /** The host's answer: only the one for what the field holds now counts (an older keystroke's answer arrives late). */
  function show(msg) {
    if (!isOpen || typeof msg.query !== 'string' || msg.query !== el.search.value || !Array.isArray(msg.rows)) return;
    rows = msg.rows.filter((row) => isObject(row) && Number.isInteger(row.n) && typeof row.label === 'string' && typeof row.time === 'string' && typeof row.folder === 'string');
    el.list.replaceChildren(...rows.map(option));
    el.list.hidden = rows.length === 0;
    el.status.textContent = statusOf(msg);
    if (msg.state === 'error') el.status.append(reportButton());
    el.more.hidden = !(msg.total > rows.length);
    setActive(keepActive ? Math.min(Math.max(active, 0), rows.length - 1) : 0);
    keepActive = false;
  }

  function reportButton() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'link-button report-link';
    button.setAttribute('data-report', 'history');
    button.setAttribute('aria-label', 'Report this problem');
    return button;
  }

  function open() {
    isOpen = true;
    rows = [];
    el.search.value = '';
    el.list.replaceChildren();
    el.status.textContent = '';
    el.more.hidden = true;
    el.pop.hidden = false;
    el.button.setAttribute('aria-expanded', 'true');
    el.search.focus();
    bridge.post('history.open');
  }

  function close(restoreFocus) {
    if (!isOpen) return;
    isOpen = false;
    window.clearTimeout(timer);
    el.pop.hidden = true;
    el.button.setAttribute('aria-expanded', 'false');
    bridge.post('history.close');
    if (restoreFocus) el.button.focus();
  }

  function choose(n) {
    if (!Number.isInteger(n) || n < 0 || n >= rows.length) return;
    isOpen = false;
    window.clearTimeout(timer);
    el.pop.hidden = true;
    el.button.setAttribute('aria-expanded', 'false');
    bridge.post('history.choose', { n });
    el.button.focus();
  }

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!isObject(msg) || msg.v !== bridge.protocol) return;
    if (msg.type === 'history') show(msg);
    else if (msg.type === 'history.toggle') (isOpen ? close(true) : open());
  });

  el.button.addEventListener('click', () => (isOpen ? close(true) : open()));
  el.search.addEventListener('input', () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => bridge.post('history.query', { query: el.search.value }), DEBOUNCE_MS);
  });
  el.more.addEventListener('mousedown', (event) => event.preventDefault());
  el.more.addEventListener('click', () => {
    keepActive = true;
    bridge.post('history.query', { query: el.search.value, rows: rows.length + PAGE_ROWS });
    el.search.focus();
  });
  el.search.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') setActive(active + 1);
    else if (event.key === 'ArrowUp') setActive(active - 1);
    else if (event.key === 'Enter') choose(active);
    else if (event.key === 'Escape') close(true);
    else return;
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
