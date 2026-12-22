'use strict';
// Familiar chat panel, webview side: the Agents popup (a centred modal dialog; owner request of 2026-12-22, a deviation from the side pane
// of contract FC-AGT-01). It lists the main agent, every sub-agent (helpers indented under the agent that started them, running first,
// finished ones muted) and, in a second list, every background command (read-only). Choosing a row opens its detail under it: the prompt
// and tool calls of an agent, the output of a command. The dialog is built on the first open, so a page that never opens it pays no DOM.
// It talks to the host only through the typed `agents.*` messages (src/core/agents-protocol.js); a row is named by its opaque `ref`. Every
// string reaches the page as text. Updates are reconciled by ref (a row node is patched, never rebuilt), so a second-by-second update
// neither flickers nor takes the focus; the elapsed time of a running row is counted here between two host answers, and nothing in the
// update path reads layout. Modal: the rest of the panel is `inert` while the dialog is open, Tab wraps inside it, Esc and a click on the
// backdrop close it, and the focus returns to the control that opened it. Time: O(rows drawn) per answer; at most ROWS_PAGE rows are
// drawn until "Show earlier agents" adds a page (every row stays reachable).
const { h, markup } = require('./dom');
const { svg } = require('../core/panel-icons');
const { tallyText } = require('./render');
const format = require('../core/panel-format');

const ROWS_PAGE = 200;
const TICK_MS = 1000;
const CALLS_PAGE = 50;
const FINISHED = new Set(['done', 'failed', 'stopped']);
const FOCUSABLE = 'button:not([disabled]):not([aria-disabled="true"]):not([tabindex="-1"]), [tabindex="0"]';

