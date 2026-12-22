'use strict';
// The task list on the page: the header button (shown only while the session has a list; its tooltip is a text summary, a small mark says
// "in progress" or "all done"), the popover it opens under itself, and the list a `TodoWrite` row opens in the transcript. The host sends the
// whole list with every change, so an update replaces the older list; the rows of the transcript keep the history. Every string reaches the
// page as text. The popover is built on the first open and updated in place afterwards (no flicker, the focus stays on its row).
const { h, markup } = require('./dom');
const { svg } = require('../core/panel-icons');
const { summary, tipText, markOf } = require('../core/todo-list');

const icon = (name) => markup(h('span', { class: 'glyph', 'aria-hidden': 'true' }), svg(name));
/** Rows drawn before "Show {n} more": a cost limit of the rendering only, every task stays reachable. */
const PAGE_ROWS = 100;
/** The share of the panel's height the popover may take. */
const MAX_HEIGHT_SHARE = 0.6;

/** One task as a list item: a mark per state (hollow ring waiting, activity ring running, check done), the text (present tense while running), the state in words for a screen reader. */
function itemParts(item, t) {
  return [
    h('span', { class: 'todo-mark', 'aria-hidden': 'true' }, item.state === 'done' ? icon('check') : undefined),
    h('span', { class: 'sr-only', text: `${t(`todo.state.${item.state}`)}: ` }),
    h('span', { class: 'todo-text', text: item.state === 'active' && item.active ? item.active : item.text }),
  ];
}

const signature = (item) => `${item.state}|${item.active}|${item.text}`;

/** `<ul>` of tasks (the list a task-list row opens in the transcript). */
function todoItems(items, t) {
  return h('ul', { class: 'todo-items' }, items.map((item) => h('li', { class: 'todo-item', 'data-state': item.state }, itemParts(item, t))));
}

/** Bring the children of `ul` (items of `todoItems`) to `items` in place: a row that did not change is left alone, so the focus stays. O(items). */
function patchItems(ul, items, t) {
  items.forEach((item, n) => {
    let li = ul.children[n];
    if (!li) {
      li = h('li', { class: 'todo-item', tabindex: '-1' });
      ul.append(li);
    }
    if (li.dataset.sig === signature(item)) return;
    li.dataset.sig = signature(item);
    li.dataset.state = item.state;
    li.replaceChildren(...itemParts(item, t));
  });
  while (ul.children.length > items.length) ul.lastElementChild.remove();
}

/**
 * The header button and its popover. `button` is the (hidden when there is no list) header button, `header` the positioned header the popover
 * lives in, `panel` the whole panel (the popover stays inside it). Real time: `set` is called by the host's `transcript.todos` message.
 */
function createTodoHeader({ button, header, panel, t }) {
  let todos = [];
  let isOpen = false;
  let shown = PAGE_ROWS;
  let announced = '';
  let pop;
  let watcher;
  const live = h('div', { class: 'todo-live', role: 'status', 'aria-live': 'polite' });
  header.append(live);

  const px = (name) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(`--familiar-${name}`)) || 0;

  /** Under the button, right edges aligned when it fits, clamped inside the panel with its margin; as wide as the token, never wider than the panel minus the margins. */
  function place() {
    if (!pop) return;
    const margin = px('todo-pop-margin');
    const gap = px('todo-pop-gap');
    const box = panel.getBoundingClientRect();
    const head = header.getBoundingClientRect();
    const at = button.getBoundingClientRect();
    const width = Math.max(0, Math.min(px('todo-pop-width'), box.width - 2 * margin));
    const right = Math.min(Math.max(at.right, box.left + margin + width), box.right - margin);
    pop.style.width = `${width}px`;
    pop.style.left = `${right - width - head.left}px`;
    pop.style.top = `${at.bottom - head.top + gap}px`;
    pop.style.maxHeight = `${MAX_HEIGHT_SHARE * box.height}px`;
  }

  function build() {
    pop = h('div', { class: 'todo-pop', id: 'todo-pop', role: 'dialog', 'aria-label': t('todo.pop.aria'), tabindex: '-1', hidden: true },
      h('div', { class: 'todo-pop-head' }, h('span', { class: 'todo-pop-title', text: t('tool.todo') }), h('span', { class: 'todo-pop-count', id: 'todo-pop-count' })),
      h('div', { class: 'todo-pop-body' }, h('ul', { class: 'todo-items', role: 'list' }), h('button', { type: 'button', class: 'link-button todo-more', hidden: true })));
    header.append(pop);
    button.setAttribute('aria-controls', 'todo-pop');
    pop.addEventListener('keydown', onKey);
    pop.addEventListener('focusout', (event) => {
      if (isOpen && !(event.relatedTarget instanceof Node && (pop.contains(event.relatedTarget) || event.relatedTarget === button))) close(false);
    });
    pop.querySelector('.todo-more').addEventListener('click', () => {
      shown += PAGE_ROWS;
      paint();
    });
  }

  function paint() {
    if (!pop) return;
    const sum = summary(todos);
    pop.querySelector('.todo-pop-count').textContent = t('todo.progress', { done: sum.done, total: sum.total });
    patchItems(pop.querySelector('.todo-items'), todos.slice(0, shown), t);
    const rest = todos.length - shown;
    const more = pop.querySelector('.todo-more');
    more.hidden = rest <= 0;
    if (rest > 0) more.textContent = t('todo.more', { n: Math.min(PAGE_ROWS, rest) });
    place();
  }

  function rows() {
    return pop ? [...pop.querySelectorAll('.todo-item')] : [];
  }

  function onKey(event) {
    if (event.key === 'Escape') {
      close(true);
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      const all = rows();
      const at = all.indexOf(document.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : Math.min(Math.max(at + (event.key === 'ArrowDown' ? 1 : -1), 0), all.length - 1);
      if (all[next]) all[next].focus();
    } else return;
    event.preventDefault();
  }

  function open() {
    if (isOpen || !todos.length) return;
    if (!pop) build();
    isOpen = true;
    pop.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    paint();
    watcher = new ResizeObserver(place);
    watcher.observe(panel);
    const first = rows().find((row) => row.dataset.state === 'active') || rows()[0];
    (first || pop).focus();
  }

  function close(restoreFocus) {
    if (!isOpen) return;
    isOpen = false;
    pop.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (watcher) watcher.disconnect();
    watcher = undefined;
    if (restoreFocus) button.focus();
  }

  button.addEventListener('click', () => (isOpen ? close(true) : open()));
  document.addEventListener('pointerdown', (event) => {
    if (isOpen && event.target instanceof Node && !pop.contains(event.target) && !button.contains(event.target)) close(false);
  });

  return {
    /** Replace the list (an update, or the first list of a session). Shows or hides the button, renames it, updates an open popover in place, and announces a task that became the running one. */
    set(next) {
      todos = Array.isArray(next) ? next : [];
      button.hidden = todos.length === 0;
      button.dataset.state = markOf(todos);
      // The button keeps its own name (set in the page markup) while it is hidden for want of a list.
      if (todos.length) {
        const tip = tipText(todos, t);
        button.title = tip;
        button.setAttribute('aria-label', tip);
      }
      if (!todos.length) close(false);
      else if (isOpen) paint();
      const running = todos.find((x) => x.state === 'active');
      const said = running ? running.active || running.text : '';
      if (said && said !== announced) live.textContent = t('todo.announce', { task: said });
      announced = said;
    },
    open,
    close,
  };
}

module.exports = { createTodoHeader, todoItems, PAGE_ROWS };
