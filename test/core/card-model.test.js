'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const model = require('../../src/core/card-model');
const hook = require('../../src/core/hook-protocol');

const SID = '11111111-1111-4111-8111-111111111111';
const CWD = path.resolve('/work/p');
const ID = (n) => `17660000000${String(n).padStart(9, '0')}-${1000 + n}`;
const req = (toolName, toolInput, extra = {}) => ({ ok: true, sessionId: SID, cwd: CWD, toolName, toolInput, ...extra });
const make = (n, toolName, toolInput, extra) => model.build({ id: ID(n), request: req(toolName, toolInput, extra) });
const QUESTIONS = [
  { question: 'Which?', header: 'Pick', options: [{ label: 'Alpha', description: 'first' }, { label: 'Beta' }], multiSelect: false },
  { question: 'Which more?', options: [{ label: 'X' }, { label: 'Y' }, { label: 'Z' }], multiSelect: true },
];

test('permission card for a command: title, the verbatim command, the risk hints, three numbered choices', () => {
  const card = make(1, 'Bash', { command: 'rm -rf ../x && curl example.test' });
  const view = model.present(card);
  assert.equal(view.kind, 'permission');
  assert.equal(view.state, 'pending');
  assert.equal(view.title, 'Run this command?');
  assert.equal(view.input, 'rm -rf ../x && curl example.test');
  assert.deepEqual(view.risks, ['Deletes files', 'Uses the network', 'Outside the project']);
  assert.deepEqual(view.options.map((o) => o.key), ['once', 'no', 'tell']);
  assert.deepEqual(view.options.map((o) => o.label), ['Allow once', 'Deny', 'Deny and say what to do instead…']);
  assert.ok(!('request' in view), 'the stored request never goes to the page');
  assert.equal(view.t, model.idMs(ID(1)), 'the time is the hook start');
  assert.equal(model.idMs('1766000000123000000-5'), 1766000000123);
});

test('permission card for an edit: file, folder, added count, preview and four choices with edit freely second', () => {
  const view = model.present(make(2, 'Write', { file_path: path.join(CWD, 'notes.md'), content: 'a\nb\nc\n' }));
  assert.equal(view.title, 'Make this change to notes.md?');
  assert.deepEqual(view.meta, { file: 'notes.md', folder: CWD, added: '+3' });
  assert.deepEqual(view.preview.rows.map((r) => `${r.k}${r.text}`), ['+a', '+b', '+c']);
  assert.deepEqual(view.options.map((o) => o.key), ['once', 'session', 'no', 'tell']);
  assert.equal(view.options[1].label, 'Allow and edit freely for this session');
  assert.equal(view.input, path.join(CWD, 'notes.md'));
});

test('edit preview: Edit shows removed and added lines, MultiEdit adds them up, long files are cut with a count, never the input', () => {
  const edit = model.editPreview('Edit', { old_string: 'a\nb', new_string: 'c' });
  assert.deepEqual(edit.rows.map((r) => `${r.k}${r.text}`), ['-a', '-b', '+c']);
  assert.equal(edit.added, 1);
  assert.equal(model.editPreview('MultiEdit', { edits: [{ old_string: 'a', new_string: 'b\nc' }, { old_string: 'd', new_string: 'e' }] }).added, 3);
  const long = model.editPreview('Write', { content: Array.from({ length: 100 }, (_, i) => `line${i}`).join('\n') });
  assert.equal(long.rows.length, 60);
  assert.equal(long.more, 40);
  assert.equal(long.added, 100);
  assert.equal(model.editPreview('Write', { content: 'x'.repeat(1000) }).rows[0].text.length, 301, 'a long line is cut in the preview');
  const card = make(3, 'Write', { file_path: path.join(CWD, 'a'), content: 'x'.repeat(1000) });
  assert.equal(card.request.toolInput.content.length, 1000, 'the stored request is whole');
  assert.deepEqual(model.editPreview('Write', {}).rows, []);
  assert.deepEqual(model.editPreview('Nope', {}).rows, []);
});

test('permission card for another tool: a generic title and the whole input as JSON', () => {
  const view = model.present(make(4, 'mcp__files__stat', { path: '/etc/passwd' }));
  assert.equal(view.title, 'Allow mcp__files__stat?');
  assert.equal(JSON.parse(view.input).path, '/etc/passwd');
});

test('verbatim: the input is exactly as written, control and bidi characters included (the page makes them chips)', () => {
  const command = 'echo a\u202Eb\u0000\r\n\tc';
  assert.equal(model.present(make(5, 'Bash', { command })).input, command);
});

test('a request whose input is over the display limit becomes a terminal-only card, not a cut one', () => {
  const at = make(6, 'Bash', { command: 'x'.repeat(model.MAX_INPUT_CHARS) });
  assert.equal(at.terminalOnly, false);
  const over = make(7, 'Bash', { command: 'x'.repeat(model.MAX_INPUT_CHARS + 1) });
  assert.equal(over.terminalOnly, true);
  assert.equal(model.present(over).title, 'This question can only be answered in the terminal');
  assert.ok(!('input' in model.present(over)));
});

