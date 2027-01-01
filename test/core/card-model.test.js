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
  assert.equal(view.toolName, 'Write', 'the page picks the header glyph from the tool');
  assert.deepEqual(view.meta, { file: 'notes.md', folder: CWD, added: '+3' });
  assert.deepEqual(view.preview.rows.map((r) => `${r.k}${r.text}`), ['+a', '+b', '+c']);
  assert.deepEqual(view.options.map((o) => o.key), ['once', 'session', 'no', 'tell']);
  assert.equal(view.options[1].label, 'Allow and edit freely for this session');
  assert.equal(view.input, path.join(CWD, 'notes.md'));
});

test('the folder of an edit reads ~ under the home folder, and whole outside it', () => {
  const home = path.resolve('/home/u');
  const folderOf = (dir) => model.present(model.build({ id: '17660000000000000001-1', request: req('Write', { file_path: path.join(dir, 'a.md'), content: 'a\n' }), home })).meta.folder;
  assert.equal(folderOf(path.join(home, 'work', 'app')), ['~', 'work', 'app'].join(path.sep));
  assert.equal(folderOf(path.resolve('/srv/app')), path.resolve('/srv/app'));
  assert.equal(folderOf(path.resolve('/home/uu/app')), path.resolve('/home/uu/app'), 'a folder that only starts with the same letters is not under home');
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

test('a request over the display limit becomes a large card: head and tail, the count not shown, Allow locked until the text was opened', () => {
  const at = make(6, 'Bash', { command: 'x'.repeat(model.MAX_INPUT_CHARS - 20) });
  assert.equal(at.large, undefined);
  assert.equal(model.present(at).large, undefined);
  const command = `HEAD${'x'.repeat(model.MAX_INPUT_CHARS)}TAIL`;
  const over = make(7, 'Bash', { command });
  const view = model.present(over);
  assert.equal(view.title, 'Run this command?');
  assert.ok(view.input.startsWith('HEAD') && view.input.endsWith('TAIL'));
  assert.ok(view.input.length < 10000, 'only the head and the tail are drawn');
  assert.equal(view.large.locked, true);
  assert.ok(view.large.hidden > model.MAX_INPUT_CHARS - 10000);
  assert.match(view.large.text, /^\d+ characters not shown here$/);
  assert.equal(view.canOpen, true);
  assert.equal(model.grantLocked(over, 'once'), true);
  assert.equal(model.grantLocked(over, 'session'), true);
  assert.equal(model.grantLocked(over, 'no'), false, 'Deny is never locked');
  assert.equal(model.grantLocked(over, 'tell'), false);
  over.opened = true;
  assert.equal(model.grantLocked(over, 'once'), false);
  assert.equal(model.present(over).large.locked, false);
  assert.ok(model.requestDocument('Bash', { command }).includes(command), 'the document holds the whole command');
});

test('hidden fields: every tool_input key that the input line and the preview do not show is listed verbatim', () => {
  const bash = model.present(make(20, 'Bash', { command: 'ls', description: 'list', run_in_background: true, timeout: 5000, dangerouslyDisableSandbox: true }));
  assert.deepEqual(bash.fields, [
    { name: 'description', value: 'list' }, { name: 'run_in_background', value: 'true' }, { name: 'timeout', value: '5000' }, { name: 'dangerouslyDisableSandbox', value: 'true' },
  ]);
  assert.equal(bash.input, 'ls');
  assert.deepEqual(model.present(make(21, 'Bash', { command: 'ls' })).fields, [], 'nothing hidden, nothing listed');
  const edit = model.present(make(22, 'Edit', { file_path: path.join(CWD, 'a'), old_string: 'x', new_string: 'y', replace_all: true }));
  assert.deepEqual(edit.fields, [{ name: 'replace_all', value: 'true' }]);
  const read = model.present(make(23, 'Read', { file_path: path.join(CWD, 'a'), offset: 10, limit: { n: 1 } }));
  assert.deepEqual(read.fields, [{ name: 'offset', value: '10' }, { name: 'limit', value: '{\n  "n": 1\n}' }]);
  assert.deepEqual(model.present(make(24, 'mcp__x__y', { a: 1 })).fields, [], 'the JSON input of another tool already holds every key');
});

test('hidden fields: a value of the wrong type is not "shown" by the preview, so it is listed too', () => {
  assert.deepEqual(model.hiddenFields('Bash', { command: 7 }).map((f) => f.name), ['command']);
  assert.deepEqual(model.hiddenFields('Write', { file_path: '/a', content: ['x'] }).map((f) => f.name), ['content']);
  assert.deepEqual(model.hiddenFields('MultiEdit', { file_path: '/a', edits: [{ old_string: 'a', new_string: 'b' }] }), []);
  assert.deepEqual(model.hiddenFields('MultiEdit', { file_path: '/a', edits: [{ old_string: 'a', new_string: 'b', replace_all: true }] }).map((f) => f.name), ['edits']);
  assert.deepEqual(model.hiddenFields('MultiEdit', { file_path: '/a', edits: [null] }).map((f) => f.name), ['edits']);
  assert.deepEqual(model.hiddenFields('Edit', {}), []);
});

test('hidden fields count toward the size limit: a large field makes a large card, never a silent cut', () => {
  const file = path.join(CWD, 'a');
  assert.ok(make(25, 'Bash', { command: 'ls', description: 'x'.repeat(model.MAX_INPUT_CHARS) }).large);
  assert.equal(make(26, 'Read', { file_path: file, note: 'x'.repeat(100) }).large, undefined);
});

test('a long new_string: the preview is cut and says so, the editor document holds all of it', () => {
  const file = path.join(CWD, 'big.txt');
  const longLine = 'y'.repeat(model.MAX_INPUT_CHARS / 10);
  const lines = Array.from({ length: 100 }, (_, i) => `line${i}`).join('\n');
  for (const [n, input] of [[30, { file_path: file, old_string: 'a', new_string: lines }], [31, { file_path: file, old_string: 'a', new_string: longLine }]]) {
    const view = model.present(make(n, 'Edit', input));
    assert.equal(view.partial, true, 'the card says that its preview is cut');
    assert.equal(view.canOpen, true);
    const doc = model.editDocument('Edit', input);
    assert.ok(doc.includes(input.new_string), 'the document holds the whole new text');
  }
  const small = model.present(make(32, 'Edit', { file_path: file, old_string: 'a', new_string: 'b' }));
  assert.equal(small.partial, false);
  assert.equal(small.canOpen, true, 'Open in editor is offered for every edit');
  assert.equal(model.present(make(33, 'Bash', { command: 'ls' })).canOpen, false);
  assert.equal(model.present(make(34, 'Write', { file_path: file, content: Array.from({ length: 61 }, () => 'l').join('\n') })).partial, true, '61 lines is one over the preview');
  assert.equal(model.present(make(35, 'Write', { file_path: file, content: Array.from({ length: 60 }, () => 'l').join('\n') })).partial, false, '60 lines fit');
  const many = { file_path: file, edits: Array.from({ length: 51 }, () => ({ old_string: 'a', new_string: 'b' })) };
  assert.equal(model.present(make(36, 'MultiEdit', many)).partial, true, 'an edit that the preview skipped counts as cut');
  assert.equal(model.editDocument('MultiEdit', many).split('--- edit ').length - 1, 51, 'and the document holds all 51');
});

test('editDocument: file, every old and new text, every other field; hidden characters are written out', () => {
  const file = path.join(CWD, 'a.txt');
  const doc = model.editDocument('Edit', { file_path: file, old_string: 'a\u202Eb', new_string: 'c\u0000d\te', replace_all: true });
  assert.equal(doc, `Edit ${file}\n\n--- edit: replace\na⟦U+202E⟧b\n--- with\nc⟦U+0000⟧d\te\n\n\n--- replace_all\ntrue`);
  assert.equal(model.editDocument('Write', { file_path: file, content: 'x\r\ny\u200Bz' }), `Write ${file}\n\nx\ny⟦U+200B⟧z`);
  assert.match(model.editDocument('NotebookEdit', { notebook_path: '/n.ipynb', new_source: 'print(1)', cell_id: 'c1', edit_mode: 'replace' }), /--- cell_id\nc1\n\n--- edit_mode\nreplace$/);
  assert.match(model.editDocument('MultiEdit', { file_path: file, edits: [{ old_string: 'a', new_string: 'b' }, 3] }), /--- edit 1 of 2: replace\na\n--- with\nb\n\n--- edit 2: 3\n/);
  assert.equal(model.editDocument('Bash', { command: 'x' }).startsWith('Bash \n'), true, 'no file: the header is bare, nothing is invented');
});

test('visibleText: controls, bidi, zero width and tag characters become U+ codes; a tab and a line break stay', () => {
  assert.equal(model.visibleText('a\tb\nc\r\nd'), 'a\tb\nc\nd');
  assert.equal(model.visibleText('\u202Ex\u2066\u200D\u{E0041}\u007F'), '⟦U+202E⟧x⟦U+2066⟧⟦U+200D⟧⟦U+E0041⟧⟦U+007F⟧');
  assert.equal(model.visibleText(''), '');
});

test('question card: the questions are normalised; broken or duplicate ones become a raw card with only Deny', () => {
  const card = make(8, 'AskUserQuestion', { questions: QUESTIONS });
  assert.equal(card.kind, 'question');
  assert.equal(card.questions.length, 2);
  assert.deepEqual(card.questions[0], { question: 'Which?', header: 'Pick', multi: false, options: [{ label: 'Alpha', description: 'first' }, { label: 'Beta', description: '' }] });
  assert.equal(card.questions[1].multi, true);
  assert.equal(model.present(card).title, 'Pick');
  for (const bad of [undefined, [], 'x', Array(5).fill(QUESTIONS[0]), [{ question: '', options: [{ label: 'a' }] }], [{ question: 'q', options: [] }], [{ question: 'q', options: [{ label: '' }] }], [{ question: 'q', options: Array(13).fill({ label: 'a' }) }], [QUESTIONS[0], QUESTIONS[0]], [null]]) {
    const raw = make(9, 'AskUserQuestion', { questions: bad });
    assert.equal(raw.kind, 'permission', JSON.stringify(bad));
    const view = model.present(raw);
    assert.equal(view.title, 'This request could not be drawn as a form. This is what it sent');
    assert.deepEqual(view.options.map((o) => o.key), ['no', 'tell'], 'only Deny and Deny with a note');
    assert.ok(view.input.includes('questions') || bad === undefined);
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

test('plan card: title with a step count only when the plan has a numbered list; the whole text, marked', () => {
  const steps = make(12, 'ExitPlanMode', { plan: '# Plan\n1. one\n2. two\n3) three\n- bullet' });
  assert.equal(model.present(steps).title, 'Plan ready for review · 3 steps');
  const none = make(13, 'ExitPlanMode', { plan: 'Just do it.\nCarefully.' });
  assert.equal(model.present(none).title, 'Plan ready for review');
  const text = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n');
  const long = make(14, 'ExitPlanMode', { plan: text });
  const shown = model.present(long).plan;
  assert.deepEqual([shown.text, shown.rev.length, shown.edit], [text, 16, undefined], 'all of it, and no file to edit without a file');
  const rev = shown.rev;
  model.setPlan(long, `${text}\nmore`);
  assert.notEqual(model.present(long).plan.rev, rev, 'a changed text has another mark');
  assert.equal(model.countSteps('1. a'), 1);
  assert.equal(model.countSteps('12345. a'), undefined);
  assert.equal(model.countSteps(''), undefined);
  for (const plan of [undefined, '', 5]) assert.deepEqual(model.present(make(15, 'ExitPlanMode', { plan })).options.map((o) => o.key), ['no', 'tell'], String(plan));
  const huge = make(16, 'ExitPlanMode', { plan: `1. a\n${'x'.repeat(model.MAX_INPUT_CHARS + 1)}` });
  assert.equal(huge.kind, 'plan');
  assert.equal(model.present(huge).large.locked, true);
  assert.equal(model.grantLocked(huge, 'approve'), true);
  assert.equal(model.grantLocked(huge, 'revise'), false);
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

test('present: an expired card says why in one line, naming only the cause the host recorded; every other state has no such line', () => {
  const store = new model.CardStore({ now: () => 5000 });
  const causes = ['timeout', 'stopped', 'changed', 'unknown', undefined, 'evil', ''];
  causes.forEach((cause, i) => {
    store.add(make(30 + i, 'Bash', { command: 'ls' }));
    store.expired(ID(30 + i), cause);
  });
  const lines = causes.map((_, i) => model.present(store.get(ID(30 + i))).expiry);
  assert.deepEqual(lines, [
    'No answer within 10 minutes. If the session still asks, answer where it runs',
    'The turn stopped before an answer',
    'The request changed or closed, so your answer was not sent',
    'Closed before an answer was confirmed. If the session still asks, answer where it runs',
    'Closed before an answer was confirmed. If the session still asks, answer where it runs',
    'Closed before an answer was confirmed. If the session still asks, answer where it runs',
    'Closed before an answer was confirmed. If the session still asks, answer where it runs',
  ], 'a missing or unknown cause is never turned into a known one');
  assert.deepEqual(causes.map((_, i) => store.get(ID(30 + i)).expiry), ['timeout', 'stopped', 'changed', 'unknown', 'unknown', 'unknown', 'unknown']);
  assert.equal(require('../../src/core/hook-settings').WAIT_SECONDS / 60, 10, 'the minutes come from the hook\'s own wait');
  // A card whose expiry was recorded by an older build (no cause) and one moved by the key route (no patch) read as unknown too.
  store.add(make(40, 'Bash', { command: 'ls' }));
  store.move(ID(40), 'expired');
  assert.match(model.present(store.get(ID(40))).expiry, /^Closed before an answer was confirmed/);
  store.add(make(41, 'Bash', { command: 'ls' }));
  assert.equal(model.present(store.get(ID(41))).expiry, undefined, 'pending: no expiry line');
  store.answered(ID(41), 'once');
  assert.equal(model.present(store.get(ID(41))).expiry, undefined, 'answered: no expiry line');
  store.add(make(42, 'Bash', { command: 'ls' }));
  store.expired(ID(42), 'timeout');
  assert.equal(store.expired(ID(42), 'stopped'), undefined, 'the first cause stays: an expired card does not expire again');
  assert.equal(store.get(ID(42)).expiry, 'timeout');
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
  const approve = JSON.parse(hook.buildDecision('plan', cases[3][0].request, cases[3][1])).hookSpecificOutput.decision;
  assert.deepEqual(approve.updatedPermissions, [{ type: 'setMode', mode: 'default', destination: 'session' }]);
});

test('the states of the key route: checking, unconfirmed, stale and gone move as planned and a resolved card stays', () => {
  const store = new model.CardStore();
  const open = (n) => {
    const item = make(n, 'Bash', { command: 'ls' });
    item.state = 'checking';
    return store.add(item);
  };
  const a = open(10);
  assert.ok(model.PENDING_STATES.includes('checking') && model.PENDING_STATES.includes('unconfirmed'));
  assert.equal(store.move(a.id, 'pending').state, 'pending');
  assert.equal(store.move(a.id, 'checking').state, 'checking', 'a card may be checked again');
  assert.equal(store.move(a.id, 'sending'), undefined, 'a checking card is not answerable');
  assert.equal(store.move(a.id, 'pending').state, 'pending');
  assert.equal(store.move(a.id, 'sending').state, 'sending');
  assert.equal(store.move(a.id, 'unconfirmed').state, 'unconfirmed');
  assert.equal(store.move(a.id, 'sending').state, 'sending', 'Retry sends again');
  assert.equal(store.stale(a.id).state, 'stale');
  assert.equal(model.outcomeText(a), 'This request is no longer open');
  assert.equal(store.answered(a.id, 'once'), undefined, 'a stale card is not answered later');
  assert.equal(store.gone(a.id), undefined);
  const b = open(11);
  assert.equal(store.gone(b.id).state, 'gone');
  assert.equal(model.outcomeText(b), 'Answered elsewhere');
  assert.ok(Number.isFinite(b.resolvedAt));
  const c = open(12);
  assert.equal(store.pending().filter((x) => x.id === c.id).length, 1, 'checking counts as waiting for the Needs you bar');
});

test('present marks a card of the key route with its source, its keys and its line', () => {
  const item = make(20, 'Bash', { command: 'ls' });
  assert.equal(model.present(item).source, undefined);
  Object.assign(item, { source: 'waiting', keys: ['once', 'no'] });
  const out = model.present(item);
  assert.deepEqual([out.source, out.keys], ['waiting', ['once', 'no']]);
  assert.match(out.srcLine, /^Read from the session/);
});

test('a title, the folded line, the file, the folder and the agent name show hidden characters and never drop them', () => {
  const file = path.join(CWD, 'x​y', 'a‮b.js');
  const edit = make(60, 'Write', { file_path: file, content: 'c' });
  assert.equal(edit.view.title, 'Make this change to a<U+202E>b.js?');
  assert.equal(edit.view.meta.file, 'a<U+202E>b.js');
  assert.match(edit.view.meta.folder, /x<U\+200B>y$/);
  assert.equal(edit.view.input, file, 'the input stays the text itself: the page draws its chips');
  assert.equal(make(61, 'Bash', { command: 'r​m -rf x' }).subject, 'r<U+200B>m -rf x');
  assert.equal(make(62, 'mcp__s__a­b', { q: 1 }).view.title.includes('a<U+00AD>b'), true);
  const asked = make(63, 'AskUserQuestion', { questions: [{ question: 'Delete‮ it?', header: 'Pi​ck', options: [{ label: 'Yes' }] }] });
  assert.deepEqual([asked.view.title, asked.subject], ['Pi<U+200B>ck', 'Delete<U+202E> it?']);
  asked.agent = 'help⁦er';
  assert.match(model.present(asked).asker, /help<U\+2066>er/);
  assert.equal(make(64, 'ExitPlanMode', { plan: 'Ship \u{E0041}it' }).subject, 'Ship <U+E0041>it');
  const notice = model.notice({ id: '1766000000000000000-65', sessionId: 's', calls: [{ name: 'Ba​sh', input: { command: 'ls' } }] });
  assert.match(notice.view.input, /^Ba<U\+200B>sh: /);
});

test('the braille blank and a tool name that carries escapes are shown on a card', () => {
  const card = make(70, 'Bash', { command: 'ls⠀-a' });
  assert.equal(card.subject, 'ls<U+2800>-a');
  const named = make(71, 'mcp__s__\u001b[8m‮run', { q: 'a⠀' });
  assert.equal(named.view.title.includes('mcp__s__<U+001B>[8m<U+202E>run'), true, named.view.title);
  assert.match(model.requestDocument('mcp__s__\u001b[8m', { q: 'a⠀' }), /^mcp__s__⟦U\+001B⟧\[8m\n\n--- q\na⟦U\+2800⟧\n$/);
});
