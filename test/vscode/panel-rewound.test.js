'use strict';
// A rewind made in the session's terminal, host side: the CLI only changes the session file's status, the screen says what was rewound, and the chat,
// History, the digest and the client's copy follow at once; a cut survives a reload and ends with the process that made it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, sid } = require('./panel-fixture');
const { waitFor } = require('./harness');
const { Transcript } = require('../core/transcript-fixture');
const { cleanup } = require('../core/helpers');
const { readRewound } = require('../../src/core/rewound');
const { screens } = require('../fixtures/rewind-2.1.357/screens.json');

test.after(cleanup);

const JOB = 'aa000001';
/** Where the host keeps the rewinds it cut, in the workspace state. */
const CUTS_KEY = 'familiar.rewound';
const TURNS = ['one: reply only ok', 'two: reply only ok', 'three: write the word bye into a.txt with the Edit or Write tool, then reply only ok', 'four: reply only ok'];
const DIGEST = `ok\n\n\`\`\`familiar-digest\n${JSON.stringify({ v: 1, items: [{ kind: 'question', id: 'O-1', text: 'Go on?', options: [{ label: 'yes' }, { label: 'no' }] }] })}\n\`\`\`\n`;
const screen = (name) => readRewound(screens[name].map(([text, indent, tone, bg]) => ({ text, indent, tone, bg: bg === 1 })));

/** An open chat of four turns whose last reply asks a question; `shown` is what a look at the screen gives, `looks` the jobs looked at. */
async function open({ kind = 'bg', supported = true, status = 'busy', input: extra = {} } = {}) {
  const input = { available: true, rewindSupported: () => supported, claudePath: () => undefined, ...extra };
  const t = setup({ input });
  const sessions = path.join(t.configDir, 'sessions');
  fs.mkdirSync(sessions, { recursive: true });
  const run = { t, input, looks: [], shown: undefined };
  t.panels.rewound.look = async (job) => {
    run.looks.push(job.jobId);
    return typeof run.shown === 'function' ? run.shown() : run.shown;
  };
  run.sessionFile = path.join(sessions, `${process.pid}.json`);
  /** What the CLI writes when the status changes; `session`: the one the process has open. */
  run.say = (now, waitingFor, session = 1) => fs.writeFileSync(run.sessionFile, JSON.stringify({ pid: process.pid, sessionId: sid(session), kind, status: now, waitingFor, statusUpdatedAt: Date.now() }));
  run.say(status);
  const dir = path.join(t.configDir, 'projects', 'p');
  run.file = path.join(dir, `${sid(1)}.jsonl`);
  run.tr = new Transcript();
  run.users = TURNS.map((_, i) => {
    const uuid = run.tr.user(TURNS[i]);
    run.tr.text(i === 3 ? DIGEST : 'ok');
    return uuid;
  });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(run.file, run.tr.text_());
  run.tr.lines = [];
  run.write = () => {
    fs.appendFileSync(run.file, run.tr.text_());
    run.tr.lines = [];
  };
  run.panel = await t.open(1, { id: JOB, kind: 'background' });
  run.entry = [...t.panels.entries.values()][0];
  run.inits = () => run.panel.got('transcript.init');
  run.shows = (n, what) => waitFor(() => run.inits().length && run.inits().at(-1).n === n, what || `a list of ${n}`);
  await waitFor(() => run.entry.tx && run.entry.tx.inited, 'the transcript');
  return run;
}

test('a rewind confirmed in the terminal leaves the list, History, the digest and the client copy at once, with nothing written to the transcript', async () => {
  const run = await open();
  const { t, panel } = run;
  const waiting = () => (panel.got('digest.counts').at(-1) || {}).waiting;
  try {
    await run.shows(8);
    await waitFor(() => waiting() === 1, 'the question of the last reply');
    panel.send({ v: 1, type: 'history.open' });
    await waitFor(() => panel.got('history').length && panel.got('history').at(-1).rows.length === 4, 'History');
    const before = fs.readFileSync(run.file, 'utf8');
    run.say('waiting', 'dialog open');
    run.shown = screen('three');
    run.say('idle');
    await run.shows(4, 'the list without the rewound messages');
    await waitFor(() => panel.got('history').at(-1).rows.length === 2, 'History without them');
    await waitFor(() => waiting() === 0, 'the digest without the question');
    assert.equal(fs.readFileSync(run.file, 'utf8'), before);
    assert.deepEqual(run.looks, [JOB]);
    const init = run.inits().at(-1);
    assert.equal(init.est.length + (init.estFrom || 0), 4, 'the copy on the client is told the shorter list');
    assert.equal(panel.got('composer.reused').length, 0, 'the message stays in the terminal\'s box, not in this one too');

    run.tr.user('three, better', { parent: JSON.parse(before.split('\n')[3]).uuid });
    run.tr.text('ok');
    run.write();
    await waitFor(() => run.entry.tx.session.size === 6, 'the next prompt');
    assert.equal(run.entry.tx.session.index.cut, undefined);
  } finally {
    t.cleanup();
  }
});