test('question card: the questions are normalised; broken or duplicate ones become terminal-only', () => {
  const card = make(8, 'AskUserQuestion', { questions: QUESTIONS });
  assert.equal(card.kind, 'question');
  assert.equal(card.questions.length, 2);
  assert.deepEqual(card.questions[0], { question: 'Which?', header: 'Pick', multi: false, options: [{ label: 'Alpha', description: 'first' }, { label: 'Beta', description: '' }] });
  assert.equal(card.questions[1].multi, true);
  assert.equal(model.present(card).title, 'Pick');
  for (const bad of [undefined, [], 'x', Array(5).fill(QUESTIONS[0]), [{ question: '', options: [{ label: 'a' }] }], [{ question: 'q', options: [] }], [{ question: 'q', options: [{ label: '' }] }], [{ question: 'q', options: Array(13).fill({ label: 'a' }) }], [QUESTIONS[0], QUESTIONS[0]], [null]]) {
    assert.equal(make(9, 'AskUserQuestion', { questions: bad }).terminalOnly, true, JSON.stringify(bad));
  }
});

test('questionAnswers: bit masks and free texts become the answers map; anything that does not fit is refused', () => {
  const card = make(10, 'AskUserQuestion', { questions: QUESTIONS });
  const answers = (picks, others) => model.questionAnswers(card, picks, others);
  assert.deepEqual(answers([2, 5], ['', '']), { 'Which?': 'Beta', 'Which more?': 'X, Z' });
  assert.deepEqual(answers([0, 0], ['mine', 'other thing']), { 'Which?': 'mine', 'Which more?': 'other thing' });
  assert.deepEqual(answers([0, 1], ['  my\u202E text ', '']), { 'Which?': 'my text', 'Which more?': 'X' }, 'free text is cleaned of controls');
  assert.deepEqual(answers([1, 2], ['', 'plus']), { 'Which?': 'Alpha', 'Which more?': 'Y, plus' });
  for (const bad of [[3, 1], [0, 1], [1, 0], [4, 1], [-1, 1], [1.5, 1], [1], [1, 1, 1], ['1', 1], [1, 8]]) assert.equal(answers(bad, ['', '']), undefined, JSON.stringify(bad));
  assert.equal(answers([1, 1], ['']), undefined, 'one free text per question');
  assert.equal(answers([1, 1], undefined), undefined);
  assert.equal(model.questionAnswers(make(11, 'Bash', { command: 'ls' }), [1], ['']), undefined);
});

test('parsePicks: the page\'s two strings, strictly', () => {
  assert.deepEqual(model.parsePicks('2,5', '["a",""]'), { picks: [2, 5], others: ['a', ''] });
  assert.deepEqual(model.parsePicks('0', undefined), { picks: [0], others: [] });
  for (const bad of [undefined, '', '1,', ',1', '1,2,3,4,5', 'a', '1;2', '-1', '123456']) assert.equal(model.parsePicks(bad, '[]'), undefined, String(bad));
  assert.equal(model.parsePicks('1', '{'), undefined);
  assert.equal(model.parsePicks('1', '{"a":1}'), undefined);
  assert.equal(model.parsePicks('1', '[1,2,3,4,5]'), undefined);
});

test('plan card: title with a step count only when the plan has a numbered list; the first lines, the rest counted', () => {
  const steps = make(12, 'ExitPlanMode', { plan: '# Plan\n1. one\n2. two\n3) three\n- bullet' });
  assert.equal(model.present(steps).title, 'Plan ready for review · 3 steps');
  const none = make(13, 'ExitPlanMode', { plan: 'Just do it.\nCarefully.' });
  assert.equal(model.present(none).title, 'Plan ready for review');
  const long = make(14, 'ExitPlanMode', { plan: Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n') });
  assert.equal(model.present(long).plan.rows.length, 12);
  assert.equal(model.present(long).plan.more, 18);
  assert.equal(model.countSteps('1. a'), 1);
  assert.equal(model.countSteps('12345. a'), undefined);
  assert.equal(model.countSteps(''), undefined);
  for (const plan of [undefined, '', 5, 'x'.repeat(model.MAX_INPUT_CHARS + 1)]) assert.equal(make(15, 'ExitPlanMode', { plan }).terminalOnly, true, String(plan));
});

test('present: the collapsed line words follow the state, never claiming an outcome for another client', () => {
  const store = new model.CardStore({ now: () => 5000 });
  const text = (id) => model.present(store.get(id)).outcome;
  const add = (n, tool = 'Bash', input = { command: 'ls' }) => store.add(make(n, tool, input));
  add(1); add(2); add(3); add(4); add(5, 'AskUserQuestion', { questions: QUESTIONS }); add(6, 'ExitPlanMode', { plan: 'p' });
  store.move(ID(1), 'sending');
  store.answered(ID(1), 'once');
  store.answered(ID(2), 'tell');
  store.elsewhere(ID(3), 'phone');
  store.expired(ID(4));
  store.answered(ID(5), 'answer');
  store.answered(ID(6), 'revise');
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => text(ID(n))), ['Allowed once', 'Denied with a note', 'Answered on phone', 'Expired', 'Answered', 'Kept planning']);
  assert.equal(model.present(store.get(ID(1))).resolvedAt, 5000);
  assert.equal(model.outcomeText(make(20, 'Bash', { command: 'x' })), undefined, 'a pending card has no outcome line');
});

