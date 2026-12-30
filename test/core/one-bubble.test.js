'use strict';
// The gate of the rule in delivery-match.js: at every moment the panel shows exactly one copy of each message that was sent, whatever way the CLI takes it,
// whoever reads the transcript first and however the reading is cut into pieces. The real reader of the list (TranscriptSession), the real channel and
// its ledger; the CLI and the page are models: the CLI writes the records in the shapes and the order seen on 2.1.357 (own sessions, 2026-12-30), the
// page holds what it was given and asks for what is missing, as list.js does. test/page/delivery-swap.test.js shows the same on the real page.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('./helpers');
const { Transcript } = require('./transcript-fixture');
const { InputChannel } = require('../../src/core/input-channel');
const { TranscriptSession, MAX_WINDOW } = require('../../src/core/transcript-session');
const { RecordTail } = require('../../src/core/record-tail');
const { FileOrder } = require('../../src/core/delivery-match');

test.after(cleanup);

const SID = '00000000-0000-4000-8000-000000000001';
const MB = 1024 * 1024;
const iso = (t) => new Date(t).toISOString();
const NOTE = (id) => `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n<summary>Background command "x" completed (exit code 0)</summary>\n</task-notification>`;

/** The CLI as far as its transcript goes. Records are written one by one through `write`, so that a reader can come between any two. */
class Cli {
  constructor(file) {
    this.t = new Transcript();
    this.file = file;
    this.queue = [];
    this.written = 0;
    this.running = undefined;
  }

  /** Put what `t` holds and the file does not into the file, line by line; `each` runs after every line. */
  async write(each) {
    for (; this.written < this.t.lines.length; this.written += 1) {
      fs.appendFileSync(this.file, `${this.t.lines[this.written]}\n`);
      await each();
    }
  }

  operation(operation, fields = {}) {
    this.t.raw({ type: 'queue-operation', operation, timestamp: iso(this.t.clock), sessionId: SID, ...fields });
  }

  /** A turn begins with a tool call that goes on. */
  begin(prompt = 'work on it') {
    this.t.user(prompt);
    this.running = this.t.tool('Bash', { command: 'long' });
  }

  /** Enter was pressed on `text` at `at`; the entry is written after the hooks (`hookMs`), so later than the stamp the message gets. */
  enqueue(text, hookMs = 0) {
    const at = this.t.clock;
    this.t.clock += hookMs;
    this.operation('enqueue', { content: text });
    this.queue.push({ text, at });
  }

  /** The running tool ends and the CLI takes what waits into the turn. */
  absorb() {
    this.t.clock += 57000;
    for (const { text } of this.queue) this.operation('remove', { content: text, reason: 'absorbed_mid_turn', commandUuid: this.t.uuid(), deliveryId: this.t.uuid() });
    this.t.result(this.running.id, 'ok');
    for (const { text, at } of this.queue.splice(0)) this.attach(text, at);
    this.running = this.t.tool('Bash', { command: 'next' });
  }

  attach(prompt, at, commandMode = 'prompt') {
    const uuid = this.t.uuid();
    this.t.raw({
      parentUuid: this.t.leaf, isSidechain: false,
      attachment: { type: 'queued_command', prompt, source_uuid: this.t.uuid(), delivery_id: this.t.uuid(), commandMode, ...(commandMode === 'prompt' ? { origin: { kind: 'human' } } : {}), timestamp: iso(at), humanTurn: commandMode === 'prompt' },
      type: 'attachment', uuid, timestamp: iso(at), rendered: 'x', renderedRole: 'user', session_id: SID, sessionKind: 'bg', slug: 's',
    });
    this.t.leaf = uuid;
  }

  /** The turn ends; what still waits becomes the next prompt, each its own record or `joined` into one. */
  end({ joined = false } = {}) {
    this.t.result(this.running.id, 'ok');
    this.t.text('Done.');
    const waiting = this.queue.splice(0).map((q) => q.text);
    for (const _text of waiting) this.operation('dequeue');
    for (const text of joined ? [waiting.join('\n\n')] : waiting) this.t.user(text);
  }

