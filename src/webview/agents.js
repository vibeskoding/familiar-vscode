'use strict';
// Familiar chat panel, webview side: the Agents popup, a centred modal dialog with three views (owner request of 2026-12-22; measurements of
// contract section 19, LC-320 to LC-336):
//   list:   one line per row (state by the colour of its mark, a command by its icon): the main agent, the running sub-agents as a tree and the
//           running background commands; the finished ones of both fold away behind their count;
//   detail: one agent (a header with its status, time, tokens, tool calls, type, model and mode; a Report section: the report clamped to five
//           lines with "Show as written", or one line that says it is still working or ended without one; a collapsible Prompt section; one
//           row of actions: "Open transcript" and, while it runs, "Stop in terminal"), one background command (the output box) or the main
//           agent (a summary);
//   trace:  the agent's own transcript, 1000 wide: its prompt clamped to three lines, its tool calls drawn by the transcript's own row renderer,
//           then the report and its time.
// The dialog is built on the first open (the page at rest holds none of it). It talks to the host only through the typed `agents.*` messages
// (src/core/agents-protocol.js): a row is named by its opaque `ref`. Every string reaches the page as text; the one markup is the closed-list
// Markdown renderer's output (the report). Updates are patched in place (rows by ref, the header's text, an output box's text), never rebuilt,
// so a second-by-second update does not flicker or take the focus; the elapsed time of a running row is counted here between two answers, and
// nothing in the update path reads layout (the output box keeps its end in view with CSS alone). Modal: the rest of the panel is `inert`, Tab
// wraps, Esc and a click on the backdrop close, the focus returns to the opener. Time: O(rows drawn) per answer, at most ROWS_PAGE drawn until
// "Show earlier agents".
const { h, markup } = require('./dom');
const { svg } = require('../core/panel-icons');
const { createLongText, markdownInto } = require('./long-text');
const format = require('../core/panel-format');

const ROWS_PAGE = 200;
const TICK_MS = 1000;
const FINISHED = new Set(['done', 'failed', 'stopped']);
const FOCUSABLE = 'button:not([disabled]):not([aria-disabled="true"]):not([tabindex="-1"]), [tabindex="0"]';
/** A report or prompt that is surely longer than its clamp (five or three lines): decided from the text, so no layout is read. */
const LONG_CHARS = 280;
const LONG_LINES = 5;
/** Item numbers of the trace view's synthetic tool group: far above any real item index, one per visit, so open rows never collide with the list's. */
const TRACE_ITEM_BASE = 1000000000;

/**
 * `{ open(), close(), isOpen() }`. `t` is the page's copy lookup (an unknown key gives nothing, never the raw key); `renderMarkdown(source)` the
 * closed-list renderer; `renderTools(rows, index)` the transcript's group renderer for a synthetic item; `openRows` the transcript's open-row Map;
 * `sessionTitle()` the name of the session.
 */