test('no message is dropped: a cancelled dialog, a restore of the code only, a recalled message, a session that works or waits', async () => {
  const run = await open();
  try {
    await run.shows(8);
    run.shown = screen('three');
    run.say('waiting', 'dialog open');
    await run.t.panels.rewound.check(run.entry);
    run.say('busy');
    await run.t.panels.rewound.check(run.entry);
    assert.deepEqual(run.looks, [], 'not looked at');
    for (const name of ['before', 'codeOnly', 'recalled']) {
      run.shown = screen(name);
      const seen = run.looks.length;
      run.say('idle');
      await waitFor(() => run.looks.length > seen, `the look at ${name}`);
      await run.t.panels.rewound.check(run.entry);
      assert.equal(run.looks.length, seen + 1, 'one look for each dialog');
      assert.equal(run.entry.tx.session.size, 8, name);
    }
  } finally {
    run.t.cleanup();
  }
});

test('the end of a turn is no dialog: a session idle with its newest record is not looked at', async () => {
  const run = await open();
  try {
    await run.shows(8);
    run.tr.clock = Date.now();
    run.tr.user('five');
    run.write();
    await waitFor(() => run.entry.tx.session.size === 9, 'the new message');
    run.say('idle');
    await run.t.panels.rewound.check(run.entry);
    assert.deepEqual(run.looks, []);
  } finally {
    run.t.cleanup();
  }
});

test('a session no screen can be read of is never looked at: one in a terminal of its own, or a CLI or system that is not supported', async () => {
  for (const options of [{ kind: 'interactive' }, { supported: false }]) {
    const run = await open(options);
    try {
      await run.shows(8);
      run.shown = screen('three');
      run.say('idle');
      await run.t.panels.rewound.check(run.entry);
      assert.deepEqual(run.looks, []);
      assert.equal(run.entry.tx.session.size, 8);
    } finally {
      run.t.cleanup();
    }
  }
});

test('a screen that cannot be read is looked at again at a later change, three times at most', async () => {
  const run = await open();
  const { rewound } = run.t.panels;
  try {
    await run.shows(8);
    run.say('idle');
    await waitFor(() => run.looks.length === 1, 'the first look');
    for (let i = 0; i < 5; i += 1) await rewound.check(run.entry);
    assert.equal(run.looks.length, 3);
    run.shown = screen('three');
    run.say('idle');
    await run.shows(4, 'the next dialog is looked at anew');
  } finally {
    run.t.cleanup();
  }
});

test('a tab that is opened after the rewind, or again, shows the list without the rewound messages', async () => {
  const run = await open({ status: 'idle' });
  try {
    await run.shows(8);
    run.shown = screen('three');
    run.entry.looks = undefined;
    await run.t.panels.rewound.check(run.entry);
    await run.shows(4);
    // The box was edited since: only what was remembered can tell.
    run.shown = { box: '' };
    const seen = run.t.context.workspaceState.get(CUTS_KEY);
    assert.equal(seen[sid(1)].pid, process.pid);
    run.panel.dispose();
    const panel = await run.t.open(1, { id: JOB, kind: 'background' });
    await waitFor(() => panel.got('transcript.init').some((m) => m.n > 0), 'the list');
    assert.ok(panel.got('transcript.init').every((m) => m.n === 0 || m.n === 4), 'the rewound messages never show');
  } finally {
    run.t.cleanup();
  }
});

test('a remembered rewind is dropped once something was said since, and the messages come back when the process ends before that', async () => {
  const run = await open({ status: 'idle' });
  const { rewound } = run.t.panels;
  const cuts = () => run.t.context.workspaceState.get(CUTS_KEY) || {};
  try {
    await run.shows(8);
    run.shown = screen('three');
    run.entry.looks = undefined;
    await rewound.check(run.entry);
    await run.shows(4);
    fs.rmSync(run.sessionFile);
    await rewound.check(run.entry);
    await run.shows(8, 'the messages the CLI has again');
    assert.deepEqual(cuts(), {});

    run.say('idle');
    rewound.remember(sid(1), { uuid: run.users[2], last: 'an-older-record', pid: process.pid });
    await run.t.panels.transcripts.sendInit(run.entry, run.entry.tx);
    assert.equal(run.inits().at(-1).n, 8);
    assert.deepEqual(cuts(), {});
  } finally {
    run.t.cleanup();
  }
});