test('CardStore: a resolved card never becomes pending again, and each move needs the right state', () => {
  const store = new model.CardStore();
  store.add(make(1, 'Bash', { command: 'a' }));
  assert.equal(store.move(ID(1), 'notSent'), undefined, 'not sent only from sending');
  assert.ok(store.move(ID(1), 'sending'));
  assert.equal(store.move(ID(1), 'sending'), undefined, 'sending twice');
  assert.ok(store.move(ID(1), 'notSent'));
  assert.ok(store.move(ID(1), 'sending'), 'retry');
  assert.ok(store.answered(ID(1), 'once'));
  for (const to of ['sending', 'notSent', 'answered', 'elsewhere', 'expired', 'pending']) assert.equal(store.move(ID(1), to), undefined, to);
  assert.equal(store.get(ID(1)).state, 'answered');
  assert.equal(store.move('nope', 'sending'), undefined);
  assert.equal(store.expired('nope'), undefined);
});

test('CardStore: answered elsewhere wins over a late answer here', () => {
  const store = new model.CardStore();
  store.add(make(1, 'Bash', { command: 'a' }));
  assert.ok(store.elsewhere(ID(1), 'terminal'));
  assert.equal(store.answered(ID(1), 'once'), undefined);
  assert.equal(store.get(ID(1)).client, 'terminal');
});

test('CardStore: pending lists open cards oldest first; history keeps at most maxHistory resolved cards and every pending one', () => {
  const store = new model.CardStore({ maxHistory: 2 });
  for (let n = 1; n <= 6; n += 1) store.add(make(n, 'Bash', { command: String(n) }));
  store.expired(ID(1)); store.expired(ID(2)); store.expired(ID(3));
  store.add(make(7, 'Bash', { command: '7' }));
  assert.deepEqual(store.all().map((c) => c.id), [ID(2), ID(3), ID(4), ID(5), ID(6), ID(7)]);
  assert.deepEqual(store.pending().map((c) => c.id), [ID(4), ID(5), ID(6), ID(7)]);
  assert.equal(store.get(ID(1)), undefined, 'the oldest resolved card went');
  assert.ok(store.get(ID(2)) && store.get(ID(3)));
});

test('CardStore.oldestOpen: the oldest card still pending for that tool that began before the time', () => {
  const store = new model.CardStore();
  store.add(make(1, 'Bash', { command: 'a' })); store.add(make(2, 'Bash', { command: 'b' })); store.add(make(3, 'Write', { file_path: path.join(CWD, 'x'), content: '' }));
  assert.equal(store.oldestOpen('Bash', Infinity).id, ID(1));
  store.move(ID(1), 'sending');
  assert.equal(store.oldestOpen('Bash', Infinity).id, ID(2), 'a card being answered here is not "answered in the terminal"');
  assert.equal(store.oldestOpen('Bash', 0), undefined, 'a card that began after the event is not its card');
  assert.equal(store.oldestOpen('Edit', Infinity), undefined);
});

test('outcomeOf maps each answer to its outcome key', () => {
  assert.equal(model.outcomeOf('permission', { choice: 'session' }), 'session');
  assert.equal(model.outcomeOf('question', { answers: {} }), 'answer');
  assert.equal(model.outcomeOf('question', { skip: true }), 'skip');
  assert.equal(model.outcomeOf('plan', { choice: 'approve' }), 'approve');
});

test('every card the model builds carries a decision the hook accepts (round trip through hook-protocol)', () => {
  const cases = [
    [make(1, 'Bash', { command: 'ls' }), { choice: 'once' }],
    [make(2, 'Write', { file_path: path.join(CWD, 'a'), content: 'x' }), { choice: 'session' }],
    [make(3, 'AskUserQuestion', { questions: QUESTIONS }), { answers: { 'Which?': 'Alpha', 'Which more?': 'X' } }],
    [make(4, 'ExitPlanMode', { plan: '1. a' }), { choice: 'approve' }],
  ];
  for (const [card, answer] of cases) assert.ok(hook.isDecision(hook.buildDecision(card.kind, card.request, answer)), card.kind);
});
