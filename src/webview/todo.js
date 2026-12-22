'use strict';
// The task list on the page: the pinned dock above the composer (copy key `tool.todo`, "Task list") and the list a `TodoWrite` row opens
// in the transcript. The host sends the whole list with every change, so an update replaces the older list; the rows of the
// transcript keep the history. Every string reaches the page as text.
const { h, markup } = require('./dom');
const { svg } = require('../core/panel-icons');
const { summary } = require('../core/todo-list');

const icon = (name) => markup(h('span', { class: 'glyph', 'aria-hidden': 'true' }), svg(name));

/**
 * `<ul>` of tasks: a mark per state (hollow ring waiting, activity ring running, check done) and the text (the present-tense form while
 * running). The state is also said in words for a screen reader.
 */
function todoItems(items, t) {
  return h('ul', { class: 'todo-items' }, items.map((item) => h('li', { class: 'todo-item', 'data-state': item.state },
    h('span', { class: 'todo-mark', 'aria-hidden': 'true' }, item.state === 'done' ? icon('check') : undefined),
    h('span', { class: 'sr-only', text: `${t(`todo.state.${item.state}`)}: ` }),
    h('span', { class: 'todo-text', text: item.state === 'active' && item.active ? item.active : item.text }))));
}

/**
 * The dock. `root` is the (hidden when empty) container; `onResize` is called after each paint so the page can keep the jump button
 * above it. Open by default while a task is not done, closed once all are done, until the user chooses (a click wins from then on).
 */
function createTodoDock({ root, t, onResize }) {
  let todos = [];
  let chosen;
  let announced = '';
  const live = h('div', { class: 'todo-live', role: 'status', 'aria-live': 'polite' });

  root.after(live);

  function paint() {
    root.replaceChildren();
    root.hidden = todos.length === 0;
    if (!todos.length) {
      onResize();
      return;
    }
    const sum = summary(todos);
    const open = chosen === undefined ? sum.done < sum.total : chosen;
    const current = sum.current ? (sum.current.state === 'active' && sum.current.active ? sum.current.active : sum.current.text) : '';
    const label = t(open ? 'todo.collapse' : 'todo.expand');
    const head = h('button', { type: 'button', class: 'todo-head', 'data-act': 'todo', 'aria-expanded': String(open), 'aria-label': `${t('tool.todo')}, ${t('todo.progress', { done: sum.done, total: sum.total })}. ${label}`, title: label },
      icon(open ? 'chevron-down' : 'chevron-right'),
      h('span', { class: 'todo-title', text: t('tool.todo') }),
      h('span', { class: 'todo-count muted', text: t('todo.progress', { done: sum.done, total: sum.total }) }),
      open ? undefined : h('span', { class: 'todo-current', text: current }));
    root.append(head, open ? h('div', { class: 'todo-body' }, todoItems(todos, t)) : undefined);
    onResize();
  }

  root.addEventListener('click', (event) => {
    if (!event.target.closest('[data-act="todo"]')) return;
    const sum = summary(todos);
    chosen = !(chosen === undefined ? sum.done < sum.total : chosen);
    paint();
    const head = root.querySelector('.todo-head');
    if (head) head.focus();
  });

  return {
    /** Replace the list (an update, or the first list of a session). Announces a task that became the running one. */
    set(next) {
      todos = Array.isArray(next) ? next : [];
      const running = todos.find((x) => x.state === 'active');
      const said = running ? running.active || running.text : '';
      paint();
      if (said && said !== announced) live.textContent = t('todo.announce', { task: said });
      announced = said;
    },
    paint,
  };
}

module.exports = { createTodoDock, todoItems };
