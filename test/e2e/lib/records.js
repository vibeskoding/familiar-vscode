'use strict';
// Transcripts for the chat panel tests: records in the shape the CLI writes (uuid, parentUuid, timestamp, one content block per assistant
// record), written to the fake machine's projects folder and grown while a test runs. The older fixture records (fixtures/build.js
// `recordsOf`) have no uuid: the panel draws those as "unsupported items", so a panel test writes its own.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { encode } = require('../fixtures/build');

const STEP_MS = 1000;
const VERSION = '2.1.353';

class Transcript {
  /** `sessionId` and `cwd` go on every record; the clock starts `back` ms ago and runs one second per record, so the newest record is recent. */
  constructor({ sessionId, cwd, back = 60 * STEP_MS, parent = null }) {
    this.sessionId = sessionId;
    this.cwd = cwd;
    this.clock = Date.now() - back;
    this.leaf = parent;
    this.lines = [];
  }

  /** A builder that continues the transcript in `file` (chained to its newest record, clock at the present). */
  static after(file, { sessionId, cwd }) {
    let parent = null;
    for (const line of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
      try {
        parent = JSON.parse(line).uuid || parent;
      } catch {
        // A cut line.
      }
    }
    return new Transcript({ sessionId, cwd, back: 0, parent });
  }

  add(type, body, { sidechain = false } = {}) {
    const uuid = crypto.randomUUID();
    this.clock += STEP_MS;
    this.lines.push(JSON.stringify({
      parentUuid: this.leaf, isSidechain: sidechain, userType: 'external', cwd: this.cwd, sessionId: this.sessionId, version: VERSION, uuid,
      timestamp: new Date(this.clock).toISOString(), type, ...body,
    }));
    if (!sidechain) this.leaf = uuid;
    return uuid;
  }

  user(text) {
    return this.add('user', { message: { role: 'user', content: text } });
  }

  text(text) {
    return this.add('assistant', { message: { role: 'assistant', model: 'fake-model', content: [{ type: 'text', text }], usage: { input_tokens: 100, output_tokens: 20 } } });
  }

  /** A tool call and, when `result` is given, its result record; resolves the tool id. */
  tool(name, input, result, { isError = false, extra } = {}) {
    const id = `toolu_${crypto.randomUUID().slice(0, 8)}`;
    this.add('assistant', { message: { role: 'assistant', model: 'fake-model', content: [{ type: 'tool_use', id, name, input }] } });
    if (result !== undefined) {
      this.add('user', {
        message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: result, ...(isError ? { is_error: true } : {}) }] },
        ...(extra ? { toolUseResult: extra } : {}),
      });
    }
    return id;
  }

  /** The session's title as the CLI records it (the name a saved conversation is listed under; without one it is the first prompt). */
  aiTitle(title) {
    this.lines.push(JSON.stringify({ type: 'ai-title', aiTitle: title, sessionId: this.sessionId }));
  }

  permissionMode(mode) {
    this.lines.push(JSON.stringify({ type: 'permission-mode', permissionMode: mode, sessionId: this.sessionId }));
  }

  /** The records as file text. */
  text_() {
    return `${this.lines.join('\n')}\n`;
  }
}

/** The transcript file of `row` (a fixture row with `sessionId`) in the project folder of `cwd`. */
const fileOf = (fixture, row, cwd) => path.join(fixture.configDir, 'projects', encode(cwd), `${row.sessionId}.jsonl`);

/** Replaces the transcript of `row` with the records `build(transcript)` adds; resolves the file path. */
function writeSession(fixture, row, cwd, build) {
  const t = new Transcript({ sessionId: row.sessionId, cwd });
  build(t);
  const file = fileOf(fixture, row, cwd);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, t.text_());
  return file;
}

const growing = new Set();

/**
 * Appends the lines of `build(transcript)` to `file`, one record every `everyMs`, as a session that is working writes them. Resolves a
 * handle `{ done, stop }`; `done` settles when the last record is written. Every handle still running is stopped by `stopAll()`.
 */
function grow(file, { sessionId, cwd }, build, everyMs) {
  const t = Transcript.after(file, { sessionId, cwd });
  build(t);
  const pending = [...t.lines];
  let timer;
  let finish;
  const done = new Promise((resolve) => {
    finish = resolve;
  });
  const handle = { done, stop() {
    clearTimeout(timer);
    growing.delete(handle);
    finish();
  } };
  const step = () => {
    if (!pending.length) return handle.stop();
    fs.appendFileSync(file, `${pending.shift()}\n`);
    timer = setTimeout(step, everyMs);
    return undefined;
  };
  growing.add(handle);
  step();
  return handle;
}

/** Stops every growing transcript (a test's cleanup). */
function stopAll() {
  for (const handle of [...growing]) handle.stop();
}

module.exports = { Transcript, writeSession, fileOf, grow, stopAll };