  /** Up in the session's terminal: all that waits goes back into the CLI's box. */
  putBack() {
    for (const { text } of this.queue.splice(0)) this.operation('popAll', { content: text });
  }
}

/** How the host reads: which reader is first, and after how many written lines each comes. */
const READERS = {
  'the page reads every line': { page: 1, poll: 0 },
  'the poll reads every line first': { page: 1, poll: 1, pollFirst: true },
  'the page reads first, the poll after it': { page: 1, poll: 1 },
  'both lag, the poll behind': { page: 3, poll: 7 },
  'both lag, the page behind': { page: 9, poll: 2, pollFirst: true },
  'everything in one read': { page: 0, poll: 0 },
};

async function open(readers) {
  const file = path.join(tempDir('test-one-bubble-'), 's.jsonl');
  const cli = new Cli(file);
  fs.writeFileSync(file, '');
  const sent = new Map();
  const page = { items: [], bubbles: new Map(), rows: new Set(), lost: false };
  /** `others`: the ids of items nobody sent from this panel, though they say the same. */
  const world = { cli, page, file, windows: 0, others: new Set() };
  let lines = 0;
  let tail;
  let channel;

  const start = () => {
    tail = new RecordTail(file);
    world.session = new TranscriptSession({ file, cwd: '/w/repo' });
    const mine = new InputChannel({
      openTerminal: async () => undefined, agentRow: async () => ({ jobId: 'aa000001', cwd: '/w', state: 'working' }), now: () => cli.t.clock, probe: () => tail.read(),
      // What panel-composer.js does with a state: a message that is Not sent becomes a row above the box.
      onDelivery: (_sid, id, state) => {
        if (mine !== channel || state !== 'failed' || !page.bubbles.delete(id)) return;
        page.rows.add(id);
      },
      onDrawn: (_sid, id) => {
        page.bubbles.delete(id);
        page.rows.delete(id);
      },
    });
    channel = mine;
    world.channel = mine;
  };
  start();

  /** Every message is shown once: `count` copies of a text for `count` sends of it, whether as an item, a bubble or a row. */
  const check = (when) => {
    const wanted = new Map();
    for (const { mark } of sent.values()) wanted.set(mark, (wanted.get(mark) || 0) + 1);
    for (const [mark, count] of wanted) {
      const items = page.items.filter((i) => i && !world.others.has(i.id) && (i.k === 'user' ? i.text.includes(mark) : i.k === 'large' && i.prompt)).length;
      const waiting = [...page.bubbles.keys(), ...page.rows].filter((id) => sent.get(id).mark === mark).length;
      assert.equal(items + waiting, count, `${when}: "${mark}" sent ${count} times, shown ${items} times in the list and ${waiting} times as waiting`);
    }
  };
  world.check = check;

  /** panel-transcript.js `give` and transcript.js `settleDeliveries`: the items and the bubbles they replace change in one step. */
  const give = (from, items, n, options) => {
    const { ids, done } = channel.drawn(SID, world.session.inputsOf(items), options);
    if (options) page.items = [];
    page.items.length = n;
    items.forEach((item, at) => { page.items[from + at] = item; });
    for (const id of ids) {
      page.bubbles.delete(id);
      page.rows.delete(id);
    }
    check('an update was drawn');
    done();
    check('the update was followed');
  };
  /** list.js asks for the items it was not given, a window at a time. */
  const fill = async () => {
    for (;;) {
      const from = Array.from(page.items).findIndex((item) => item === undefined);
      if (from < 0) return;
      const { items } = await world.session.window(from, from + MAX_WINDOW);
      world.windows += 1;
      give(from, items, page.items.length);
    }
  };
  world.pageReads = async () => {
    const result = await world.session.refresh();
    if (!result.changed) return;
    if (page.fresh || result.reset) {
      page.fresh = false;
      const body = await world.session.initPayload();
      give(body.from, body.items, body.n, { fresh: true });
    } else {
      const body = await world.session.appendPayload(result.from, 1);
      page.items.length = body.from;
      give(body.from, body.items, body.n);
    }
    await fill();
  };
  world.pollReads = async () => {
    await channel.reconcile(SID);
    check('the poll read');
  };
  const read = async () => {
    lines += 1;
    const due = (every) => every > 0 && lines % every === 0;
    const steps = [due(readers.page) && world.pageReads, due(readers.poll) && world.pollReads];
    for (const step of readers.pollFirst ? steps.reverse() : steps) if (step) await step();
  };
  /** Write what the CLI has to say, then let both readers catch up. */
  world.settle = async () => {
    await cli.write(read);
    for (const step of readers.pollFirst ? [world.pollReads, world.pageReads] : [world.pageReads, world.pollReads]) await step();
  };
  /** Enter: the bubble is there at once, and the channel follows the message. */
  world.send = (id, text, { mark = 'zebra' } = {}) => {
    cli.t.clock += 40;
    page.bubbles.set(id, text);
    sent.set(id, { text, mark, sentAt: cli.t.clock });
    channel.track(id, { text, queued: Boolean(cli.running), sessionId: SID });
    cli.t.clock += 9;
    check('Enter');
  };
  /** The window is loaded again: a new host that knows what was saved, and a page that shows it until the host has looked (panel-queue.js, panel-outbox.js). */
  world.reload = async ({ pageFirst }) => {
    channel.dispose();
    start();
    const saved = [...sent].filter(([id]) => page.bubbles.has(id) || page.rows.has(id)).map(([clientId, { text, sentAt }]) => ({ clientId, text, sentAt }));
    page.items = [];
    page.fresh = true;
    channel.expect(SID, saved);
    if (pageFirst) await world.pageReads();
    const order = new FileOrder();
    channel.offer(SID, order.sources(await new RecordTail(file, { windowBytes: Infinity }).read()));
    for (const { clientId, text, sentAt } of saved) {
      if (!channel.isTaken(SID, clientId)) channel.adopt(SID, clientId, text, sentAt);
    }
    await world.pageReads();
  };
  /** Nothing is left waiting: each message sent is an item of the list, as often as it was sent. */
  world.over = () => {
    check('the end');
    assert.deepEqual([...page.bubbles.keys(), ...page.rows], [], 'nothing waits any more');
    assert.equal(channel.tracking, false, 'and the channel follows nothing');
  };
  world.done = () => channel.dispose();
  return world;
}

