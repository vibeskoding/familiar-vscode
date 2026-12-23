'use strict';
// The host half of the latency bench: Send arrives at the host (T3) to the panel's transcript showing the reply (T7), through the real
// `PanelInput` (the production adapter, with only the terminal and `vscode` replaced), the real listing (`AgentsSource`), the real transcript tail
// and index (`Transcripts`), and the real composer facts (`PanelComposer`), driven in one process. Two rigs:
//   fake  a fake CLI program for the listing and a modelled attach terminal (first frame, lost early input, record delays);
//   real  the real CLI in a temporary HOME (a `famspike-*` haiku job) behind a pty bridge (tools/bench/pty-bridge.py). Linux and macOS.
// Stages, each in ms after T3 (the call of `PanelInput.send`, which is where the host gets the page's message):
//   open    T4a the attach terminal exists          write   T4b the bytes are written to the CLI
//   rec     T5 the user record is in the jsonl      posted  T6 the host posted `transcript.append` with it (the page can draw it)
//   sent    the delivery turned Sent (or Queued)    done    `send()` resolved
//   work    first time the CLI listing says working (the earliest the host could know)
//   pwork   the host told the page the session works (`composer.session` or `transcript.working` with working set)
//   reply   T7 the first assistant record is in the jsonl   rposted  the host posted it
// Time O(runs x poll steps); nothing here reads or writes outside the rig's folder.
const cp = require('child_process');
const { watchAttachReady } = require('../../src/core/attach-ready');
const fs = require('fs');
const Module = require('module');
const path = require('path');

const CLAUDE_DIR = `.${['cl', 'aude'].join('')}`;
const SESSION_ID = '5a5a5a5a-1111-4222-8333-444455556666';
const JOB_ID = 'fa11c0de';
const POLL_MS = 2;
const SIDE_POLL_MS = 40;
const WAIT_MS = 40000;
const now = () => Date.now();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A stand-in for the `vscode` module: every property is another callable, so module top levels load; nothing here runs editor code. */
function stubVscode() {
  const make = () => new Proxy(function stub() {}, {
    get: (_t, key) => (key === 'then' ? undefined : key === 'dispose' ? () => undefined : key === Symbol.toPrimitive ? () => '' : make()),
    apply: () => make(),
    construct: () => make(),
  });
  const original = Module._load;
  const stub = make();
  Module._load = function load(request, ...rest) {
    return request === 'vscode' ? stub : original.call(this, request, ...rest);
  };
}

/** Line records the CLI writes, as far as the panel reads them. */
const stamp = () => new Date().toISOString();
const rec = (type, extra) => JSON.stringify({ type, sessionId: SESSION_ID, timestamp: stamp(), uuid: `${type}-${Math.random().toString(16).slice(2)}`, ...extra });

class FakeRig {
  /**
   * A CLI that lists one background job and a terminal that models the attach: input written within `lossMs` of its creation is lost (measured:
   * 2026-12-22 pty harness, first frame 45 ms median; editor spike, input within 150 ms of createTerminal lost), the user record follows the paste
   * by `recordMs` (measured 109 ms), a turn takes `turnMs`.
   */
  constructor(dir, { lossMs = 150, recordMs = 100, turnMs = 600, firstFrameMs = 45, signals = true } = {}) {
    this.kind = 'fake';
    this.signals = signals;
    this.dir = dir;
    this.home = dir;
    this.configDir = path.join(dir, CLAUDE_DIR);
    this.cwd = path.join(dir, 'work');
    this.params = { lossMs, recordMs, turnMs, firstFrameMs };
    this.stateFile = path.join(dir, 'state.json');
    this.script = path.join(dir, 'fake-cli.js');
    // Windows cannot run a script file: the host runs an npm-style .cmd launcher as `node <entry>` (core/host.js, spawnPlan).
    this.program = process.platform === 'win32' ? path.join(dir, 'fake-cli.cmd') : this.script;
    this.file = path.join(this.configDir, 'projects', this.cwd.replace(/[^A-Za-z0-9]/g, '-'), `${SESSION_ID}.jsonl`);
    this.terminals = 0;
    this.busy = false;
  }

