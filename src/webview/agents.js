'use strict';
// Familiar chat panel, webview side: the Agents pane (contract FC-AGT-01 to 03, ours; the owner added the live figures and the last action
// of each row on 2026-12-22). It lists the main agent, every sub-agent (helpers indented under the one that started them) and, in a
// second section, every background command; the selected row shows its prompt and tool calls (an agent) or its output (a command).
// The pane shares one slot with the Bookmarks pane: opening one closes the other. It talks to the host only through the typed
// `agents.*` messages (src/core/agents-protocol.js); a row is named by its opaque `ref`. Every string reaches the page as text. The
// elapsed time of a running row is counted here between two answers (one timer, only while the pane is open and something runs).
// Time: O(rows drawn) per answer; at most ROWS_PAGE rows are drawn until "Show earlier agents" adds a page.
const { h } = require('./dom');
const { tallyText } = require('./render');
const format = require('../core/panel-format');

const ROWS_PAGE = 200;
const TICK_MS = 1000;
const CALLS_PAGE = 50;
const FINISHED = new Set(['done', 'failed', 'stopped']);

/** `{ open(), close(), isOpen() }`. `t` is the page's copy lookup (an unknown key gives nothing, never the raw key). */
function mountAgents({ panel, t: lookup }) {
  const t = (key, vars) => {
    const text = lookup(key, vars);
    return text === key ? '' : text;
  };
  const pane = document.getElementById('agents-pane');
  const body = document.getElementById('agents-body');
  const root = document.getElementById('panel');
  const closeButton = document.getElementById('agents-close');
  if (!pane || !body || !root || !panel) return undefined;
  const { post } = panel;

  const ui = { open: false, rows: [], rowsAt: 0, selected: undefined, detail: undefined, output: undefined, limit: ROWS_PAGE, calls: CALLS_PAGE, tick: undefined, running: 0, wantFocus: false };
  const nodes = new Map();

  const live = h('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  const list = h('div', { class: 'agt-list', role: 'list' });
  const empty = h('p', { class: 'agt-empty', role: 'status', hidden: true });
  const detail = h('div', { class: 'agt-detail', role: 'region', hidden: true });
  body.append(list, empty, detail, live);

  const rowOf = (ref) => ui.rows.find((r) => r.ref === ref);
  const stateWord = (row) => t(row.kind === 'main' ? `agt.main.${row.state}` : `agt.state.${row.state}`);
  const labelOf = (row) => (row.kind === 'main' ? t('agt.main') : row.label);

  /** The text of a row's title: "label: task" for an agent, the command for a command. */
  function titleOf(row) {
    if (row.kind === 'main') return t('agt.main');
    if (row.kind === 'command') return row.task || row.label;
    return row.task ? `${row.label}: ${row.task}` : row.label;
  }

  /** The right-hand figures: tokens, tools and time joined by a dot, a missing figure left out; a command shows its time and state. */
  function tallyOf(row, now) {
    const ms = row.ms === undefined ? undefined : row.state === 'running' ? row.ms + (now - ui.rowsAt) : row.ms;
    if (row.kind === 'main') return ms === undefined ? '' : format.duration(ms, t);
    if (row.kind === 'command') return [ms === undefined ? '' : format.duration(ms, t), t(`agt.cmd.state.${row.state}`)].filter(Boolean).join(' · ');
    return tallyText({ tokens: row.tokens, tools: row.tools, ms }, t);
  }

  function rowNode(row) {
    const tally = h('span', { class: 'agt-tally', text: tallyOf(row, Date.now()) });
    const title = h('span', { class: `agt-title${row.kind === 'command' ? ' code-text' : ''}`, title: titleOf(row), text: titleOf(row) });
    const last = row.last ? h('span', { class: 'agt-last muted', title: row.last, text: t('agt.last', { text: row.last }) }) : undefined;
    const node = h('button', {
      type: 'button', class: `agt-row${last ? ' two' : ''}`, 'data-ref': row.ref, 'data-kind': row.kind, 'data-state': row.state,
      'aria-current': String(row.ref === ui.selected), tabindex: '-1',
      'aria-label': t('agt.row.aria', { label: row.kind === 'command' ? row.label : labelOf(row), state: stateWord(row) }),
    }, h('span', { class: 'agt-mark', 'data-state': row.state, 'aria-hidden': 'true' }), h('span', { class: 'agt-main' }, title, last), tally);
    // The indent is a custom property set through the CSSOM (the page's policy refuses a style attribute).
    if (row.depth > 1) node.style.setProperty('--agt-depth', String(row.depth - 1));
    return node;
  }

  function sectionHeader() {
    return h('div', { class: 'agt-section', role: 'presentation', text: t('agt.bg') });
  }

  function renderList() {
    // Drawing replaces the rows: the focus returns to the same row, so an update never takes it away from a keyboard user.
    const focused = list.contains(document.activeElement) && document.activeElement.dataset ? document.activeElement.dataset.ref : undefined;
    nodes.clear();
    const drawn = ui.rows.slice(0, ui.limit);
    const kids = [];
    let section = false;
    for (const row of drawn) {
      if (row.kind === 'command' && !section) {
        section = true;
        kids.push(sectionHeader());
      }
      const node = rowNode(row);
      nodes.set(row.ref, node);
      kids.push(node);
    }
    if (ui.rows.length > drawn.length) kids.push(h('button', { type: 'button', class: 'link-button agt-more', 'data-act': 'more', text: t('agt.earlier') }));
    list.replaceChildren(...kids);
    if (focused && nodes.has(focused)) nodes.get(focused).focus();
    const stops = [...nodes.values()];
    const current = nodes.get(ui.selected) || stops[0];
    for (const node of stops) node.tabIndex = node === current ? 0 : -1;
    empty.hidden = ui.running > 0 || ui.rows.some((r) => r.kind !== 'main');
    empty.textContent = t('agt.empty');
  }

  /** Update the figures of the running rows only (the one-second tick). */
  function tickFigures() {
    const now = Date.now();
    for (const row of ui.rows) {
      const node = nodes.get(row.ref);
      if (!node || (row.state !== 'running' && row.state !== 'working')) continue;
      node.querySelector('.agt-tally').textContent = tallyOf(row, now);
    }
  }

  function startTick() {
    if (ui.tick === undefined && ui.open) ui.tick = setInterval(tickFigures, TICK_MS);
  }

  function stopTick() {
    if (ui.tick !== undefined) clearInterval(ui.tick);
    ui.tick = undefined;
  }

  // ---------- the detail ----------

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
    const actions = [];
    if (info.canOpen) actions.push(h('button', { type: 'button', class: 'agt-btn', 'data-act': 'transcript', text: t('agt.transcript') }));
    if (actions.length) kids.push(h('div', { class: 'agt-actions' }, actions));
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

  function renderDetail() {
    const row = rowOf(ui.selected);
    detail.hidden = !row || row.kind === 'main';
    detail.replaceChildren();
    if (detail.hidden) return;
    detail.setAttribute('aria-label', t('agt.detail.aria'));
    const info = ui.detail && ui.detail.ref === row.ref ? ui.detail : undefined;
    const kids = row.kind === 'command' ? commandDetail(row) : info ? agentDetail(row, info) : [h('p', { class: 'muted', text: '…' })];
    detail.append(...kids.flat().filter(Boolean));
  }

  function select(ref, { focus = false } = {}) {
    if (!rowOf(ref)) return;
    const changed = ui.selected !== ref;
    ui.selected = ref;
    if (changed) {
      ui.detail = undefined;
      ui.output = undefined;
      ui.calls = CALLS_PAGE;
    }
    for (const [key, node] of nodes) {
      node.setAttribute('aria-current', String(key === ref));
      node.tabIndex = key === ref ? 0 : -1;
    }
    if (focus && nodes.get(ref)) nodes.get(ref).focus();
    renderDetail();
    if (changed) askDetail();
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
      if (row.kind !== 'main' && before.get(row.ref) === 'running' && FINISHED.has(row.state)) live.textContent = t('agt.finished', { label: row.label });
    }
  }

  function onRows(msg) {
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
      const info = ui.detail;
      // A running agent's detail is read again only when its tool count moved (it reads the whole file); a command's output each answer.
      if (row.kind === 'command' && row.state === 'running') askDetail();
      else if (row.kind === 'agent' && row.state === 'running' && info && info.total !== row.tools) askDetail();
    }
    renderDetail();
    if (ui.wantFocus && nodes.size) {
      ui.wantFocus = false;
      [...nodes.values()][0].focus();
    }
    if (ui.rows.some((r) => r.state === 'running' || r.state === 'working')) startTick();
    else stopTick();
  }

  const handlers = {
    'agents.show': () => open(),
    'agents.rows': onRows,
    'agents.detail'(msg) {
      if (msg.ref !== ui.selected) return;
      ui.detail = msg;
      renderDetail();
    },
    'agents.outputText'(msg) {
      if (msg.ref !== ui.selected) return;
      ui.output = msg;
      renderDetail();
    },
  };

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object' || msg.v !== panel.protocol || !Object.prototype.hasOwnProperty.call(handlers, msg.type)) return;
    handlers[msg.type](msg);
  });

  // ---------- opening and closing ----------

  function open() {
    if (ui.open) return;
    const bookmarks = document.getElementById('pane');
    if (bookmarks && !bookmarks.hidden) document.getElementById('pane-close').click();
    ui.open = true;
    pane.hidden = false;
    root.dataset.pane = 'open';
    ui.limit = ROWS_PAGE;
    post('agents.open', { open: true });
    list.setAttribute('aria-label', t('agt.list.aria'));
    renderList();
    ui.wantFocus = true;
  }

  /** `restore`: put the focus back on the chip that opened the pane. */
  function close({ restore = false, keepSlot = false } = {}) {
    if (!ui.open) return;
    ui.open = false;
    pane.hidden = true;
    if (!keepSlot) root.dataset.pane = 'closed';
    stopTick();
    post('agents.open', { open: false });
    if (restore) {
      const chip = document.getElementById('cmp-agents');
      if (chip && !chip.hidden) chip.focus();
    }
  }

  closeButton.addEventListener('click', () => close({ restore: true }));
  pane.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      close({ restore: true });
      return;
    }
    const current = event.target.closest && event.target.closest('.agt-row');
    if (!current || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const all = [...nodes.values()];
    const at = all.indexOf(current);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : Math.max(0, Math.min(all.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)));
    event.preventDefault();
    for (const node of all) node.tabIndex = node === all[next] ? 0 : -1;
    all[next].focus();
  });

  list.addEventListener('click', (event) => {
    const more = event.target.closest('[data-act="more"]');
    if (more) {
      ui.limit += ROWS_PAGE;
      renderList();
      return;
    }
    const node = event.target.closest('.agt-row');
    if (node) select(node.dataset.ref, { focus: true });
  });

  detail.addEventListener('click', (event) => {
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
  });

  // The Bookmarks pane took the slot: this pane leaves without clearing the slot's mark (the Bookmarks pane has just set it).
  window.addEventListener('familiar:pane', (event) => {
    if (event.detail && event.detail.open) close({ keepSlot: true });
  });
  window.addEventListener('pagehide', stopTick);

  return { open, close, isOpen: () => ui.open };
}

module.exports = { mountAgents };