test('two rewinds in a row: after a reload the list ends at the second', async () => {
  const run = await open({ status: 'idle' });
  const { rewound } = run.t.panels;
  try {
    await run.shows(8);
    await rewound.apply(run.entry, { uuid: run.users[3] }, process.pid);
    await rewound.apply(run.entry, { uuid: run.users[1] }, process.pid);
    assert.equal(run.inits().at(-1).n, 2);
    run.panel.dispose();
    const panel = await run.t.open(1, { id: JOB, kind: 'background' });
    await waitFor(() => panel.got('transcript.init').some((m) => m.n > 0), 'the list');
    assert.equal(panel.got('transcript.init').at(-1).n, 2);
  } finally {
    run.t.cleanup();
  }
});

test('a rewind made in the panel is remembered too, and its own dialog is not read as one of the terminal', async () => {
  const run = await open({ status: 'idle', input: { rewind: async () => {
    run.shown = screen('three');
    run.say('idle');
    await run.t.panels.rewound.check(run.entry);
    return 'done';
  } } });
  try {
    await run.shows(8);
    await waitFor(() => run.looks.length, 'the first look');
    run.looks.length = 0;
    run.entry.live = true;
    run.entry.working = false;
    run.panel.send({ v: 1, type: 'transcript.rewindRun', epoch: run.inits().at(-1).epoch, item: 2, choice: 'conversation' });
    await waitFor(() => run.panel.got('transcript.rewindResult').length, 'the result');
    assert.equal(run.panel.got('transcript.rewindResult')[0].result, 'done');
    assert.equal(run.inits().at(-1).n, 2);
    assert.equal(run.panel.got('composer.reused')[0].text, TURNS[1]);
    assert.equal(run.t.context.workspaceState.get(CUTS_KEY)[sid(1)].uuid, run.users[1]);
  } finally {
    run.t.cleanup();
  }
});

/** A chat cut before its third message, as the watch remembers it. */
async function rewoundChat() {
  const run = await open({ status: 'idle' });
  await run.shows(8);
  await run.t.panels.rewound.apply(run.entry, { uuid: run.users[2] }, process.pid);
  await run.shows(4);
  run.cuts = () => run.t.context.workspaceState.get(CUTS_KEY) || {};
  return run;
}

test('the process goes on with another session (/clear), or a later process has its id: the chat has the messages again', async () => {
  const run = await rewoundChat();
  try {
    run.say('idle', undefined, 9);
    await run.t.panels.rewound.check(run.entry);
    await run.shows(8);
    assert.deepEqual(run.cuts(), {});
  } finally {
    run.t.cleanup();
  }
});

test('a session left while its tab was closed opens whole, also when the process has it open again', async () => {
  for (const back of [false, true]) {
    const run = await rewoundChat();
    try {
      run.panel.dispose();
      run.say('idle', undefined, 9);
      if (back) {
        run.t.panels.rewound.checkAll([]);
        await waitFor(() => !run.cuts()[sid(1)], 'the rewind forgotten');
        run.say('idle');
      }
      const panel = await run.t.open(1, { id: JOB, kind: 'background' });
      await waitFor(() => panel.got('transcript.init').some((m) => m.n > 0), 'the list');
      assert.equal(panel.got('transcript.init').at(-1).n, 8);
      assert.deepEqual(run.cuts(), {});
    } finally {
      run.t.cleanup();
    }
  }
});

test('a session file caught half written does not bring the messages back', async () => {
  const run = await rewoundChat();
  const { rewound } = run.t.panels;
  try {
    const whole = fs.readFileSync(run.sessionFile, 'utf8');
    fs.writeFileSync(run.sessionFile, whole.slice(0, 20));
    const { sleep } = rewound.life;
    rewound.life.sleep = async () => fs.writeFileSync(run.sessionFile, whole);
    assert.equal(await rewound.forgetLeft(sid(1)), false);
    rewound.life.sleep = sleep;
    assert.equal(run.cuts()[sid(1)].uuid, run.users[2]);
    assert.equal(run.entry.tx.session.size, 4);
  } finally {
    run.t.cleanup();
  }
});

test('a tab hidden while the screen is read is looked at again when it shows; one that shows by then takes what was read', async () => {
  for (const shownFirst of [false, true]) {
    const run = await open();
    const show = async () => {
      run.panel.show();
      const { length } = run.inits();
      run.panel.send({ v: 1, type: 'ready' });
      await waitFor(() => run.inits().length > length, 'the list of the page');
    };
    try {
      await run.shows(8);
      run.shown = async () => {
        if (run.looks.length > 1) return screen('three');
        run.panel.hide();
        if (shownFirst) await show();
        return screen('three');
      };
      run.say('idle');
      if (!shownFirst) {
        await waitFor(() => run.looks.length === 1 && !run.entry.looks, 'the look that was lost');
        await show();
      }
      await run.shows(4);
      assert.equal(run.looks.length, shownFirst ? 1 : 2);
    } finally {
      run.t.cleanup();
    }
  }
});