/** `{ open(), close(), isOpen() }`. `t` is the page's copy lookup (an unknown key gives nothing, never the raw key). */
function mountAgents({ panel, t: lookup }) {
  const t = (key, vars) => {
    const text = lookup(key, vars);
    return text === key ? '' : text;
  };
  const root = document.getElementById('panel');
  if (!root || !panel) return undefined;
  const { post } = panel;

  const ui = { open: false, rows: [], rowsAt: 0, selected: undefined, detail: undefined, output: undefined, limit: ROWS_PAGE, calls: CALLS_PAGE, tick: undefined, running: 0, opener: undefined, wantFocus: false, detailSig: '' };
  /** Row entries by ref: `{ item, button, name, task, last, tally, cache }`. */
  const entries = new Map();
  let dom;

  const rowOf = (ref) => ui.rows.find((r) => r.ref === ref);
  const stateWord = (row) => t(row.kind === 'main' ? `agt.main.${row.state}` : `agt.state.${row.state}`);
  const nameOf = (row) => (row.kind === 'main' ? t('agt.main') : row.kind === 'command' ? row.task || row.label : row.label);
  const taskOf = (row) => (row.kind === 'agent' ? row.task : '');

  /** The figures at the right: elapsed time first, then tokens and tools; a command shows its time and state. A missing figure is left out with its dot. */
  function tallyOf(row, now) {
    const ms = row.ms === undefined ? undefined : row.state === 'running' || row.state === 'working' ? row.ms + (now - ui.rowsAt) : row.ms;
    const time = ms === undefined ? '' : format.duration(ms, t);
    if (row.kind === 'main') return time;
    if (row.kind === 'command') return [time, t(`agt.cmd.state.${row.state}`)].filter(Boolean).join(' · ');
    return [time, tallyText({ tokens: row.tokens, tools: row.tools }, t)].filter(Boolean).join(' · ');
  }

  // ---------- building (once, on the first open) ----------

  function build() {
    const title = h('h2', { class: 'agt-title', id: 'agents-title', text: t('agt.title') });
    const count = h('span', { class: 'agt-count', hidden: true });
    // The icon is fixed path data (panel-icons.js), set through the page's one markup helper like every other icon.
    const close = h('button', { type: 'button', class: 'icon-button agt-close', 'aria-label': t('agt.close'), title: t('agt.close') }, markup(h('span', { class: 'glyph', 'aria-hidden': 'true' }), svg('close')));
    const head = h('div', { class: 'agt-head' }, title, count, close);
    const listA = h('div', { class: 'agt-list', role: 'list', 'aria-label': t('agt.list.aria') });
    const heading = h('h3', { class: 'agt-section', text: t('agt.bg'), hidden: true });
    const listC = h('div', { class: 'agt-list', role: 'list', 'aria-label': t('agt.bg') });
    const more = h('button', { type: 'button', class: 'link-button agt-more', 'data-act': 'more', text: t('agt.earlier'), hidden: true });
    const empty = h('p', { class: 'agt-empty', role: 'status', text: t('agt.empty'), hidden: true });
    const live = h('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
    const scroll = h('div', { class: 'agt-scroll' }, empty, listA, heading, listC, more);
    const dialog = h('div', { class: 'agt-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'agents-title', tabindex: '-1' }, head, scroll, live);
    const layer = h('div', { class: 'agt-layer', hidden: true }, dialog);
    root.append(layer);
    dom = { layer, dialog, count, close, listA, listC, heading, more, empty, live, scroll };
    wire();
  }

  function wire() {
    const { layer, dialog, close, scroll } = dom;
    close.addEventListener('click', () => closeDialog());
    // A click on the backdrop closes; a press that started inside the dialog (a text selection that ends outside) does not.
    let pressedBackdrop = false;
    layer.addEventListener('pointerdown', (event) => { pressedBackdrop = event.target === layer; });
    layer.addEventListener('click', (event) => {
      if (event.target === layer && pressedBackdrop) closeDialog();
      pressedBackdrop = false;
    });
    dialog.addEventListener('keydown', onKey);
    scroll.addEventListener('click', onClick);
  }

  function onKey(event) {
    if (event.key === 'Tab') {
      const stops = [...dom.dialog.querySelectorAll(FOCUSABLE)].filter((node) => !node.hidden && !node.closest('[hidden]'));
      if (!stops.length) {
        event.preventDefault();
        dom.dialog.focus();
        return;
      }
      const first = stops[0];
      const last = stops[stops.length - 1];
      const at = document.activeElement;
      if (event.shiftKey && (at === first || at === dom.dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && at === last) {
        event.preventDefault();
        first.focus();
      }
      return;
    }
    const current = event.target.closest && event.target.closest('.agt-row');
    if (!current || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const all = [...dom.dialog.querySelectorAll('.agt-row')];
    const at = all.indexOf(current);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : Math.max(0, Math.min(all.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)));
    event.preventDefault();
    for (const node of all) node.tabIndex = node === all[next] ? 0 : -1;
    all[next].focus();
  }

  function onClick(event) {
    if (event.target.closest('[data-act="more"]')) {
      ui.limit += ROWS_PAGE;
      renderList();
      return;
    }
    const button = event.target.closest('.agt-row');
    if (button) {
      select(button.dataset.ref);
      return;
    }
    const target = event.target.closest('[data-act]');
    const row = rowOf(ui.selected);
    if (!target || !row) return;
    const act = target.dataset.act;
    if (act === 'transcript') post('agents.transcript', { ref: row.ref });
    else if (act === 'terminal') post('composer.terminal');
    else if (act === 'calls-earlier') {
      ui.calls += CALLS_PAGE;
      renderDetail();
    } else if (act === 'output-refresh') post('agents.output', { ref: row.ref, ...(ui.output ? { bytes: ui.output.bytes } : {}) });
    else if (act === 'output-earlier' && ui.output) post('agents.output', { ref: row.ref, bytes: Math.max(ui.output.bytes * 4, ui.output.bytes + 1) });
  }

  // ---------- the rows (reconciled by ref) ----------

  function makeEntry(row) {
    const name = h('span', { class: 'agt-name' });
    const task = h('span', { class: 'agt-task' });
    const last = h('span', { class: 'agt-last muted', hidden: true });
    const tally = h('span', { class: 'agt-tally' });
    const mark = h('span', { class: 'agt-mark', 'aria-hidden': 'true' });
    const button = h('button', { type: 'button', class: 'agt-row', 'data-ref': row.ref, 'aria-expanded': 'false', tabindex: '-1' }, mark, h('span', { class: 'agt-main' }, h('span', { class: 'agt-line' }, name, task), last), tally);
    const item = h('div', { class: 'agt-item', role: 'listitem' }, button);
    return { item, button, mark, name, task, last, tally, cache: {} };
  }

  /** Set `node[prop]` only when the value changed: an unchanged row costs no DOM write. */
  function put(entry, key, node, prop, value) {
    if (entry.cache[key] === value) return;
    entry.cache[key] = value;
    node[prop] = value;
  }

  function patch(entry, row, now) {
    const kind = row.kind === 'command' ? ' code-text' : '';
    put(entry, 'name', entry.name, 'textContent', nameOf(row));
    put(entry, 'task', entry.task, 'textContent', taskOf(row));
    put(entry, 'cls', entry.name, 'className', `agt-name${kind}`);
    put(entry, 'lastText', entry.last, 'textContent', row.last ? t('agt.last', { text: row.last }) : '');
    put(entry, 'lastHidden', entry.last, 'hidden', !row.last);
    put(entry, 'tally', entry.tally, 'textContent', tallyOf(row, now));
    entry.button.dataset.state = row.state;
    entry.button.dataset.kind = row.kind;
    entry.mark.dataset.state = row.state;
    put(entry, 'aria', entry.button, 'ariaLabel', t('agt.row.aria', { label: row.kind === 'main' ? t('agt.main') : nameOf(row), state: stateWord(row) }));
    entry.button.setAttribute('aria-expanded', String(row.ref === ui.selected));
    entry.item.style.setProperty('--agt-depth', String(Math.max(0, row.depth - 1)));
  }

  /** Make `container` hold exactly the `wanted` nodes, in order, moving only what is out of place. O(nodes). */
  function place(container, wanted) {
    let cursor = container.firstChild;
    for (const node of wanted) {
      if (node === cursor) cursor = cursor.nextSibling;
      else container.insertBefore(node, cursor);
    }
    while (cursor) {
      const next = cursor.nextSibling;
      cursor.remove();
      cursor = next;
    }
  }

  function renderList() {
    if (!dom) return;
    const focused = dom.dialog.contains(document.activeElement) && document.activeElement.dataset ? document.activeElement.dataset.ref : undefined;
    const now = Date.now();
    const drawn = ui.rows.slice(0, ui.limit);
    const only = drawn.length === 1 && drawn[0].kind === 'main';
    const agents = [];
    const commands = [];
    const keep = new Set();
    for (const row of drawn) {
      if (only) break;
      let entry = entries.get(row.ref);
      if (!entry) {
        entry = makeEntry(row);
        entries.set(row.ref, entry);
      }
      keep.add(row.ref);
      patch(entry, row, now);
      (row.kind === 'command' ? commands : agents).push(entry.item);
    }
    for (const ref of [...entries.keys()]) if (!keep.has(ref)) entries.delete(ref);
    place(dom.listA, agents);
    place(dom.listC, commands);
    dom.heading.hidden = commands.length === 0;
    dom.listC.hidden = commands.length === 0;
    dom.listA.hidden = agents.length === 0;
    dom.empty.hidden = !only && ui.rows.some((r) => r.kind !== 'main');
    dom.more.hidden = ui.rows.length <= drawn.length;
    dom.count.hidden = ui.running <= 0;
    dom.count.textContent = String(ui.running);
    const current = entries.get(focused) || entries.get(ui.selected) || entries.values().next().value;
    for (const entry of entries.values()) entry.button.tabIndex = entry === current ? 0 : -1;
    if (focused && entries.has(focused) && document.activeElement !== entries.get(focused).button) entries.get(focused).button.focus();
  }

  /** The one-second tick: only the figures of the drawn running rows change; unchanged text is not written. */
  function tickFigures() {
    const now = Date.now();
    for (const row of ui.rows) {
      const entry = entries.get(row.ref);
      if (entry && (row.state === 'running' || row.state === 'working')) put(entry, 'tally', entry.tally, 'textContent', tallyOf(row, now));
    }
  }

  function startTick() {
    if (ui.tick === undefined && ui.open) ui.tick = setInterval(tickFigures, TICK_MS);
  }

  function stopTick() {
    if (ui.tick !== undefined) clearInterval(ui.tick);
    ui.tick = undefined;
  }

  // ---------- the detail (inside the chosen row's item) ----------

  function stopBlock(row) {
    if (row.state !== 'running' || row.kind === 'main') return undefined;
    const reason = h('p', { class: 'agt-stop-reason muted', id: 'agt-stop-reason', text: t('agt.stop.off') });
    const stop = h('button', { type: 'button', class: 'agt-btn danger', 'aria-disabled': 'true', 'aria-describedby': 'agt-stop-reason', text: t('agt.stop') });
    const terminal = h('button', { type: 'button', class: 'link-button', 'data-act': 'terminal', text: t('agt.terminal') });
    return h('div', { class: 'agt-stop' }, h('div', { class: 'agt-actions' }, stop, terminal), reason);
  }

  function callsBlock(info) {
    const calls = info.calls;
    const shownFrom = Math.max(0, calls.length - ui.calls);
    const rows = calls.slice(shownFrom).map((c) => h('div', { class: 'agt-call' }, h('span', { class: 'agt-call-kind muted', text: t(`tool.kind.${c.kind}`) }), h('span', { class: 'agt-call-target', title: c.target, text: c.target })));
    return [
      h('div', { class: 'agt-label muted', text: t('agt.calls') }),
      shownFrom > 0 ? h('button', { type: 'button', class: 'link-button', 'data-act': 'calls-earlier', text: t('agt.calls.earlier', { n: shownFrom }) }) : undefined,
      rows.length ? h('div', { class: 'agt-calls', role: 'list' }, rows) : h('p', { class: 'muted', text: t('agt.calls.none') }),
    ];
  }

  function agentDetail(row, info) {
    const kids = [h('div', { class: 'agt-label muted', text: t('agt.prompt') }), h('pre', { class: 'agt-prompt', tabindex: '0', text: info.prompt === null ? t('agt.prompt.none') : info.prompt }), ...callsBlock(info)];
    if (info.canOpen) kids.push(h('div', { class: 'agt-actions' }, h('button', { type: 'button', class: 'agt-btn', 'data-act': 'transcript', text: t('agt.transcript') })));
    kids.push(stopBlock(row));
    return kids;
  }

  function commandDetail(row) {
    const out = ui.output && ui.output.ref === row.ref ? ui.output : undefined;
    const kids = [h('div', { class: 'agt-label muted', text: t('agt.output') })];
    if (!out) kids.push(h('p', { class: 'muted', text: '…' }));
    else if (out.state === 'gone') kids.push(h('p', { class: 'muted', text: t('agt.output.gone') }));
    else if (out.state === 'none') kids.push(h('p', { class: 'muted', text: t('agt.output.none') }));
    else {
      if (out.more) kids.push(h('button', { type: 'button', class: 'link-button', 'data-act': 'output-earlier', text: t('agt.output.earlier') }));
      kids.push(h('pre', { class: 'agt-output code-text', tabindex: '0', 'aria-label': t('agt.output'), text: out.text.replace(/\n$/, '') }));
    }
    kids.push(h('div', { class: 'agt-actions' }, h('button', { type: 'button', class: 'agt-btn', 'data-act': 'output-refresh', text: t('agt.output.refresh') })), stopBlock(row));
    return kids;
  }

  /** The shape of the detail: when it is unchanged only the text of a command's output is patched, so a live output keeps its scroll position. */
  function detailSignature(row) {
    const info = ui.detail && ui.detail.ref === row.ref ? ui.detail : undefined;
    const out = ui.output && ui.output.ref === row.ref ? ui.output : undefined;
    return [row.ref, row.kind, row.state === 'running', info ? `${info.calls.length}:${info.canOpen}:${info.prompt}` : '-', ui.calls, out ? `${out.state}:${out.more}:${out.bytes}` : '-'].join('|');
  }

  let detailNode;
  function renderDetail() {
    if (detailNode) {
      detailNode.remove();
      detailNode = undefined;
    }
    ui.detailSig = '';
    const row = rowOf(ui.selected);
    const entry = row && entries.get(row.ref);
    if (!row || !entry || row.kind === 'main') return;
    const info = ui.detail && ui.detail.ref === row.ref ? ui.detail : undefined;
    const kids = row.kind === 'command' ? commandDetail(row) : info ? agentDetail(row, info) : [h('p', { class: 'muted', text: '…' })];
    detailNode = h('div', { class: 'agt-detail', role: 'region', 'aria-label': t('agt.detail.aria') }, ...kids.flat().filter(Boolean));
    entry.item.append(detailNode);
    ui.detailSig = detailSignature(row);
  }

  /** Redraw the detail only when its shape changed; otherwise patch the output text in place. */
  function refreshDetail() {
    const row = rowOf(ui.selected);
    if (!row || row.kind === 'main') {
      renderDetail();
      return;
    }
    if (detailNode && detailSignature(row) === ui.detailSig) {
      const pre = detailNode.querySelector('.agt-output');
      const out = ui.output && ui.output.ref === row.ref ? ui.output : undefined;
      if (pre && out && pre.textContent !== out.text.replace(/\n$/, '')) pre.textContent = out.text.replace(/\n$/, '');
      return;
    }
    renderDetail();
  }

  function select(ref) {
    if (!rowOf(ref)) return;
    const same = ui.selected === ref;
    ui.selected = same ? undefined : ref;
    ui.detail = undefined;
    ui.output = undefined;
    ui.calls = CALLS_PAGE;
    for (const [key, entry] of entries) entry.button.setAttribute('aria-expanded', String(key === ui.selected));
    renderDetail();
    if (!same) askDetail();
  }

  function askDetail() {
    const row = rowOf(ui.selected);
    if (!row || row.kind === 'main') return;
    if (row.kind === 'command') post('agents.output', { ref: row.ref, ...(ui.output && ui.output.ref === row.ref ? { bytes: ui.output.bytes } : {}) });
    else post('agents.detail', { ref: row.ref });
  }

  // ---------- messages ----------

  function announce(previous) {
    const before = new Map(previous.map((r) => [r.ref, r.state]));
    for (const row of ui.rows) {
      if (row.kind !== 'main' && before.get(row.ref) === 'running' && FINISHED.has(row.state)) dom.live.textContent = t('agt.finished', { label: nameOf(row) });
    }
  }

  function onRows(msg) {
    if (!dom) return;
    const previous = ui.rows;
    ui.rows = msg.rows;
    ui.rowsAt = Date.now();
    ui.running = msg.running;
    announce(previous);
    if (!rowOf(ui.selected)) {
      ui.selected = undefined;
      ui.detail = undefined;
      ui.output = undefined;
    }
    renderList();
    const row = rowOf(ui.selected);
    if (row) {
      // A running agent's detail is read again only when its tool count moved (it reads the whole file); a command's output each answer.
      if (row.kind === 'command' && row.state === 'running') askDetail();
      else if (row.kind === 'agent' && row.state === 'running' && ui.detail && ui.detail.total !== row.tools) askDetail();
    }
    refreshDetail();
    if (ui.wantFocus && entries.size) {
      ui.wantFocus = false;
      [...entries.values()][0].button.focus();
    } else if (ui.wantFocus && !dom.empty.hidden) {
      ui.wantFocus = false;
    }
    if (ui.rows.some((r) => r.state === 'running' || r.state === 'working')) startTick();
    else stopTick();
  }

  const handlers = {
    'agents.show': () => openDialog(),
    'agents.rows': onRows,
    'agents.detail'(msg) {
      if (msg.ref !== ui.selected) return;
      ui.detail = msg;
      refreshDetail();
    },
    'agents.outputText'(msg) {
      if (msg.ref !== ui.selected) return;
      ui.output = msg;
      refreshDetail();
    },
  };

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object' || msg.v !== panel.protocol || !Object.prototype.hasOwnProperty.call(handlers, msg.type)) return;
    handlers[msg.type](msg);
  });

  // ---------- opening and closing ----------

  /** The panel's own regions go inert while the dialog is open: no focus, no click and no assistive-technology reach outside it. */
  const setInert = (on) => {
    for (const child of root.children) if (child !== dom.layer) child.inert = on;
  };

  function onDocKey(event) {
    // Esc closes even when the focus is not inside the dialog (it is on the body after a click on the backdrop's edge).
    if (event.key === 'Escape') {
      event.preventDefault();
      closeDialog();
    }
  }

  function openDialog() {
    if (ui.open) return;
    if (!dom) build();
    ui.opener = document.activeElement && document.activeElement !== document.body ? document.activeElement : undefined;
    ui.open = true;
    dom.layer.hidden = false;
    setInert(true);
    ui.limit = ROWS_PAGE;
    ui.wantFocus = true;
    post('agents.open', { open: true });
    renderList();
    dom.dialog.focus();
    document.addEventListener('keydown', onDocKey);
  }

  function closeDialog() {
    if (!ui.open) return;
    ui.open = false;
    dom.layer.hidden = true;
    setInert(false);
    stopTick();
    document.removeEventListener('keydown', onDocKey);
    post('agents.open', { open: false });
    // Back to the control that opened it (the chip, or the box when the Command menu row did); the chip may have left the footer meanwhile.
    const chip = document.getElementById('cmp-agents');
    const target = ui.opener && ui.opener.isConnected && !ui.opener.hidden ? ui.opener : chip && !chip.hidden ? chip : document.getElementById('cmp-text');
    ui.opener = undefined;
    if (target && typeof target.focus === 'function') target.focus();
  }

  // The Bookmarks pane opens from the header, which is inert while the dialog is open; a programmatic open still closes the dialog.
  window.addEventListener('familiar:pane', (event) => {
    if (event.detail && event.detail.open) closeDialog();
  });
  window.addEventListener('pagehide', stopTick);

  return { open: openDialog, close: closeDialog, isOpen: () => ui.open };
}

module.exports = { mountAgents };