const FENCE = 'zebra\n\n```js\nconst a = 1;\n\n  b();\n```\nafter';
const TEXTS = {
  'one line': 'zebra masuk belum?',
  'several lines with blank ones': 'zebra one\n\n\ntwo\n  three',
  'space around it': '   zebra padded\t \n',
  'a code fence': FENCE,
  'letters composed otherwise, and emoji': 'zebra cafe\u0301 \u{1F468}\u200D\u{1F469}\u200D\u{1F467} 名前 ﬁn',
  'marks only besides the word': 'zebra ... !?',
  'a very long one': `zebra ${'a pasted line of a long text\n'.repeat(9000)}end`,
  'a file mention': 'zebra look at this\n@"/w/a file.txt"\n@/w/b.js#L1-4',
};
/** What the CLI makes of a typed text before it records it: a long or indented one is wrapped, tabs become spaces, and letters may be composed. */
const REWRITES = {
  'as typed': (text) => text,
  trimmed: (text) => text.trim(),
  'wrapped as a paste': (text) => `<pasted_content id="b683">\n${text.replace(/\t/g, '    ')}\n</pasted_content id="b683">`,
  composed: (text) => text.normalize('NFC'),
};

const both = async (w) => w.settle();
const SCENARIOS = {
  'sent to an idle session': async (w, record) => {
    w.send('a', 'zebra hello');
    w.cli.t.user(record('zebra hello'));
    await both(w);
    w.over();
  },
  'taken into the running turn, long after its stamp': async (w, record) => {
    w.cli.begin();
    await both(w);
    w.send('a', 'zebra hello');
    w.cli.enqueue(record('zebra hello'), 2188);
    await both(w);
    w.cli.absorb();
    await both(w);
    w.over();
  },
  'taken when the turn has ended': async (w, record) => {
    w.cli.begin();
    w.send('a', 'zebra hello');
    w.cli.enqueue(record('zebra hello'));
    await both(w);
    w.cli.end();
    await both(w);
    w.over();
  },
  'the same text twice, both into the running turn': async (w, record) => {
    w.cli.begin();
    for (const id of ['a', 'b']) {
      w.send(id, 'zebra go on');
      w.cli.enqueue(record('zebra go on'));
    }
    await both(w);
    w.cli.absorb();
    await both(w);
    w.over();
  },
  'the same text twice, one into the turn and one after it': async (w, record) => {
    w.cli.begin();
    w.send('a', 'zebra go on');
    w.cli.enqueue(record('zebra go on'));
    w.cli.absorb();
    await both(w);
    w.send('b', 'zebra go on');
    w.cli.enqueue(record('zebra go on'));
    await both(w);
    w.cli.end();
    await both(w);
    w.over();
  },
  'the same text again later, to an idle session': async (w, record) => {
    for (const id of ['a', 'b', 'c']) {
      w.send(id, 'zebra go on');
      w.cli.t.user(record('zebra go on'));
      w.cli.t.text('ok');
      await both(w);
      w.over();
    }
  },
  'lost, called Not sent, and the same words sent again: the record is the second one': async (w, record) => {
    w.send('a', 'zebra go on');
    w.cli.t.clock += 60000;
    w.channel.delivery.failed('a');
    w.check('Not sent');
    w.send('b', 'zebra go on');
    w.cli.t.user(record('zebra go on'));
    await both(w);
    assert.deepEqual([[...w.page.bubbles.keys()], [...w.page.rows]], [[], ['a']], 'the new bubble went, the lost one is still offered');
    w.cli.t.user(record('zebra go on'));
    await both(w);
    w.over();
  },
  'the same text that stood in the chat before the send': async (w, record) => {
    w.others.add(w.cli.t.user('zebra go on'));
    w.cli.t.text('ok');
    w.cli.begin();
    await both(w);
    w.send('a', 'zebra go on');
    await both(w);
    assert.equal(w.page.bubbles.size, 1, 'the older record is not this message');
    w.cli.enqueue(record('zebra go on'));
    w.cli.absorb();
    await both(w);
    w.over();
  },
  'two messages joined into one record': async (w) => {
    w.cli.begin();
    for (const [id, text] of [['a', 'zebra first'], ['b', 'zebra second\n\nof two parts']]) {
      w.send(id, text, { mark: text.split(' ')[1].slice(0, 5) });
      w.cli.enqueue(text);
    }
    await both(w);
    w.cli.end({ joined: true });
    await both(w);
    w.over();
  },
  'another client types while it waits': async (w, record) => {
    w.cli.begin();
    w.send('a', 'zebra mine');
    w.cli.enqueue('from the phone');
    w.cli.enqueue(record('zebra mine'));
    await both(w);
    w.cli.t.clock += 1000;
    w.cli.queue.reverse();
    w.cli.queue.unshift({ text: 'and one more', at: w.cli.t.clock });
    w.cli.absorb();
    await both(w);
    w.over();
  },
  'put back into the box of the terminal, and sent from there after all': async (w, record) => {
    w.cli.begin();
    w.send('a', 'zebra wait');
    w.cli.enqueue(record('zebra wait'));
    await both(w);
    w.cli.putBack();
    await both(w);
    w.cli.t.clock += 5000;
    w.cli.enqueue(record('zebra wait'));
    w.cli.absorb();
    await both(w);
    w.over();
  },
  'put back, and the same text sent again from the panel': async (w, record) => {
    w.cli.begin();
    w.send('a', 'zebra wait');
    w.cli.enqueue(record('zebra wait'));
    await both(w);
    w.cli.putBack();
    // The poll tells the two apart: it has seen the first one go before the second record comes.
    await both(w);
    await w.pollReads();
    w.send('b', 'zebra wait');
    w.cli.enqueue(record('zebra wait'));
    w.cli.absorb();
    await both(w);
    assert.deepEqual([...w.page.rows, ...w.page.bubbles.keys()], ['a'], 'the one that was put back is the one that still waits');
  },
  'the context is compacted while it waits': async (w, record) => {
    w.cli.begin();
    w.send('a', 'zebra hello');
    w.cli.enqueue(record('zebra hello'));
    w.cli.t.compact();
    w.cli.t.summary('This session is being continued from a previous conversation. zebra hello');
    await both(w);
    w.cli.end();
    await both(w);
    w.over();
  },
  'a rewind while it waits': async (w, record) => {
    const first = w.cli.t.user('Question');
    w.cli.t.text('Answer');
    const second = w.cli.t.user('Second question');
    w.cli.t.text('Second answer');
    await both(w);
    await w.session.cutBefore(second);
    w.page.fresh = true;
    const body = await w.session.initPayload();
    w.page.items = Array.from(body.items);
    w.page.fresh = false;
    w.cli.t.leaf = first;
    w.send('a', 'zebra instead');
    w.cli.t.user(record('zebra instead'));
    await both(w);
    w.over();
  },
};