function mountAgents({ panel, t: lookup, renderMarkdown, renderTools, openRows, sessionTitle }) {
  const t = (key, vars) => {
    const text = lookup(key, vars);
    return text === key ? '' : text;
  };
  const root = document.getElementById('panel');
  if (!root || !panel) return undefined;
  const { post } = panel;

  const ui = {
    open: false, view: 'list', done: { agents: false, tasks: false }, ref: undefined, rows: [], rowsAt: 0, limit: ROWS_PAGE, running: 0, tick: undefined, opener: undefined, wantFocus: false, returnRef: undefined,
    detail: undefined, output: undefined, raw: false, reportOpen: false, promptOpen: false, outputOpen: true, bodySig: undefined,
    trace: { ref: undefined, rows: [], from: 0, total: 0, state: 'loading', index: TRACE_ITEM_BASE, promptOpen: false, asked: 0 },
  };
  /** Row entries by ref: `{ item, button, mark, name, task, sub, time, tokens, cache }`. */
  const entries = new Map();
  let dom;
  let traceCounter = 0;
  /** A report of any length is drawn in parts near the view of the dialog; its code is coloured by the page's dialog observer. */
  const longText = createLongText();
  const reportInto = (box, source) => markdownInto(box, source, { long: longText, render: renderMarkdown, key: `${ui.view}:${ui.ref}`, root: dom.scroll });

  const rowOf = (ref) => ui.rows.find((r) => r.ref === ref);
  const stateWord = (row) => t(row.kind === 'main' ? `agt.main.${row.state}` : `agt.state.${row.state}`);
  const nameOf = (row) => (row.kind === 'main' ? sessionTitle() || t('agt.main') : row.kind === 'command' ? row.label || row.task : row.task || row.label);
  const plural = (n, one, many) => t(n === 1 ? one : many, { n });
  const isRunning = (row) => row.state === 'running' || row.state === 'working';
  /** The state in words, with the exit code of a failed command: for the tooltip and the spoken name only, the row shows a colour. */
  const stateText = (row) => join([stateWord(row), row.exit === undefined ? '' : t('agt.exit', { n: row.exit })]);
  const elapsed = (row, now) => (row.ms === undefined ? undefined : isRunning(row) ? row.ms + (now - ui.rowsAt) : row.ms);
  const timeOf = (row, now) => (elapsed(row, now) === undefined ? '' : format.duration(elapsed(row, now), t));
  const tokensOf = (row) => (row.tokens === undefined ? '' : t('agt.tokens', { n: format.tokens(row.tokens, t) }));
  const join = (parts) => parts.filter(Boolean).join(' · ');
  const icon = (name) => markup(h('span', { class: 'glyph', 'aria-hidden': 'true' }), svg(name));

  /** What the main row says beside its name: "{model} · {n} tokens in context" (an absent part is left out with its dot). */
  const subOf = (row) => (row.kind !== 'main' ? '' : join([row.model, row.ctx === undefined ? '' : t('agt.tokens.ctx', { n: format.figure(row.ctx, t) })]));
  /** The kind of a command, spoken and in the tooltip: its icon alone says it on screen. */
  const kindOf = (row) => (row.kind === 'command' ? t('agt.kind.shell') : '');
  const commandIcon = () => markup(h('span', { class: 'glyph agt-kind', title: t('agt.kind.shell') }), svg('terminal'));

  /** The tooltip of a row: the whole title (a command: what it runs), then its kind, state and tokens. The time is left out: it moves every second. */
  function tipOf(row) {
    const full = row.kind === 'command' && row.task && row.task !== row.label ? `${row.label}\n${row.task}` : nameOf(row);
    return `${full}\n${join([kindOf(row), stateText(row), subOf(row) || tokensOf(row)])}`;
  }

  const mark = (state) => h('span', { class: 'agt-mark', 'data-state': state, 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));

  // ---------- building (once, on the first open) ----------

  function build() {
    const close = h('button', { type: 'button', class: 'icon-button agt-close', 'aria-label': t('agt.close'), title: t('agt.close') }, icon('close'));
    const title = h('h2', { class: 'agt-title', id: 'agents-title', text: t('agt.title') });
    const subtitle = h('p', { class: 'agt-subtitle' });
    const headList = h('div', { class: 'agt-head agt-head-list' }, title, subtitle);
    const back = h('button', { type: 'button', class: 'icon-button agt-back', 'aria-label': t('agt.back'), title: t('agt.back') }, icon('chevron-right'));
    const dMark = mark('done');
    const dTitle = h('h2', { class: 'agt-title agt-title-detail', id: 'agents-detail-title' });
    const meta1 = h('p', { class: 'agt-meta' });
    const meta2 = h('p', { class: 'agt-meta' });
    const headDetail = h('div', { class: 'agt-head agt-head-detail', hidden: true }, back, dMark, dTitle, meta1, meta2);

    const heading = h('h3', { class: 'agt-section', hidden: true });
    const listA = h('div', { class: 'agt-list', role: 'list', 'aria-label': t('agt.list.aria') });
    const listC = h('div', { class: 'agt-list agt-list-tasks', role: 'list', 'aria-label': t('agt.bg') });
    const doneToggle = (group) => h('button', { type: 'button', class: 'agt-toggle agt-done-toggle', 'data-act': 'done', 'data-group': group, 'aria-expanded': 'false', hidden: true },
      h('span', { class: 'agt-done-text' }), icon('chevron-right'));
    const doneA = doneToggle('agents');
    const doneC = doneToggle('tasks');
    const listAD = h('div', { class: 'agt-list agt-list-done', role: 'list', 'aria-label': t('agt.done.agents.aria'), hidden: true });
    const listCD = h('div', { class: 'agt-list agt-list-tasks agt-list-done', role: 'list', 'aria-label': t('agt.done.tasks.aria'), hidden: true });
    const more = h('button', { type: 'button', class: 'mini-button agt-more', 'data-act': 'more', text: t('agt.earlier'), hidden: true });
    const empty = h('p', { class: 'agt-empty', role: 'status', text: t('agt.empty'), hidden: true });
    const listView = h('div', { class: 'agt-view agt-view-list' }, empty, listA, doneA, listAD, heading, listC, doneC, listCD, more);
    const detailView = h('div', { class: 'agt-view agt-view-detail', hidden: true });
    const traceView = h('div', { class: 'agt-view agt-view-trace', hidden: true });
    const scroll = h('div', { class: 'agt-scroll' }, listView, detailView, traceView);

    const action = h('button', { type: 'button', class: 'agt-btn agt-action', 'data-act': 'transcript' });
    // Stopping one agent is not in the protocol: the session's terminal is where it can be stopped, said in the tooltip and to a screen reader.
    const stopTip = h('span', { class: 'sr-only', id: 'agt-stop-tip' });
    const terminal = h('button', { type: 'button', class: 'agt-btn agt-terminal', 'data-act': 'terminal', 'aria-describedby': 'agt-stop-tip', text: t('agt.terminal') });
    const footer = h('div', { class: 'agt-footer', hidden: true }, h('div', { class: 'agt-actions' }, action, terminal), stopTip);
    const live = h('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
    const dialog = h('div', { class: 'agt-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'agents-title', tabindex: '-1', 'data-view': 'list' }, headList, headDetail, close, scroll, footer, live);
    const layer = h('div', { class: 'agt-layer', hidden: true }, dialog);
    root.append(layer);
    dom = { layer, dialog, close, back, headList, headDetail, title, subtitle, dMark, dTitle, meta1, meta2, listA, listC, listAD, listCD, doneA, doneC, heading, more, empty, listView, detailView, traceView, scroll, footer, action, terminal, stopTip, live };
    wire();
  }

  function wire() {
    const { layer, dialog, close, back, scroll, footer } = dom;
    close.addEventListener('click', () => closeDialog());
    back.addEventListener('click', () => goBack());
    // A click on the backdrop closes; a press that started inside the dialog (a text selection that ends outside) does not.
    let pressedBackdrop = false;
    layer.addEventListener('pointerdown', (event) => { pressedBackdrop = event.target === layer; });
    layer.addEventListener('click', (event) => {
      if (event.target === layer && pressedBackdrop) closeDialog();
      pressedBackdrop = false;
    });
    dialog.addEventListener('keydown', onKey);
    scroll.addEventListener('click', onClick);
    footer.addEventListener('click', onClick);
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
    const row = event.target.closest('.agt-row');
    if (row) {
      showDetail(row.dataset.ref);
      return;
    }
    const target = event.target.closest('[data-act]');
    if (!target) return;
    const act = target.dataset.act;
    const current = rowOf(ui.ref);
    if (act === 'more') {
      ui.limit += ROWS_PAGE;
      paintList();
    } else if (act === 'done') {
      ui.done[target.dataset.group] = !ui.done[target.dataset.group];
      paintList();
    } else if (act === 'transcript') {
      if (ui.view === 'trace') post('agents.transcript', { ref: ui.ref });
      else showTrace();
    } else if (act === 'terminal') post('composer.terminal');
    else if (act === 'raw') {
      ui.raw = !ui.raw;
      ui.bodySig = undefined;
      paintDetailBody();
    } else if (act === 'report-more') {
      ui.reportOpen = !ui.reportOpen;
      disclose(target, ui.reportOpen, ui.reportOpen ? t('agt.less') : t('agt.more'));
      dom.detailView.querySelector('.agt-report').classList.toggle('clamped', !ui.reportOpen);
    } else if (act === 'prompt-toggle') {
      ui.promptOpen = !ui.promptOpen;
      disclose(target, ui.promptOpen);
      dom.detailView.querySelector('.agt-prompt').hidden = !ui.promptOpen;
    } else if (act === 'output-toggle') {
      ui.outputOpen = !ui.outputOpen;
      paintDetailBody();
    } else if (act === 'trace-prompt') {
      ui.trace.promptOpen = !ui.trace.promptOpen;
      paintTrace();
    } else if (act === 'trace-earlier') askTrace(ui.trace.from);
    else if (act === 'row' && current) toggleTraceRow(target);
    else if (act === 'output-refresh' && current) post('agents.output', { ref: current.ref, ...(ui.output ? { bytes: ui.output.bytes } : {}) });
    else if (act === 'output-earlier' && current && ui.output) post('agents.output', { ref: current.ref, bytes: Math.max(ui.output.bytes * 4, ui.output.bytes + 1) });
  }

  // ---------- the list (reconciled by ref) ----------

  function makeEntry(row) {
    const name = h('span', { class: 'agt-name' });
    const sub = h('span', { class: 'agt-sub' });
    const time = h('span', { class: 'agt-time' });
    const tokens = h('span', { class: 'agt-tokens' });
    const m = mark(row.state);
    const button = h('button', { type: 'button', class: 'agt-row', 'data-ref': row.ref, tabindex: '-1' }, m, row.kind === 'command' ? commandIcon() : undefined,
      h('span', { class: 'agt-main' }, name, row.kind === 'main' ? sub : undefined), h('span', { class: 'agt-fig' }, tokens, time), h('span', { class: 'agt-chev' }, icon('chevron-right')));
    const item = h('div', { class: 'agt-item', role: 'listitem' }, button);
    return { item, button, mark: m, name, sub, time, tokens, cache: {} };
  }

  /** Set `node[prop]` only when the value changed: an unchanged row costs no DOM write. */
  function put(entry, key, node, prop, value) {
    if (entry.cache[key] === value) return;
    entry.cache[key] = value;
    node[prop] = value;
  }

  function patch(entry, row, now, depth) {
    put(entry, 'name', entry.name, 'textContent', nameOf(row));
    put(entry, 'nameCls', entry.name, 'className', `agt-name${row.kind === 'command' ? ' code-text' : ''}`);
    put(entry, 'sub', entry.sub, 'textContent', subOf(row));
    put(entry, 'time', entry.time, 'textContent', row.kind === 'main' ? '' : timeOf(row, now));
    put(entry, 'tokens', entry.tokens, 'textContent', row.kind === 'agent' ? tokensOf(row) : '');
    put(entry, 'aria', entry.button, 'ariaLabel', t('agt.row.aria', { label: join([kindOf(row), nameOf(row)]), state: stateText(row) }));
    put(entry, 'tip', entry.button, 'title', tipOf(row));
    put(entry, 'state', entry.mark, 'ariaBusy', row.state);
    entry.button.dataset.state = row.state;
    entry.button.dataset.kind = row.kind;
    entry.mark.dataset.state = row.state;
    entry.item.dataset.kind = row.kind;
    entry.item.style.setProperty('--agt-depth', String(Math.max(0, depth - 1)));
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

  /** The refs of the agents that run or have a running helper below them (the rows are a tree in preorder). O(rows). */
  function activeAgents() {
    const active = new Set();
    const below = [];
    for (let i = ui.rows.length - 1; i >= 0; i -= 1) {
      const row = ui.rows[i];
      if (row.kind !== 'agent') continue;
      const kept = isRunning(row) || below[row.depth + 1] === true;
      below.length = row.depth + 1;
      if (!kept) continue;
      below[row.depth] = true;
      active.add(row.ref);
    }
    return active;
  }

  /** The rows of the list in their four groups. O(rows). */
  function grouped() {
    const active = activeAgents();
    const groups = { agents: [], agentsDone: [], tasks: [], tasksDone: [] };
    for (const row of ui.rows) {
      if (row.kind === 'main') groups.agents.push(row);
      else if (row.kind === 'agent') (active.has(row.ref) ? groups.agents : groups.agentsDone).push(row);
      else (isRunning(row) ? groups.tasks : groups.tasksDone).push(row);
    }
    return groups;
  }

  function paintToggle(toggle, list, count, open) {
    toggle.hidden = count === 0;
    list.hidden = count === 0 || !open;
    if (toggle.getAttribute('aria-expanded') !== String(open)) {
      toggle.setAttribute('aria-expanded', String(open));
      markup(toggle.querySelector('.glyph'), svg(open ? 'chevron-down' : 'chevron-right'));
    }
    const label = t('agt.done', { n: count });
    const text = toggle.querySelector('.agt-done-text');
    if (text.textContent !== label) text.textContent = label;
  }

  function paintList() {
    if (!dom) return;
    const active = document.activeElement;
    const focused = dom.dialog.contains(active) && active.dataset ? active.dataset.ref : undefined;
    const now = Date.now();
    const groups = grouped();
    const only = ui.rows.length === 1 && ui.rows[0].kind === 'main';
    const keep = new Set();
    const items = (rows, flat) => rows.map((row) => {
      let entry = entries.get(row.ref);
      if (!entry) {
        entry = makeEntry(row);
        entries.set(row.ref, entry);
      }
      keep.add(row.ref);
      patch(entry, row, now, flat && row.kind === 'agent' ? 1 : row.depth);
      return entry.item;
    });
    // Finished rows are built only while their group is open, a page at a time; running ones are always drawn.
    let budget = ui.limit;
    let cut = 0;
    const page = (rows, open) => {
      if (!open) return [];
      const shown = rows.slice(0, budget);
      budget -= shown.length;
      cut += rows.length - shown.length;
      return shown;
    };
    place(dom.listA, items(only ? [] : groups.agents));
    place(dom.listAD, items(page(groups.agentsDone, ui.done.agents), true));
    place(dom.listC, items(groups.tasks));
    place(dom.listCD, items(page(groups.tasksDone, ui.done.tasks)));
    for (const ref of [...entries.keys()]) if (!keep.has(ref)) entries.delete(ref);
    dom.listA.hidden = only || groups.agents.length === 0;
    paintToggle(dom.doneA, dom.listAD, groups.agentsDone.length, ui.done.agents);
    const hasTasks = groups.tasks.length + groups.tasksDone.length > 0;
    dom.heading.hidden = !hasTasks;
    const tasks = groups.tasks.length;
    dom.heading.textContent = !tasks ? t('agt.bg.none') : plural(tasks, 'agt.bg.count.one', 'agt.bg.count');
    dom.listC.hidden = tasks === 0;
    paintToggle(dom.doneC, dom.listCD, groups.tasksDone.length, ui.done.tasks);
    dom.empty.hidden = !only && ui.rows.some((r) => r.kind !== 'main');
    dom.more.hidden = cut === 0;
    const agentCount = ui.rows.filter((r) => r.kind === 'agent').length;
    const running = ui.rows.filter((r) => r.kind === 'agent' && isRunning(r)).length;
    dom.subtitle.hidden = only || agentCount === 0;
    dom.subtitle.textContent = !agentCount ? '' : !running ? t('agt.run.none') : plural(running, 'agt.run.one', 'agt.run');
    const current = entries.get(focused) || entries.get(ui.returnRef) || entries.values().next().value;
    for (const entry of entries.values()) entry.button.tabIndex = entry === current ? 0 : -1;
    if (focused && entries.has(focused) && document.activeElement !== entries.get(focused).button) entries.get(focused).button.focus();
    // A focused row that finished moved into a closed group: the focus goes to that group's toggle, never to the page behind.
    else if (focused && !entries.has(focused)) {
      const row = rowOf(focused);
      if (row) (row.kind === 'command' ? dom.doneC : dom.doneA).focus();
    }
  }

  /** Replace the children of a view and keep the focus on the control it was on (found by its action and place among those). O(controls). */
  function redraw(view, kids) {
    const active = document.activeElement;
    const act = view.contains(active) ? active.getAttribute('data-act') : null;
    const same = () => [...view.querySelectorAll(`[data-act="${act}"]`)];
    const at = act === null ? -1 : same().indexOf(active);
    const lost = view.contains(active);
    view.replaceChildren(...kids);
    if (at >= 0 && same()[at]) same()[at].focus({ preventScroll: true });
    else if (lost) dom.dialog.focus({ preventScroll: true });
  }

  // ---------- the header of a detail or trace view ----------

  function paintHead() {
    const row = rowOf(ui.ref);
    if (!row || ui.view === 'list') return;
    const now = Date.now();
    dom.dMark.dataset.state = row.state;
    dom.dMark.title = stateText(row);
    // A command's heading is what it runs; the list shows its description.
    const title = row.kind === 'command' ? row.task || row.label : nameOf(row);
    if (dom.dTitle.textContent !== title) {
      dom.dTitle.textContent = title;
      dom.dTitle.title = title;
    }
    const info = ui.detail && ui.detail.ref === ui.ref ? ui.detail : undefined;
    const text = row.kind === 'main' ? subOf(row) : join(row.kind === 'command' ? [timeOf(row, now)] : [timeOf(row, now), tokensOf(row), callsOf(row, info)]);
    const signature = `${stateText(row)}|${text}`;
    if (dom.meta1.dataset.sig !== signature) {
      dom.meta1.dataset.sig = signature;
      dom.meta1.replaceChildren(h('span', { class: 'sr-only', text: `${stateText(row)}. ` }), row.kind === 'command' ? commandIcon() : '', text);
    }
    const second = row.kind === 'agent' && info ? join([info.agentType, info.model, info.mode ? t('agt.mode.background') : '']) : '';
    if (dom.meta2.textContent !== second) dom.meta2.textContent = second;
    dom.meta2.hidden = !second;
  }

  /** The number of tool calls of an agent: the row's live count, else the detail's; nothing while neither is known. */
  function callsOf(row, info) {
    const n = row.tools !== undefined ? row.tools : info ? info.total : undefined;
    return n === undefined ? '' : plural(n, 'agt.calls.n.one', 'agt.calls.n');
  }

  /** The one-second tick: only the figures of the drawn running rows and the open header change; unchanged text is not written. */
  function tickFigures() {
    const now = Date.now();
    if (ui.view === 'list') {
      for (const row of ui.rows) {
        const entry = entries.get(row.ref);
        if (entry && isRunning(row) && row.kind !== 'main') put(entry, 'time', entry.time, 'textContent', timeOf(row, now));
      }
    } else paintHead();
  }

  function startTick() {
    if (ui.tick === undefined && ui.open) ui.tick = setInterval(tickFigures, TICK_MS);
  }

  function stopTick() {
    if (ui.tick !== undefined) clearInterval(ui.tick);
    ui.tick = undefined;
  }

  // ---------- the detail view ----------

  /** A disclosure: its words, then a chevron that says whether it is open. */
  const disclosure = (act, open, label, attrs = {}) => h('button', { type: 'button', class: 'agt-toggle', 'data-act': act, 'aria-expanded': String(open), ...attrs },
    h('span', { class: 'agt-toggle-text', text: label }), icon(open ? 'chevron-down' : 'chevron-right'));

  /** Open or close a disclosure in place: no redraw, so the focus, its ring state and the scroll position stay as they were. */
  function disclose(button, open, label) {
    button.setAttribute('aria-expanded', String(open));
    markup(button.querySelector('.glyph'), svg(open ? 'chevron-down' : 'chevron-right'));
    if (label !== undefined) button.querySelector('.agt-toggle-text').textContent = label;
  }

  /** One titled section of a detail view: the heading row (its title, then what acts on it at the end), then the body. */
  const section = (name, head, ...body) => h('section', { class: `agt-sec agt-sec-${name}`, 'aria-labelledby': `agt-sec-${name}` }, h('div', { class: 'agt-sec-head' }, ...head), ...body);
  const sectionTitle = (name, ...kids) => h('h3', { class: 'agt-sec-title', id: `agt-sec-${name}` }, ...kids);

  /** The Report section: the report, or one line that says the truth about its absence (still working, or ended without one). */
  function reportBlock(row, info) {
    const title = sectionTitle('report', t('agt.report'));
    if (!info.report) return section('report', [title], h('p', { class: 'agt-muted agt-report-state', text: t(isRunning(row) ? 'agt.report.wait' : 'agt.no.report') }));
    const long = info.report.length > LONG_CHARS || info.report.split('\n').length > LONG_LINES;
    const body = h('div', { class: `agt-report${ui.raw ? ' raw' : ' md'}${long && !ui.reportOpen ? ' clamped' : ''}`, role: 'article', 'aria-label': t('agt.report.aria') });
    if (ui.raw) body.textContent = info.report;
    else reportInto(body, info.report);
    const raw = h('button', { type: 'button', class: 'mini-button agt-link', 'data-act': 'raw', text: ui.raw ? t('agt.report.rendered') : t('agt.report.raw') });
    return section('report', [title, raw], body, long ? disclosure('report-more', ui.reportOpen, ui.reportOpen ? t('agt.less') : t('agt.more')) : undefined);
  }

  /** The Prompt section: folded by default; open, its text reads like the chat's own (no field around it), in the dialog's one scroll. */
  function promptBlock(info) {
    const none = info.prompt === null;
    const text = h('div', { class: `agt-prompt${none ? ' agt-muted' : ''}`, id: 'agt-prompt-text', text: none ? t('agt.prompt.none') : info.prompt, hidden: !ui.promptOpen });
    return section('prompt', [sectionTitle('prompt', disclosure('prompt-toggle', ui.promptOpen, t('agt.prompt'), { class: 'agt-toggle agt-prompt-toggle', 'aria-controls': 'agt-prompt-text' }))], text);
  }

  /** The row of actions under a detail view: "Open transcript" when the agent has a file, "Stop in terminal" while it runs. */
  function paintActions(row) {
    const info = ui.detail && ui.detail.ref === row.ref ? ui.detail : undefined;
    const canOpen = row.kind === 'agent' && Boolean(info && info.canOpen);
    const canStop = row.kind !== 'main' && row.state === 'running';
    dom.action.hidden = !canOpen;
    dom.action.textContent = t('agt.transcript');
    dom.terminal.hidden = !canStop;
    const tip = canStop ? t(row.kind === 'command' ? 'agt.terminal.tip.task' : 'agt.terminal.tip') : '';
    if (dom.stopTip.textContent !== tip) {
      dom.stopTip.textContent = tip;
      dom.terminal.title = tip;
    }
    dom.footer.hidden = !canOpen && !canStop;
  }

  function mainBody() {
    const agents = ui.rows.filter((r) => r.kind === 'agent');
    const finished = agents.filter((r) => FINISHED.has(r.state)).length;
    const running = agents.filter(isRunning).length;
    const line = (state, text) => h('div', { class: 'agt-summary' }, mark(state), h('span', { text }));
    return [
      h('h3', { class: 'agt-subhead', text: plural(agents.length, 'agt.count.one', 'agt.count') }),
      agents.length ? undefined : h('p', { class: 'agt-muted', text: t('agt.empty') }),
      finished ? line('done', t('agt.summary.finished', { n: finished })) : undefined,
      running ? line('running', t('agt.summary.running', { n: running })) : undefined,
    ];
  }

  function commandBody(row) {
    const out = ui.output && ui.output.ref === row.ref ? ui.output : undefined;
    const toggle = disclosure('output-toggle', ui.outputOpen, t('agt.output'));
    const refresh = h('button', { type: 'button', class: 'mini-button agt-refresh', 'data-act': 'output-refresh', text: t('agt.output.refresh') });
    const header = h('div', { class: 'agt-output-head' }, toggle, ui.outputOpen ? refresh : undefined);
    if (!ui.outputOpen) return [header];
    // `column-reverse` keeps the end of a growing output in view and a scrolled-up position where it is, with no script and no layout read.
    const text = out && out.state === 'ok' ? out.text.replace(/\n$/, '') : '';
    const status = !out ? '…' : out.state === 'gone' ? t('agt.output.gone') : out.state === 'none' ? t('agt.output.none') : '';
    const pre = h('pre', { class: 'agt-output code-text', 'aria-label': t('agt.output') }, text);
    const box = h('div', { class: `agt-box agt-output-box${text ? '' : ' bare'}`, tabindex: '0', role: 'region', 'aria-label': t('agt.output') }, pre, status ? h('span', { class: 'agt-muted agt-output-status', text: status }) : undefined);
    return [
      header,
      out && out.more ? h('button', { type: 'button', class: 'mini-button agt-earlier', 'data-act': 'output-earlier', text: t('agt.output.earlier') }) : undefined,
      box,
    ];
  }

  function agentBody(row) {
    const info = ui.detail && ui.detail.ref === row.ref ? ui.detail : undefined;
    if (!info) return [h('p', { class: 'agt-muted', text: '…' })];
    return [reportBlock(row, info), promptBlock(info)];
  }

  /**
   * Redraw the body of the open detail view. An agent's body is redrawn only when what it shows changed (its state's running or not, the
   * report, the prompt, the raw switch), so a live update of its figures never rebuilds it: O(report + prompt) to compare, nothing written. A
   * command's output is patched in place when only its text changed (see `onOutput`).
   */
  function paintDetailBody() {
    const row = rowOf(ui.ref);
    if (!row || ui.view !== 'detail') return;
    const info = row.kind === 'agent' && ui.detail && ui.detail.ref === row.ref ? ui.detail : undefined;
    const sig = row.kind === 'agent' ? [row.ref, isRunning(row), ui.raw, info ? `${info.report}\u0000${info.prompt}` : ''].join('\u0001') : undefined;
    if (sig === undefined || sig !== ui.bodySig) {
      ui.bodySig = sig;
      const kids = (row.kind === 'main' ? mainBody() : row.kind === 'command' ? commandBody(row) : agentBody(row)).flat().filter(Boolean);
      redraw(dom.detailView, kids);
    }
    paintActions(row);
    paintHead();
  }

  // ---------- the trace view (the agent's own transcript) ----------

  function askTrace(before) {
    ui.trace.asked = Date.now();
    post('agents.trace', before === undefined ? { ref: ui.ref } : { ref: ui.ref, before });
  }

  function toggleTraceRow(target) {
    const index = Number(target.closest('[data-row]').dataset.row);
    const found = ui.trace.rows.find((r) => r.ri === index);
    const key = `${ui.trace.index}:${index}`;
    openRows.set(key, !(openRows.has(key) ? openRows.get(key) : found && found.open === true && document.body.dataset.focus !== 'true'));
    paintTrace();
  }

  function paintTrace() {
    const row = rowOf(ui.ref);
    if (!row || ui.view !== 'trace') return;
    const info = ui.detail && ui.detail.ref === row.ref ? ui.detail : undefined;
    const kids = [];
    if (info && info.prompt) {
      const long = info.prompt.length > LONG_CHARS || info.prompt.split('\n').length > LONG_LINES;
      kids.push(h('div', { class: `agt-trace-prompt${long && !ui.trace.promptOpen ? ' clamped' : ''}` }, h('div', { class: 'agt-trace-text', text: info.prompt }),
        long ? h('button', { type: 'button', class: 'agt-toggle', 'data-act': 'trace-prompt', 'aria-expanded': String(ui.trace.promptOpen) }, ui.trace.promptOpen ? t('agt.less') : t('agt.more'), icon(ui.trace.promptOpen ? 'chevron-down' : 'chevron-right')) : undefined));
    }
    if (ui.trace.state === 'loading') kids.push(h('p', { class: 'agt-muted', role: 'status', text: t('agt.sub.loading') }));
    else if (ui.trace.state === 'none' || (!ui.trace.rows.length && ui.trace.total === 0)) kids.push(h('p', { class: 'agt-muted', text: t('agt.trace.none') }));
    else {
      if (ui.trace.from > 0) kids.push(h('button', { type: 'button', class: 'mini-button', 'data-act': 'trace-earlier', text: t('agt.trace.earlier', { n: ui.trace.from }) }));
      const tools = renderTools(ui.trace.rows, ui.trace.index);
      tools.classList.add('agt-trace-tools');
      kids.push(h('div', { class: 'agt-trace', 'aria-label': t('agt.trace.aria') }, tools));
    }
    if (info && info.report) {
      const stamp = info.reportAt ? new Date(info.reportAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '';
      kids.push(h('div', { class: 'agt-trace-report' }, reportInto(h('div', { class: 'agt-report md' }), info.report), stamp ? h('time', { class: 'agt-trace-time agt-muted', text: stamp }) : undefined));
    }
    redraw(dom.traceView, kids);
    dom.footer.hidden = !(info && info.canOpen);
    dom.action.hidden = false;
    dom.terminal.hidden = true;
    dom.action.textContent = t('agt.editor');
    paintHead();
  }

  // ---------- switching views ----------

  function setView(view) {
    ui.view = view;
    ui.bodySig = undefined;
    longText.clear();
    dom.dialog.dataset.view = view;
    dom.headList.hidden = view !== 'list';
    dom.headDetail.hidden = view === 'list';
    dom.listView.hidden = view !== 'list';
    dom.detailView.hidden = view !== 'detail';
    dom.traceView.hidden = view !== 'trace';
    dom.footer.hidden = true;
    dom.dialog.setAttribute('aria-labelledby', view === 'list' ? 'agents-title' : 'agents-detail-title');
    dom.scroll.scrollTop = 0;
  }

  function showList() {
    const back = ui.ref;
    ui.ref = undefined;
    ui.detail = undefined;
    ui.output = undefined;
    setView('list');
    ui.returnRef = back;
    const row = rowOf(back);
    if (row && row.kind !== 'main' && !isRunning(row)) ui.done[row.kind === 'command' ? 'tasks' : 'agents'] = true;
    paintList();
    const entry = entries.get(back);
    if (entry) {
      for (const e of entries.values()) e.button.tabIndex = e === entry ? 0 : -1;
      entry.button.focus();
    }
  }

  function showDetail(ref) {
    const row = rowOf(ref);
    if (!row) return;
    ui.ref = ref;
    ui.detail = undefined;
    ui.output = undefined;
    ui.raw = false;
    ui.reportOpen = false;
    ui.promptOpen = false;
    ui.outputOpen = true;
    setView('detail');
    paintDetailBody();
    if (row.kind === 'command') post('agents.output', { ref });
    else if (row.kind === 'agent') post('agents.detail', { ref });
    // The focus rests on the dialog, so no outline shows on open; the first Tab reaches the back arrow.
    dom.dialog.focus();
  }

  function showTrace() {
    const row = rowOf(ui.ref);
    if (!row || row.kind !== 'agent') return;
    traceCounter += 1;
    ui.trace = { ref: ui.ref, rows: [], from: 0, total: 0, state: 'loading', index: TRACE_ITEM_BASE + traceCounter, promptOpen: false, asked: 0 };
    setView('trace');
    paintTrace();
    askTrace();
    dom.dialog.focus();
  }

  function goBack() {
    if (ui.view === 'trace') {
      setView('detail');
      paintDetailBody();
      dom.dialog.focus();
    } else showList();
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
    if (ui.ref && !rowOf(ui.ref)) {
      // The row it showed is gone: back to the list.
      showList();
    }
    if (ui.view === 'list') paintList();
    else {
      const row = rowOf(ui.ref);
      const was = previous.find((r) => r.ref === row.ref);
      const changed = Boolean(was) && was.state !== row.state;
      // A running agent's detail and trace are read again when its tool count moved, and once more when its state changed (its report is
      // written as it ends); a command's output at each answer while it runs and once as it ends.
      if (row.kind === 'command' && (isRunning(row) || changed)) post('agents.output', { ref: row.ref, ...(ui.output ? { bytes: ui.output.bytes } : {}) });
      else if (row.kind === 'agent' && ui.detail && (changed || (isRunning(row) && ui.detail.total !== row.tools))) {
        post('agents.detail', { ref: row.ref });
        if (ui.view === 'trace') askTrace();
      }
      // The figures alone change only the header. A change of state moves the actions at once; an agent's body (its working line, then its
      // report) follows the detail read again just above, so it never says "ended without a report" before that answer is in.
      if (ui.view !== 'detail') paintHead();
      else if (row.kind === 'main' || (changed && row.kind === 'command')) paintDetailBody();
      else {
        if (changed) paintActions(row);
        paintHead();
      }
    }
    revealSection();
    if (ui.rows.some(isRunning)) startTick();
    else stopTick();
  }

  /** The output of the open command: when only its text changed, the box is patched in place (its scroll position is the browser's own). */
  function onOutput(msg) {
    const same = ui.output && ui.output.ref === msg.ref && ui.output.state === msg.state && ui.output.more === msg.more && ui.output.bytes === msg.bytes;
    ui.output = msg;
    const pre = dom && dom.detailView.querySelector('.agt-output');
    if (same && pre && msg.state === 'ok') {
      const text = msg.text.replace(/\n$/, '');
      if (pre.textContent !== text) pre.textContent = text;
    } else paintDetailBody();
  }

  /** A page of tool rows: merge into what is held (a poll replaces the newest, "earlier" prepends); numbered again so a row keeps one index. */
  function onTraceRows(msg) {
    if (msg.ref !== ui.trace.ref) return;
    const held = ui.trace;
    if (msg.state === 'none') Object.assign(held, { state: 'none', rows: [], from: 0, total: 0 });
    else if (held.state === 'ok') {
      const end = msg.from + msg.rows.length;
      const before = held.rows.slice(0, Math.max(0, msg.from - held.from));
      const after = held.rows.slice(Math.max(0, end - held.from));
      Object.assign(held, { rows: [...before, ...msg.rows, ...after], from: Math.min(held.from, msg.from), total: msg.total });
    } else Object.assign(held, { state: 'ok', rows: msg.rows, from: msg.from, total: msg.total });
    held.rows.forEach((r, i) => { r.ri = i; });
    if (ui.view === 'trace' && ui.ref === msg.ref) paintTrace();
  }

  const handlers = {
    'agents.show': (msg) => openDialog(msg.section),
    'agents.rows': onRows,
    'agents.detail'(msg) {
      if (msg.ref !== ui.ref) return;
      ui.detail = msg;
      if (ui.view === 'trace') paintTrace();
      else paintDetailBody();
    },
    'agents.outputText'(msg) {
      if (msg.ref === ui.ref) onOutput(msg);
    },
    'agents.traceRows': onTraceRows,
  };

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object' || msg.v !== panel.protocol || !Object.prototype.hasOwnProperty.call(handlers, msg.type)) return;
    handlers[msg.type](msg);
  });

  // ---------- opening and closing ----------

  /** Scroll to the Background tasks heading when one was asked for and it is drawn; asked once (a layout read and a scroll, never in the update path). */
  function revealSection() {
    if (ui.section !== 'tasks' || !dom || ui.view !== 'list' || dom.heading.hidden) return;
    ui.section = undefined;
    dom.heading.scrollIntoView({ block: 'start' });
  }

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

  /** `section`: 'tasks' scrolls the list to the Background tasks section (now when the dialog is open, else once its rows are in). */
  function openDialog(section) {
    ui.section = section;
    if (ui.open) {
      revealSection();
      return;
    }
    if (!dom) build();
    ui.opener = document.activeElement && document.activeElement !== document.body ? document.activeElement : undefined;
    ui.open = true;
    ui.ref = undefined;
    dom.layer.hidden = false;
    setInert(true);
    ui.limit = ROWS_PAGE;
    setView('list');
    post('agents.open', { open: true });
    paintList();
    dom.dialog.focus();
    document.addEventListener('keydown', onDocKey);
  }

  function closeDialog() {
    if (!ui.open) return;
    ui.open = false;
    dom.layer.hidden = true;
    longText.clear();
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
