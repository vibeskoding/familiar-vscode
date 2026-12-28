'use strict';
// Familiar chat panel, webview side: the transcript of one sub-agent, drawn inside its Agent row of the conversation when the row is
// open (FC-TRN-06). The host reads the agent's own file (`subagents/agent-*.jsonl`, read-only) and answers `agents.subItems`; the page asks
// by the tool call's id (an id the transcript already shows) and never sends a path. Every string is set as text. While an agent runs the
// open row asks again every POLL_MS: the row is re-drawn only when an answer changed what it shows, and keeps its own scroll position;
// a row that is scrolled out of view or closed stops asking, and asks again when it is drawn. Time O(items drawn); the host sends a page of 100 items at a time.
const { h } = require('./dom');

const POLL_MS = 3000;

/** The box of the call `id` that is on the page now, if the row is open and drawn. */
const shownBox = (id) => document.querySelector(`.agent-sub[data-sub="${CSS.escape(id)}"]`);

/**
 * `{ body(row, item, index), onItems(msg), dispose() }`. `t` is the copy lookup, `post` sends a message, `refresh(itemIndex)` draws the item
 * again, `running(item, row)` says whether the agent row is running now.
 */
function createAgentSub({ t, post, refresh, running }) {
  /** By tool call id: `{ state, items, from, total, itemIndex, asked, running, scroll }`. */
  const subs = new Map();
  let timer;

  /** Ask for every running row that is open and drawn; the timer ends with the last one and starts again when one is drawn (`body`). */
  function poll() {
    const live = [...subs].filter(([id, sub]) => sub.running && shownBox(id));
    if (!live.length) stop();
    for (const [id, sub] of live) ask(id, sub);
  }

  function stop() {
    clearInterval(timer);
    timer = undefined;
  }

  function ask(id, sub, before) {
    sub.asked = Date.now();
    post('agents.sub', before === undefined ? { id } : { id, before });
  }

  function callLine(item) {
    const label = t(`agt.sub.call.${item.state === 'failed' ? 'failed' : item.state === 'done' ? 'done' : 'pending'}`);
    return h('div', { class: 'sub-call', 'data-state': item.state || 'pending' },
      h('span', { class: 'sub-mark', 'data-state': item.state === 'failed' ? 'failed' : item.state === 'done' ? 'done' : 'running', title: label, role: 'img', 'aria-label': label }),
      h('span', { class: 'sub-kind muted', text: t(`tool.kind.${item.kind}`) }),
      h('span', { class: 'sub-target', title: item.text, text: item.text }));
  }

  function entry(item, id) {
    if (item.k === 'call') return callLine(item);
    const box = h('div', { class: `sub-text${item.k === 'user' ? ' sub-prompt' : ''}` },
      item.k === 'user' ? h('div', { class: 'muted sub-label', text: t('agt.sub.prompt') }) : undefined,
      h('div', { class: 'sub-body', text: item.text }));
    if (item.cut) box.append(h('button', { type: 'button', class: 'link-button', 'data-act': 'agent-open', 'data-id': id, text: t('agt.sub.more') }));
    return box;
  }

  /** The open Agent row's body for the call `row.id`. Asks the host the first time, and again when the answer is older than a poll. */
  function body(row, item) {
    const id = row.id;
    let sub = subs.get(id);
    if (!sub) {
      sub = { state: 'loading', items: [], from: 0, total: 0, itemIndex: item.i, asked: 0, running: false, scroll: 0 };
      subs.set(id, sub);
    }
    sub.itemIndex = item.i;
    sub.running = running(item, row);
    if (Date.now() - sub.asked > POLL_MS) ask(id, sub);
    if (sub.running && timer === undefined) timer = setInterval(poll, POLL_MS);
    const old = shownBox(id);
    if (old) sub.scroll = old.scrollTop;
    const box = h('div', { class: 'agent-sub block', 'data-sub': id, role: 'region', tabindex: '0', 'aria-label': t('agt.sub.aria') });
    if (sub.state === 'loading') box.append(h('div', { class: 'muted', role: 'status', text: t('agt.sub.loading') }));
    else if (sub.state === 'none') box.append(h('div', { class: 'muted', text: t('agt.sub.none') }));
    else {
      if (sub.from > 0) box.append(h('button', { type: 'button', class: 'link-button', 'data-act': 'agent-earlier', 'data-id': id, text: t('agt.sub.earlier', { n: sub.from }) }));
      for (const it of sub.items) box.append(entry(it, id));
    }
    // The box scrolls on its own; it takes a position only once it is on the page, which is after this pass and before the paint.
    const { scroll } = sub;
    if (scroll) queueMicrotask(() => { box.scrollTop = scroll; });
    return box;
  }

  /** The host's answer: merge the page into what is held (a poll replaces the newest items, "earlier" prepends); then draw the row again. */
  function onItems(msg) {
    const sub = subs.get(msg.id);
    if (!sub) return;
    sub.asked = Date.now();
    const shown = () => JSON.stringify([sub.state, sub.from, sub.total, sub.items]);
    const before = shown();
    if (msg.state === 'none') Object.assign(sub, { state: 'none', items: [], from: 0, total: 0 });
    else if (sub.state === 'ok') {
      // The page covers items [msg.from, end): what was held before it and after it stays, so earlier pages survive a poll.
      const end = msg.from + msg.items.length;
      const before = sub.items.slice(0, Math.max(0, msg.from - sub.from));
      const after = sub.items.slice(Math.max(0, end - sub.from));
      Object.assign(sub, { items: [...before, ...msg.items, ...after], from: Math.min(sub.from, msg.from), total: msg.total });
    } else Object.assign(sub, { state: 'ok', items: msg.items, from: msg.from, total: msg.total });
    if (shown() !== before) refresh(sub.itemIndex);
  }

  /** "Show earlier items": ask for the page before the first one held. */
  function earlier(id) {
    const sub = subs.get(id);
    if (sub && sub.from > 0) ask(id, sub, sub.from);
  }

  return { body, onItems, earlier, dispose: stop };
}

module.exports = { createAgentSub, POLL_MS };