for (const [how, readers] of Object.entries(READERS)) {
  test(`exactly one copy of each message at every moment: ${how}`, async (t) => {
    for (const [name, run] of Object.entries(SCENARIOS)) {
      await t.test(name, async () => {
        const w = await open(readers);
        try {
          await run(w, REWRITES['as typed']);
        } finally {
          w.done();
        }
      });
    }
  });
}

test('exactly one copy whatever the text is and whatever the CLI makes of it', async (t) => {
  for (const [kind, text] of Object.entries(TEXTS)) {
    for (const [how, rewrite] of Object.entries(REWRITES)) {
      await t.test(`${kind}, ${how}`, async () => {
        for (const name of ['idle', 'queued']) {
          const w = await open(READERS[name === 'idle' ? 'the page reads first, the poll after it' : 'the poll reads every line first']);
          try {
            if (name === 'queued') w.cli.begin();
            w.send('a', text);
            if (name === 'queued') {
              w.cli.enqueue(rewrite(text), 300);
              w.cli.absorb();
            } else w.cli.t.user(rewrite(text));
            await w.settle();
            w.over();
          } finally {
            w.done();
          }
        }
      });
    }
  }
});

/** The records of a message with a picture: small, over the size that is held whole, a picture alone, and a mid-turn one that names only the file. */
const SHOT = '@/x/attachments/paste-0123456789abcdef.png';
const image = (bytes) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(bytes) } });
const PICTURES = {
  'a small one': ['zebra look [Image #1]', [{ type: 'text', text: `zebra look [Image #1]\n${SHOT}` }, image(100)]],
  'one of 2 MB': ['zebra look [Image #1]', [{ type: 'text', text: `zebra look [Image #1]\n${SHOT}` }, image(2 * MB)]],
  'one of 2 MB written before the text': ['zebra look [Image #1]', [image(2 * MB), { type: 'text', text: `zebra look [Image #1]\n${SHOT}` }]],
  'one of 34 MB, too large to be read': ['zebra look [Image #1]', [{ type: 'text', text: `zebra look [Image #1]\n${SHOT}` }, image(34 * MB)]],
};
test('exactly one copy of a message with a picture, however large its record is', async (t) => {
  for (const [name, [text, content]] of Object.entries(PICTURES)) {
    await t.test(name, async () => {
      for (const readers of [READERS['the page reads every line'], READERS['the poll reads every line first']]) {
        const w = await open(readers);
        try {
          w.cli.t.user('before');
          await w.settle();
          w.send('a', `${text}\n${SHOT}`);
          w.cli.t.user(content);
          await w.settle();
          w.over();
        } finally {
          w.done();
        }
      }
    });
  }
  await t.test('taken into the turn, where the record names only the file', async () => {
    const w = await open(READERS['the page reads every line']);
    try {
      w.cli.begin();
      w.send('a', `zebra [Image #1]\n${SHOT}`);
      w.cli.enqueue(`zebra [Image #1]\n${SHOT}`);
      w.cli.absorb();
      await w.settle();
      w.over();
    } finally {
      w.done();
    }
  });
});

