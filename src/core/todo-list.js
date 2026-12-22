'use strict';
// The session's task list, from the records of the tools that write it (no `vscode` import, no Node module: the page bundles `summary` and `tipText`).
// Two families write it. `TodoWrite` carries the whole list in every call (`input.todos`: content, status, activeForm), so the newest call
// is the list. `TaskCreate` (subject, activeForm; the new task's id comes back in the result's `toolUseResult.task.id`) and `TaskUpdate`
// (taskId, status, subject, activeForm) change one task at a time, so the list is those calls folded in order. Statuses: pending,
// in_progress (shown as `active`), completed (`done`); a task updated to `deleted` is dropped.
// Complexity: O(blocks of the records given) time, O(tasks) space.
const { visibleLine } = require('./visible-text');

/** The tools that write the list. */
const TOOLS = Object.freeze(['TodoWrite', 'TaskCreate', 'TaskUpdate']);
/** Characters of one task's text: a bound on the message, the task is never longer in practice. */
const MAX_TEXT = 4000;
const STATE_OF = Object.freeze({ pending: 'pending', in_progress: 'active', completed: 'done' });

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v) => (typeof v === 'string' ? visibleLine(v.replace(/\s+/g, ' ').trim()).slice(0, MAX_TEXT) : '');
const stateOf = (status, fallback) => (Object.prototype.hasOwnProperty.call(STATE_OF, status) ? STATE_OF[status] : fallback);

const blocksOf = (doc) => (isObject(doc) && isObject(doc.message) && Array.isArray(doc.message.content) ? doc.message.content.filter(isObject) : []);

/** The task the result of a `TaskCreate` named: its id as text, or undefined. */
function createdId(doc) {
  const task = isObject(doc) && isObject(doc.toolUseResult) ? doc.toolUseResult.task : undefined;
  const id = isObject(task) ? task.id : undefined;
  return typeof id === 'string' || Number.isInteger(id) ? String(id).slice(0, 80) : undefined;
}

/** The list a `TodoWrite` call states, in its order. Items without text are dropped. */
function fromTodoWrite(input) {
  const out = [];
  (Array.isArray(input.todos) ? input.todos : []).forEach((todo, n) => {
    if (!isObject(todo)) return;
    const content = text(todo.content);
    if (!content) return;
    out.push({ id: `w${n}`, text: content, active: text(todo.activeForm), state: stateOf(todo.status, 'pending') });
  });
  return out;
}

/**
 * The task list after `docs` (parsed records in chain order). `[{ id, text, active, state }]`: `active` is the present-tense form shown
 * while the task runs ('' when the call gave none), `state` one of pending, active, done. A call with no result yet leaves its task with
 * the call's own id until the result names it.
 */
function foldTodos(docs) {
  let list = [];
  const created = new Map();
  for (const doc of docs) {
    for (const block of blocksOf(doc)) {
      const input = isObject(block.input) ? block.input : {};
      if (block.type === 'tool_use' && block.name === 'TodoWrite') {
        list = fromTodoWrite(input);
        created.clear();
      } else if (block.type === 'tool_use' && block.name === 'TaskCreate') {
        const task = { id: `u${String(block.id).slice(0, 70)}`, text: text(input.subject), active: text(input.activeForm), state: 'pending' };
        if (task.text) {
          list.push(task);
          created.set(block.id, task);
        }
      } else if (block.type === 'tool_use' && block.name === 'TaskUpdate') {
        const id = typeof input.taskId === 'string' || Number.isInteger(input.taskId) ? String(input.taskId) : undefined;
        const at = id === undefined ? -1 : list.findIndex((t) => t.id === id);
        if (at < 0) continue;
        if (input.status === 'deleted') list.splice(at, 1);
        else {
          list[at].state = stateOf(input.status, list[at].state);
          if (text(input.subject)) list[at].text = text(input.subject);
          if (text(input.activeForm)) list[at].active = text(input.activeForm);
        }
      } else if (block.type === 'tool_result' && created.has(block.tool_use_id)) {
        const task = created.get(block.tool_use_id);
        created.delete(block.tool_use_id);
        if (block.is_error === true) list = list.filter((t) => t !== task);
        else task.id = createdId(doc) || task.id;
      }
    }
  }
  return list;
}

/** `{ done, total, current }`: the count of finished tasks, all tasks, and the one to show beside the count (the running one, else the first waiting, else none). */
function summary(list) {
  const done = list.filter((t) => t.state === 'done').length;
  const now = list.find((t) => t.state === 'active') || list.find((t) => t.state === 'pending');
  return { done, total: list.length, current: now || null };
}

/** Characters of the current task's name kept in the tooltip (the popover shows it whole). */
const TIP_TASK_CHARS = 80;

/** `text` cut to `max` characters with an ellipsis, never inside a surrogate pair. */
function ellipsis(text, max) {
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}\u2026` : text;
}

/**
 * The tooltip of the header button, a text summary in one or two lines: "Task list: 3 of 7 done. Now: Fixing the footer" (the running
 * task in its present-tense form), "... Next: X" when none runs yet, "all 7 done" when every task is done; '' for no tasks. `t` is the copy
 * lookup (`todo.tip*`). O(tasks).
 */
function tipText(list, t) {
  const { done, total, current } = summary(list);
  if (!total) return '';
  if (done === total) return t('todo.tip.all', { total });
  if (!current) return t('todo.tip', { done, total });
  const task = ellipsis(current.state === 'active' && current.active ? current.active : current.text, TIP_TASK_CHARS);
  return t(current.state === 'active' ? 'todo.tip.now' : 'todo.tip.next', { done, total, task });
}

/** The mark on the header button: `active` while a task runs, `done` once every task is done, else `none` (the tooltip says the same in words). */
function markOf(list) {
  const { done, total } = summary(list);
  if (list.some((x) => x.state === 'active')) return 'active';
  return total > 0 && done === total ? 'done' : 'none';
}

module.exports = { tipText, markOf, ellipsis, TIP_TASK_CHARS, foldTodos, summary, fromTodoWrite, TOOLS, MAX_TEXT, STATE_OF };
