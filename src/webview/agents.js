'use strict';
// Familiar chat panel, webview side: the Agents popup, a centred modal dialog with three views (owner request of 2026-12-22; measurements of
// contract section 19, LC-320 to LC-336):
//   list:   the main agent, every sub-agent as a tree (running first) and the background commands, two lines per row with the figures at the right;
//   detail: one agent (status, time, tokens, type, model, mode; its report clamped to five lines, "Show as written", a collapsible Prompt, the
//           number of tool calls, "Open transcript"), one background command (the output box and Stop) or the main agent (a summary);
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
    open: false, view: 'list', ref: undefined, rows: [], rowsAt: 0, limit: ROWS_PAGE, running: 0, tick: undefined, opener: undefined, wantFocus: false, returnRef: undefined,
    detail: undefined, output: undefined, raw: false, reportOpen: false, promptOpen: false, outputOpen: true,
    trace: { ref: undefined, rows: [], from: 0, total: 0, state: 'loading', index: TRACE_ITEM_BASE, promptOpen: false, asked: 0 },
  };
  /** Row entries by ref: `{ item, button, mark, name, task, sub, time, tokens, cache }`. */
  const entries = new Map();
  let dom;
  let traceCounter = 0;

  const rowOf = (ref) => ui.rows.find((r) => r.ref === ref);
  const stateWord = (row) => t(row.kind === 'main' ? `agt.main.${row.state}` : `agt.state.${row.state}`);
  const nameOf = (row) => (row.kind === 'main' ? sessionTitle() || t('agt.main') : row.kind === 'command' ? row.task || row.label : row.task || row.label);
  const plural = (n, one, many) => t(n === 1 ? one : many, { n });
  const isRunning = (row) => row.state === 'running' || row.state === 'working';
  const elapsed = (row, now) => (row.ms === undefined ? undefined : isRunning(row) ? row.ms + (now - ui.rowsAt) : row.ms);
  const timeOf = (row, now) => (elapsed(row, now) === undefined ? '' : format.duration(elapsed(row, now), t));
  const tokensOf = (row) => (row.tokens === undefined ? '' : t('agt.tokens', { n: format.tokens(row.tokens, t) }));
  const join = (parts) => parts.filter(Boolean).join(' · ');
  const icon = (name) => markup(h('span', { class: 'glyph', 'aria-hidden': 'true' }), svg(name));

  /** The second line of a row: the status word, "shell", or for the main agent "Main agent · {model} · {n} tokens in context" (an absent part is left out with its dot). */
  function subOf(row) {
    if (row.kind === 'command') return t('agt.kind.shell');
    if (row.kind === 'main') return join([t('agt.main'), row.model, row.ctx === undefined ? '' : t('agt.tokens.ctx', { n: format.figure(row.ctx, t) })]);
    return stateWord(row);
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
    const more = h('button', { type: 'button', class: 'link-button agt-more', 'data-act': 'more', text: t('agt.earlier'), hidden: true });
    const empty = h('p', { class: 'agt-empty', role: 'status', text: t('agt.empty'), hidden: true });
    const listView = h('div', { class: 'agt-view agt-view-list' }, empty, listA, heading, listC, more);
    const detailView = h('div', { class: 'agt-view agt-view-detail', hidden: true });
    const traceView = h('div', { class: 'agt-view agt-view-trace', hidden: true });
    const scroll = h('div', { class: 'agt-scroll' }, listView, detailView, traceView);

    const action = h('button', { type: 'button', class: 'agt-btn agt-action', 'data-act': 'transcript' });
    const footer = h('div', { class: 'agt-footer', hidden: true }, action);
    const live = h('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
    const dialog = h('div', { class: 'agt-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'agents-title', tabindex: '-1', 'data-view': 'list' }, headList, headDetail, close, scroll, footer, live);
    const layer = h('div', { class: 'agt-layer', hidden: true }, dialog);
    root.append(layer);
    dom = { layer, dialog, close, back, headList, headDetail, title, subtitle, dMark, dTitle, meta1, meta2, listA, listC, heading, more, empty, listView, detailView, traceView, scroll, footer, action, live };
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
    } else if (act === 'transcript') {
      if (ui.view === 'trace') post('agents.transcript', { ref: ui.ref });
      else showTrace();
    } else if (act === 'terminal') post('composer.terminal');
    else if (act === 'raw') {
      ui.raw = !ui.raw;
      paintDetailBody();
    } else if (act === 'report-more') {
      ui.reportOpen = !ui.reportOpen;
      paintDetailBody();
    } else if (act === 'prompt-toggle') {
      ui.promptOpen = !ui.promptOpen;
      paintDetailBody();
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
    const button = h('button', { type: 'button', class: 'agt-row', 'data-ref': row.ref, tabindex: '-1' }, m,
      h('span', { class: 'agt-main' }, h('span', { class: 'agt-line' }, name), sub), h('span', { class: 'agt-fig' }, time, tokens), h('span', { class: 'agt-chev' }, icon('chevron-right')));
    const item = h('div', { class: 'agt-item', role: 'listitem' }, button);
    return { item, button, mark: m, name, sub, time, tokens, cache: {} };
  }

  /** Set `node[prop]` only when the value changed: an unchanged row costs no DOM write. */
  function put(entry, key, node, prop, value) {
    if (entry.cache[key] === value) return;
    entry.cache[key] = value;
    node[prop] = value;
  }

  function patch(entry, row, now) {
    put(entry, 'name', entry.name, 'textContent', nameOf(row));
    put(entry, 'nameCls', entry.name, 'className', `agt-name${row.kind === 'command' ? ' code-text' : ''}`);
    put(entry, 'sub', entry.sub, 'textContent', subOf(row));
    put(entry, 'time', entry.time, 'textContent', row.kind === 'main' ? '' : timeOf(row, now));
    put(entry, 'tokens', entry.tokens, 'textContent', row.kind === 'agent' ? tokensOf(row) : '');
    put(entry, 'aria', entry.button, 'ariaLabel', t('agt.row.aria', { label: nameOf(row), state: stateWord(row) }));
    put(entry, 'state', entry.mark, 'ariaBusy', row.state);
    entry.button.dataset.state = row.state;
    entry.button.dataset.kind = row.kind;
    entry.mark.dataset.state = row.state;
    entry.item.dataset.kind = row.kind;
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

  function paintList() {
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
    const agentCount = ui.rows.filter((r) => r.kind === 'agent').length;
    const commandCount = ui.rows.filter((r) => r.kind === 'command').length;
    dom.heading.hidden = commands.length === 0;
    dom.heading.textContent = plural(commandCount, 'agt.bg.count.one', 'agt.bg.count');
    dom.listC.hidden = commands.length === 0;
    dom.listA.hidden = agents.length === 0;
    dom.empty.hidden = !only && ui.rows.some((r) => r.kind !== 'main');
    dom.more.hidden = ui.rows.length <= drawn.length;
    dom.subtitle.hidden = only || agentCount === 0;
    const runningAgents = ui.rows.filter((r) => r.kind === 'agent' && isRunning(r)).length;
    dom.subtitle.textContent = !agentCount ? '' : runningAgents ? t(agentCount === 1 ? 'agt.count.one.running' : 'agt.count.running', { n: agentCount, m: runningAgents }) : plural(agentCount, 'agt.count.one', 'agt.count');
    const current = entries.get(focused) || entries.get(ui.returnRef) || entries.values().next().value;
    for (const entry of entries.values()) entry.button.tabIndex = entry === current ? 0 : -1;
    if (focused && entries.has(focused) && document.activeElement !== entries.get(focused).button) entries.get(focused).button.focus();
  }

  // ---------- the header of a detail or trace view ----------

  function paintHead() {
    const row = rowOf(ui.ref);
    if (!row || ui.view === 'list') return;
    const now = Date.now();
    dom.dMark.dataset.state = row.state;
    const title = nameOf(row) && (row.kind === 'agent' ? join([row.task || row.label]) : nameOf(row));
    if (dom.dTitle.textContent !== title) {
      dom.dTitle.textContent = title;
      dom.dTitle.title = title;
    }
    const word = h('strong', { text: stateWord(row) });
    let rest;
    if (row.kind === 'main') rest = [row.model, row.ctx === undefined ? '' : t('agt.tokens.ctx', { n: format.figure(row.ctx, t) })];
    else if (row.kind === 'command') rest = [t('agt.kind.shell'), timeOf(row, now)];
    else rest = [timeOf(row, now), tokensOf(row)];
    const text = join(rest);
    const signature = `${stateWord(row)}|${text}`;
    if (dom.meta1.dataset.sig !== signature) {
      dom.meta1.dataset.sig = signature;
      dom.meta1.replaceChildren(word, text ? ` · ${text}` : '');
    }
    const info = ui.detail && ui.detail.ref === ui.ref ? ui.detail : undefined;
    const second = row.kind === 'agent' && info ? join([info.agentType, info.model, info.mode ? t('agt.mode.background') : '']) : '';
    if (dom.meta2.textContent !== second) dom.meta2.textContent = second;
    dom.meta2.hidden = !second;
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

  const para = (cls, text) => h('p', { class: cls, text });

  function reportBlock(info) {
    if (!info.report) return h('p', { class: 'agt-muted', text: t('agt.no.report') });
    const long = info.report.length > LONG_CHARS || info.report.split('\n').length > LONG_LINES;
    const body = h('div', { class: `agt-report${ui.raw ? ' raw' : ' md'}${long && !ui.reportOpen ? ' clamped' : ''}`, role: 'article', 'aria-label': t('agt.report.aria') });
    if (ui.raw) body.textContent = info.report;
    else markup(body, renderMarkdown(info.report));
    return [
      h('button', { type: 'button', class: 'agt-link', 'data-act': 'raw', text: ui.raw ? t('agt.report.rendered') : t('agt.report.raw') }),
      body,
      long ? h('button', { type: 'button', class: 'agt-toggle', 'data-act': 'report-more', 'aria-expanded': String(ui.reportOpen) }, ui.reportOpen ? t('agt.less') : t('agt.more'), icon(ui.reportOpen ? 'chevron-down' : 'chevron-right')) : undefined,
    ];
  }

  function promptBlock(info) {
    const label = h('button', { type: 'button', class: 'agt-toggle agt-prompt-toggle', 'data-act': 'prompt-toggle', 'aria-expanded': String(ui.promptOpen) }, t('agt.prompt'), icon(ui.promptOpen ? 'chevron-down' : 'chevron-right'));
    const box = ui.promptOpen ? h('pre', { class: 'agt-box agt-prompt', tabindex: '0', text: info.prompt === null ? t('agt.prompt.none') : info.prompt }) : undefined;
    return [label, box];
  }

  function stopBlock(row) {
    if (row.state !== 'running') return undefined;
    const reason = h('p', { class: 'agt-stop-reason agt-muted', id: 'agt-stop-reason', text: t(row.kind === 'command' ? 'agt.stop.off.task' : 'agt.stop.off') });
    return h('div', { class: 'agt-stop' }, h('div', { class: 'agt-actions' },
      h('button', { type: 'button', class: 'agt-btn agt-stop-btn', 'aria-disabled': 'true', 'aria-describedby': 'agt-stop-reason', text: t('agt.stop') }),
      h('button', { type: 'button', class: 'link-button', 'data-act': 'terminal', text: t('agt.terminal') })), reason);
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
    const toggle = h('button', { type: 'button', class: 'agt-toggle', 'data-act': 'output-toggle', 'aria-expanded': String(ui.outputOpen) }, t('agt.output'), icon(ui.outputOpen ? 'chevron-down' : 'chevron-right'));
    const refresh = h('button', { type: 'button', class: 'link-button agt-refresh', 'data-act': 'output-refresh', text: t('agt.output.refresh') });
    const header = h('div', { class: 'agt-output-head' }, toggle, ui.outputOpen ? refresh : undefined);
    if (!ui.outputOpen) return [header, stopBlock(row)];
    // `column-reverse` keeps the end of a growing output in view and a scrolled-up position where it is, with no script and no layout read.
    const text = out && out.state === 'ok' ? out.text.replace(/\n$/, '') : '';
    const status = !out ? '…' : out.state === 'gone' ? t('agt.output.gone') : out.state === 'none' ? t('agt.output.none') : '';
    const pre = h('pre', { class: 'agt-output code-text', 'aria-label': t('agt.output') }, text);
    const box = h('div', { class: `agt-box agt-output-box${text ? '' : ' bare'}`, tabindex: '0', role: 'region', 'aria-label': t('agt.output') }, pre, status ? h('span', { class: 'agt-muted agt-output-status', text: status }) : undefined);
    return [
      header,
      out && out.more ? h('button', { type: 'button', class: 'link-button', 'data-act': 'output-earlier', text: t('agt.output.earlier') }) : undefined,
      box,
      stopBlock(row),
    ];
  }

  function agentBody(row) {
    const info = ui.detail && ui.detail.ref === row.ref ? ui.detail : undefined;
    if (!info) return [h('p', { class: 'agt-muted', text: '…' })];
    return [
      ...[reportBlock(info)].flat(), ...promptBlock(info),
      h('p', { class: 'agt-calls agt-muted', text: plural(info.total, 'agt.calls.n.one', 'agt.calls.n') }),
      stopBlock(row),
    ];
  }

  /** Redraw the body of the open detail view. A command's output is patched in place when only its text changed (see `onOutput`). */
  function paintDetailBody() {
    const row = rowOf(ui.ref);
    if (!row || ui.view !== 'detail') return;
    const kids = (row.kind === 'main' ? mainBody() : row.kind === 'command' ? commandBody(row) : agentBody(row)).flat().filter(Boolean);
    dom.detailView.replaceChildren(...kids);
    dom.footer.hidden = !(row.kind === 'agent' && ui.detail && ui.detail.ref === row.ref && ui.detail.canOpen);
    dom.action.textContent = t('agt.transcript');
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
    openRows.set(key, !(openRows.has(key) ? openRows.get(key) : found && found.open === true));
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
      if (ui.trace.from > 0) kids.push(h('button', { type: 'button', class: 'link-button', 'data-act': 'trace-earlier', text: t('agt.trace.earlier', { n: ui.trace.from }) }));
      const tools = renderTools(ui.trace.rows, ui.trace.index);
      tools.classList.add('agt-trace-tools');
      kids.push(h('div', { class: 'agt-trace', 'aria-label': t('agt.trace.aria') }, tools));
    }
    if (info && info.report) {
      const stamp = info.reportAt ? new Date(info.reportAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '';
      kids.push(h('div', { class: 'agt-trace-report' }, markup(h('div', { class: 'agt-report md' }), renderMarkdown(info.report)), stamp ? h('time', { class: 'agt-trace-time agt-muted', text: stamp }) : undefined));
    }
    dom.traceView.replaceChildren(...kids);
    dom.footer.hidden = !(info && info.canOpen);
    dom.action.textContent = t('agt.editor');
    paintHead();
  }

  // ---------- switching views ----------

  function setView(view) {
    ui.view = view;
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
      // A running agent's detail and trace are read again only when its tool count moved; a command's output at each answer.
      if (row.kind === 'command' && isRunning(row)) post('agents.output', { ref: row.ref, ...(ui.output ? { bytes: ui.output.bytes } : {}) });
      else if (row.kind === 'agent' && isRunning(row) && ui.detail && ui.detail.total !== row.tools) {
        post('agents.detail', { ref: row.ref });
        if (ui.view === 'trace') askTrace();
      }
      if (row.kind === 'main') paintDetailBody();
      paintHead();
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