test('an update that starts far back and is cut before the message (a background task begun long ago ends in the same step): the message comes later, with its bubble', async () => {
  for (const readers of Object.values(READERS)) {
    const w = await open(readers);
    try {
      const { t } = w.cli;
      t.user('start');
      const { id } = t.tool('Bash', { command: 'watch', run_in_background: true });
      t.result(id, 'started', { extra: { toolUseResult: { backgroundTaskId: 'bg1', stdout: '' } } });
      for (let i = 0; i < 50; i += 1) {
        t.text(`step ${i}`);
        t.result(t.tool('Bash', { command: `c${i}` }).id, 'ok');
      }
      w.cli.running = t.tool('Bash', { command: 'long' });
      await w.settle();
      w.windows = 0;
      w.send('a', 'zebra hello');
      w.cli.enqueue('zebra hello', 2188);
      w.cli.operation('enqueue', { content: NOTE('bg1') });
      await w.settle();
      w.cli.attach(NOTE('bg1'), t.clock, 'task-notification');
      w.cli.absorb();
      await w.settle();
      w.over();
      if (!readers.page) assert.ok(w.windows > 0, 'the message was not in the update itself');
    } finally {
      w.done();
    }
  }
});

for (const pageFirst of [true, false]) {
  for (const when of ['before its record', 'after its record']) {
    test(`exactly one copy when the window is loaded again ${when}, ${pageFirst ? 'the page drawn before' : 'the page drawn after'} the host has looked`, async () => {
      for (const readers of Object.values(READERS)) {
        const w = await open(readers);
        try {
          w.cli.begin();
          await w.settle();
          for (const id of ['a', 'b']) {
            w.send(id, 'zebra hello');
            w.cli.enqueue('zebra hello', 2188);
          }
          await w.settle();
          if (when === 'after its record') {
            w.cli.absorb();
            await w.cli.write(async () => {});
          }
          await w.reload({ pageFirst });
          w.check('loaded again');
          if (when === 'before its record') w.cli.absorb();
          await w.settle();
          w.over();
        } finally {
          w.done();
        }
      }
    });
  }
}