  async setup() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.mkdirSync(this.cwd, { recursive: true });
    fs.mkdirSync(path.join(this.configDir, 'daemon', 'attach-journal'), { recursive: true });
    fs.writeFileSync(this.file, `${rec('user', { message: { role: 'user', content: 'start' }, cwd: this.cwd })}\n${rec('assistant', { message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } })}\n`);
    this.setState('done', 'idle');
    fs.writeFileSync(this.script, `#!/usr/bin/env node\nconst fs = require('fs');\nif (process.argv[2] === 'agents') process.stdout.write(fs.readFileSync(${JSON.stringify(this.stateFile)}, 'utf8'));\n`, { mode: 0o755 });
    if (this.program !== this.script) fs.writeFileSync(this.program, `@node "%dp0%\\${path.basename(this.script)}" %*\r\n`);
  }

  setState(state, status) {
    fs.writeFileSync(this.stateFile, JSON.stringify([{ pid: process.pid, id: JOB_ID, cwd: this.cwd, kind: 'background', startedAt: Date.now() - 60000, sessionId: SESSION_ID, name: 'famspike-bench', status, state }]));
  }

  async list() {
    return JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
  }

  claudePath() {
    return this.program;
  }

  sessionId() {
    return SESSION_ID;
  }

  /** The modelled terminal: `{ write, show, hide, dispose, isClosed }`. */
  async openTerminal() {
    const born = now();
    this.terminals += 1;
    // The attach client's journal file appears at its first output, as measured on the real CLI.
    const signal = this.signals ? await watchAttachReady(this.configDir) : undefined;
    if (this.signals) {
      const folder = path.join(this.configDir, 'daemon', 'attach-journal');
      setTimeout(() => fs.writeFile(path.join(folder, `${born}-${this.terminals}.json`), '{}', () => undefined), this.params.firstFrameMs);
    }
    const append = (type, extra) => fs.appendFileSync(this.file, `${rec(type, extra)}\n`);
    return {
      write: (bytes) => {
        if (now() - born < this.params.lossMs) return;
        const text = /\x1b\[200~([\s\S]*?)\x1b\[201~/.exec(bytes);
        if (!text) return;
        const prompt = text[1];
        const working = this.busy;
        setTimeout(() => {
          if (working) append('queue-operation', { operation: 'enqueue', content: prompt });
          else {
            append('user', { message: { role: 'user', content: prompt }, cwd: this.cwd });
            this.busy = true;
            this.setState('working', 'working');
            setTimeout(() => {
              append('assistant', { message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' } });
              append('system', { subtype: 'turn_duration', durationMs: this.params.turnMs });
              this.busy = false;
              this.setState('done', 'idle');
            }, this.params.turnMs);
          }
        }, this.params.recordMs);
      },
      show: () => undefined,
      hide: () => undefined,
      ready: signal ? signal.ready : undefined,
      dispose: () => { if (signal) signal.dispose(); },
      isClosed: () => false,
    };
  }

  /** Begin a long turn (for the queued scenario). Resolves when the session works. */
  async startTurn() {
    this.busy = true;
    this.setState('working', 'working');
    setTimeout(() => {
      fs.appendFileSync(this.file, `${rec('assistant', { message: { role: 'assistant', content: [{ type: 'text', text: 'long' }], stop_reason: 'end_turn' } })}\n${rec('system', { subtype: 'turn_duration' })}\n`);
      this.busy = false;
      this.setState('done', 'idle');
    }, 2500);
  }

  async idle() {
    while (this.busy) await sleep(20);
  }

  async teardown() {}
}

class RealRig {
  /** The real CLI under a temporary HOME with one `famspike-*` background job on a haiku model. Needs the CLI's login from the environment. */
  constructor(dir, { claude, signals = true }) {
    this.kind = 'real';
    this.signals = signals;
    this.dir = dir;
    this.home = path.join(dir, 'home');
    this.configDir = path.join(this.home, CLAUDE_DIR);
    this.cwd = path.join(dir, 'scratch');
    this.claude = claude;
    this.bridge = path.join(__dirname, 'pty-bridge.py');
    this.jobId = undefined;
    this.sessionIdValue = undefined;
    this.file = undefined;
    this.events = [];
  }

  env() {
    return { ...process.env, HOME: this.home };
  }

  async setup() {
    fs.mkdirSync(this.home, { recursive: true });
    fs.mkdirSync(this.cwd, { recursive: true });
    fs.writeFileSync(path.join(this.home, `.${['cl', 'aude'].join('')}.json`), JSON.stringify({ hasCompletedOnboarding: true, projects: { [this.cwd]: { hasTrustDialogAccepted: true, allowedTools: [] } } }));
    process.env.HOME = this.home;
    const out = await new Promise((resolve, reject) => cp.execFile(this.claude, ['--bg', '--model', 'haiku', '--name', 'famspike-bench', 'Reply with the single word ok.'], { cwd: this.cwd, env: this.env(), timeout: 90000 }, (err, stdout, stderr) => (err ? reject(new Error(`${err.message} ${stderr}`)) : resolve(String(stdout)))));
    this.jobId = /backgrounded · (\w+)/.exec(out)[1];
    const rows = await this.list();
    const row = rows.find((r) => r.id === this.jobId);
    this.sessionIdValue = row.sessionId;
    this.file = path.join(this.configDir, 'projects', this.cwd.replace(/[^A-Za-z0-9]/g, '-'), `${this.sessionIdValue}.jsonl`);
    await this.idle();
  }

  list() {
    return new Promise((resolve, reject) => cp.execFile(this.claude, ['agents', '--json'], { cwd: this.cwd, env: this.env(), timeout: 30000 }, (err, stdout) => (err ? reject(err) : resolve(JSON.parse(stdout)))));
  }

  claudePath() {
    return this.claude;
  }

  sessionId() {
    return this.sessionIdValue;
  }

  /** A pty bridge around `claude attach <job>`; the bridge prints spawn, first and frame times that `events` keeps. */
  async openTerminal() {
    const signal = this.signals ? await watchAttachReady(this.configDir) : undefined;
    const child = cp.spawn('python3', [this.bridge, this.claude, 'attach', this.jobId], { env: this.env(), cwd: this.cwd, stdio: ['pipe', 'pipe', 'ignore'] });
    let closed = false;
    child.on('exit', () => { closed = true; });
    child.stdout.on('data', (chunk) => { for (const line of String(chunk).trim().split('\n')) this.events.push({ kind: line.split(' ')[0], at: Number(line.split(' ')[1]) }); });
    return {
      write: (bytes) => child.stdin.write(bytes),
      show: () => undefined,
      hide: () => undefined,
      ready: signal ? signal.ready : undefined,
      dispose: () => { if (signal) signal.dispose(); if (!closed) child.stdin.end(); },
      isClosed: () => closed,
    };
  }

  async startTurn() {
    const terminal = await this.openTerminal();
    await sleep(500);
    terminal.write('\x1b[200~Write a story of about 400 words about a river, no preamble.\x1b[201~\r');
    await sleep(300);
    terminal.dispose();
  }

  async idle() {
    const end = now() + WAIT_MS * 3;
    while (now() < end) {
      const row = (await this.list()).find((r) => r.id === this.jobId);
      if (row && row.status === 'idle') return;
      await sleep(250);
    }
    throw new Error('the job never went idle');
  }

  async teardown() {
    await new Promise((resolve) => cp.execFile(this.claude, ['stop', this.jobId], { env: this.env(), timeout: 20000 }, () => resolve()));
  }
}

/** The pieces of the host that one run needs, wired as the extension wires them (`baseline`: as before the latency work). Resolves `{ input, tx, entry, marks, close }`. */
async function wire(rig, { baseline = false } = {}) {
  stubVscode();
  const { sources } = require('../../src/core');
  const { PanelInput } = require('../../src/vscode/input');
  const { Transcripts } = require('../../src/vscode/panel-transcript');
  const marks = {};
  const mark = (key, at = now()) => { if (!(key in marks)) marks[key] = at; };
  const entry = { state: { sessionId: rig.sessionId(), cwd: rig.cwd }, ready: true, disposed: false, live: true, working: false, panel: { visible: true, reveal: () => undefined, dispose: () => undefined } };
  const agents = new sources.AgentsSource(() => rig.claudePath(), { configDir: rig.configDir });
  let composer;
  const panels = {
    entries: new Map([[rig.sessionId(), entry]]),
    fire: () => undefined,
    syncWorking: (e) => tx.syncWorking(e),
    post: (e, message) => {
      if (message.type === 'transcript.append') {
        const text = JSON.stringify(message);
        if (marks.needle && text.includes(marks.needle)) mark('posted');
        if (marks.reply && now() >= marks.reply) mark('rposted');
      }
      if ((message.type === 'transcript.working' && message.working) || (message.type === 'composer.session' && message.working && message.live)) mark('pwork');
    },
  };
  const tx = new Transcripts({
    post: (e, message) => panels.post(e, message),
    update: (e, patch) => { e.state = { ...e.state, ...patch }; },
    rowsOf: () => [],
    configDir: rig.configDir,
    store: { get: () => undefined, update: async () => undefined },
    // The wiring panel.js gives it: growth reads the live state and wakes a send that waits to see its message. `baseline` leaves that out.
    onGrow: (e) => (baseline ? undefined : composer.onGrow(e)),
  });
  const input = new PanelInput({
    life: undefined,
    claudePath: () => rig.claudePath(),
    agents,
    configDir: rig.configDir,
    openTerminal: async (target) => {
      mark('open0');
      const terminal = await rig.openTerminal(target);
      mark('open');
      return { ...terminal, write: (bytes) => { mark('write'); return terminal.write(bytes); } };
    },
    onDelivery: (sessionId, clientId, state) => {
      marks.delivery = state;
      if (state === 'sent' || state === 'queued') mark('sent');
      if (composer) composer.onDelivery(sessionId, clientId, state);
    },
    onStep: () => undefined,
  });
  const { PanelComposer } = require('../../src/vscode/panel-composer');
  composer = new PanelComposer({ panels, input, agentsCount: async () => 0, cli: () => undefined, extensionVersion: 'bench', storageDir: rig.dir, folders: () => [], memento: { get: () => undefined, update: async () => undefined }, life: undefined });
  return { input, tx, entry, marks, mark, composer, agents, panels, close: async () => { composer.dispose(); input.dispose(); tx.drop(entry); } };
}

const percentile = (values, q) => {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : null;
};

/** Watch the jsonl from its current end with a tight stat loop (independent of the tail's own watcher). Resolves a stop function. */
function watchFile(rig, marks, mark) {
  let offset = fs.statSync(rig.file).size;
  let seenUser = false;
  const timer = setInterval(() => {
    let size;
    try { size = fs.statSync(rig.file).size; } catch { return; }
    if (size <= offset) return;
    const fd = fs.openSync(rig.file, 'r');
    const buf = Buffer.alloc(size - offset);
    fs.readSync(fd, buf, 0, buf.length, offset);
    fs.closeSync(fd);
    const cut = buf.lastIndexOf(10);
    if (cut < 0) return;
    offset += cut + 1;
    for (const line of buf.subarray(0, cut).toString().split('\n')) {
      if (marks.needle && line.includes(marks.needle)) { seenUser = true; mark('rec'); }
      else if (seenUser && line.includes('"type":"assistant"') && !line.includes('"thinking"')) mark('reply');
    }
  }, POLL_MS);
  return () => clearInterval(timer);
}

/** Poll the CLI's own listing until the session says working: the earliest moment the host could know. */
function watchWorking(rig, marks, mark) {
  let stopped = false;
  (async () => {
    while (!stopped) {
      try {
        const row = (await rig.list()).find((r) => r.sessionId === rig.sessionId());
        if (row && row.state === 'working' && marks.write) mark('work');
      } catch { /* the next poll */ }
      await sleep(SIDE_POLL_MS);
    }
  })();
  return () => { stopped = true; };
}

/** Wait until the channel has let go of the attach terminal, so the next send starts a fresh attach (a terminal kept for a running turn would skip the settle). */
async function detached({ input }, rig) {
  const end = now() + 15000;
  while (now() < end && input.channel.sessions.has(rig.sessionId())) await sleep(100);
  await sleep(200);
}

/** One run: send one message, wait for the reply (idle) or the queue entry (queued). Resolves the marks as ms after T3. */
async function one(rig, parts, { queued, n }) {
  const { marks, mark, entry, composer } = parts;
  Object.keys(marks).forEach((key) => delete marks[key]);
  marks.needle = `bench-${n}-${Math.random().toString(16).slice(2, 8)}`;
  const stopFile = watchFile(rig, marks, mark);
  const stopWork = watchWorking(rig, marks, mark);
  entry.working = false;
  const t0 = now();
  const clientId = `c${n}`;
  await composer.send(entry, { text: `${marks.needle} say ok`, clientId, attachments: [] });
  mark('done');
  const end = now() + WAIT_MS;
  const want = queued ? ['rec'] : ['reply', 'rposted'];
  while (now() < end && !want.every((k) => k in marks)) await sleep(5);
  if (queued) await rig.idle();
  stopFile();
  stopWork();
  const out = { status: marks.delivery || 'none' };
  for (const key of ['open', 'write', 'rec', 'posted', 'sent', 'done', 'work', 'pwork', 'reply', 'rposted']) out[key] = key in marks ? marks[key] - t0 : null;
  return out;
}

/** Run `runs` sends per scenario. Resolves `{ scenario: { stage: { p50, p95, n } }, rows }`. */
async function run({ rig, runs = 20, queuedRuns = runs, scenarios = ['idle', 'queued'], baseline = false } = {}) {
  await rig.setup();
  const parts = await wire(rig, { baseline });
  const result = {};
  try {
    await parts.tx.onReady(parts.entry);
    for (const scenario of scenarios) {
      const queued = scenario === 'queued';
      const rows = [];
      for (let n = 0; n < (queued ? queuedRuns : runs); n += 1) {
        await rig.idle();
        await detached(parts, rig);
        if (queued) {
          await rig.startTurn();
          const end = now() + 10000;
          while (now() < end && !((await rig.list().catch(() => [])).find((r) => r.state === 'working'))) await sleep(50);
        }
        rows.push(await one(rig, parts, { queued, n }));
      }
      const stages = {};
      for (const key of ['open', 'write', 'rec', 'posted', 'sent', 'done', 'work', 'pwork', 'reply', 'rposted']) {
        const values = rows.map((r) => r[key]);
        stages[key] = { p50: percentile(values, 0.5), p95: percentile(values, 0.95), n: values.filter((v) => v !== null).length };
      }
      result[scenario] = { stages, statuses: rows.reduce((acc, r) => ({ ...acc, [r.status]: (acc[r.status] || 0) + 1 }), {}), rows };
    }
  } finally {
    await parts.close();
    await rig.teardown();
  }
  return result;
}

module.exports = { FakeRig, RealRig, run };
