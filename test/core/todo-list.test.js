'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { foldTodos, summary } = require('../../src/core/todo-list');
const { TranscriptSession } = require('../../src/core/transcript-session');
const { Transcript, SESSION } = require('./transcript-fixture');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

async function sessionOf(t) {
  const dir = tempDir('todo-');
  const file = path.join(dir, `${SESSION}.jsonl`);
  fs.writeFileSync(file, t.text_());
  const s = new TranscriptSession({ file, cwd: '/w/repo' });
  await s.refresh();
  return s;
}

const write = (todos) => ({ todos });
const todo = (content, status, activeForm = '') => ({ content, status, activeForm });

test('TodoWrite: the newest call is the whole list; states map to pending, active, done', async () => {
  const t = new Transcript();
  t.user('go');
  const a = t.tool('TodoWrite', write([todo('Read', 'pending', 'Reading'), todo('Fix', 'pending')]));
  t.result(a.id, 'ok');
  const b = t.tool('TodoWrite', write([todo('Read', 'completed'), todo('Fix', 'in_progress', 'Fixing'), todo('Test', 'pending')]));
  t.result(b.id, 'ok');
  const list = await (await sessionOf(t)).todoList();
  assert.deepEqual(list.map((x) => [x.text, x.state, x.active]), [['Read', 'done', ''], ['Fix', 'active', 'Fixing'], ['Test', 'pending', '']]);
  assert.deepEqual(summary(list), { done: 1, total: 3, current: list[1] });
});

test('TaskCreate and TaskUpdate fold in order; the result names the id; deleted drops; an unknown status keeps the state', async () => {
  const t = new Transcript();
  t.user('go');
  const c1 = t.tool('TaskCreate', { subject: 'One', activeForm: 'Doing one' });
  t.result(c1.id, 'created', { extra: { toolUseResult: { task: { id: '7', subject: 'One' } } } });
  const c2 = t.tool('TaskCreate', { subject: 'Two' });
  t.result(c2.id, 'created', { extra: { toolUseResult: { task: { id: '8', subject: 'Two' } } } });
  const u1 = t.tool('TaskUpdate', { taskId: '7', status: 'in_progress' });
  t.result(u1.id, 'ok');
  const u2 = t.tool('TaskUpdate', { taskId: '8', status: 'deleted' });
  t.result(u2.id, 'ok');
  const u3 = t.tool('TaskUpdate', { taskId: '7', status: 'weird', subject: 'One!' });
  t.result(u3.id, 'ok');
  const list = await (await sessionOf(t)).todoList();
  assert.deepEqual(list.map((x) => [x.id, x.text, x.state]), [['7', 'One!', 'active']]);
});

test('edge cases: no todo calls, a failed create, an update of an unknown task, empty and non-object entries, hidden characters', () => {
  assert.deepEqual(foldTodos([]), []);
  assert.deepEqual(foldTodos([null, { message: { content: 'text' } }]), []);
  const use = (name, input, id) => ({ message: { content: [{ type: 'tool_use', id, name, input }] } });
  const docs = [
    use('TaskCreate', { subject: 'Bad' }, 'a'),
    { message: { content: [{ type: 'tool_result', tool_use_id: 'a', is_error: true }] } },
    use('TaskUpdate', { taskId: '99', status: 'completed' }, 'b'),
    use('TodoWrite', write([null, todo('', 'pending'), todo('a‮b', 'completed')]), 'c'),
  ];
  const list = foldTodos(docs);
  assert.equal(list.length, 1);
  assert.match(list[0].text, /<U\+202E>/);
  assert.equal(summary([]).current, null);
});

test('a rewind drops the todo calls of the abandoned branch; the list is cached while the chain is the same', async () => {
  const t = new Transcript();
  const first = t.user('go');
  const a = t.tool('TodoWrite', write([todo('Old', 'pending')]));
  t.result(a.id, 'ok');
  t.user('again', { parent: first });
  const b = t.tool('TodoWrite', write([todo('New', 'pending')]));
  t.result(b.id, 'ok');
  const s = await sessionOf(t);
  const list = await s.todoList();
  assert.deepEqual(list.map((x) => x.text), ['New']);
  assert.equal(await s.todoList(), list);
});

test('the row of a TodoWrite carries the list and its count; a TaskUpdate carries its new state', async () => {
  const t = new Transcript();
  t.user('go');
  const a = t.tool('TodoWrite', write([todo('A', 'completed'), todo('B', 'in_progress', 'Doing B')]));
  t.result(a.id, 'ok');
  const u = t.tool('TaskUpdate', { taskId: '3', status: 'completed' });
  t.result(u.id, 'ok');
  const s = await sessionOf(t);
  const group = (await s.window(0, s.size)).items.find((i) => i.k === 'tools');
  const [w, up] = group.rows;
  assert.equal(w.kind, 'todo');
  assert.equal(w.desc, 'B');
  assert.deepEqual(w.todo, { done: 1, total: 2 });
  assert.deepEqual(w.body.items.map((x) => x.state), ['done', 'active']);
  assert.deepEqual(up.todo, { state: 'done' });
});
