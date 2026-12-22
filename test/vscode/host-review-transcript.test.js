'use strict';
// Pre-release host review (2026-12-23), large transcripts: a tab hidden during the first read must still index the whole file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { setup, sid } = require('./panel-fixture');
const { waitFor } = require('./harness');
const { Transcript } = require('../core/transcript-fixture');
const { cleanup } = require('../core/helpers');
const { TranscriptSession } = require('../../src/core/transcript-session');

test.after(cleanup);

const TURNS = 300;
const FILL = 'x'.repeat(10000);

function write(t) {
  const tr = new Transcript();
  for (let i = 0; i < TURNS; i += 1) {
    tr.user(`question ${i}`);
    tr.text(`answer ${i} ${FILL}`);
  }
  const file = path.join(t.configDir, 'projects', '-work-docs', `${sid(1)}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, tr.text_());
}

const inits = (panel) => panel.got('transcript.init').filter((m) => m.status !== 'loading');

test('a tab hidden during the first read of a large transcript gets the whole list when it is shown again', async () => {
  const original = TranscriptSession.prototype.backfill;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  TranscriptSession.prototype.backfill = async function backfill() {
    await gate;
    return original.call(this);
  };
  const t = setup();
  try {
    write(t);
    const panel = await t.open(1);
    await waitFor(() => inits(panel).length === 1, 'the latest page');
    assert.ok(inits(panel)[0].n < TURNS * 2, 'the first page is the tail only');
    panel.hide();
    release();
    await new Promise((resolve) => setTimeout(resolve, 300));
    panel.show();
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => inits(panel).some((m) => m.n === TURNS * 2), 'the whole list', 5000);
  } finally {
    TranscriptSession.prototype.backfill = original;
    release();
    t.cleanup();
  }
});