test('any order of sends, deliveries and reads keeps one copy of each message (random runs, fixed seeds)', async () => {
  for (let seed = 1; seed <= 60; seed += 1) {
    let state = seed * 2654435761 % 4294967296;
    const pick = (n) => {
      state = (state * 1664525 + 1013904223) % 4294967296;
      return Math.floor(state / 4294967296 * n);
    };
    const w = await open({ page: 1 + pick(6), poll: 1 + pick(6), pollFirst: pick(2) === 1 });
    try {
      w.cli.begin();
      for (let step = 0, id = 0; step < 14; step += 1) {
        const act = pick(5);
        if (act <= 1) {
          const mark = ['zebra', 'okapi'][pick(2)];
          const text = pick(4) ? `${mark} go` : `${mark} go\n\nand on`;
          id += 1;
          w.send(`m${id}`, text, { mark });
          w.cli.enqueue(text, pick(3) * 1500);
        } else if (act === 2) w.cli.absorb();
        else if (act === 3) {
          w.cli.end();
          w.cli.begin(`more ${step}`);
        } else await w.settle();
      }
      w.cli.absorb();
      await w.settle();
      w.over();
    } catch (err) {
      err.message = `seed ${seed}: ${err.message}`;
      throw err;
    } finally {
      w.done();
    }
  }
});
