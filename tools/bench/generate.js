#!/usr/bin/env node
'use strict';
// Builds a synthetic Claude Code config folder for the performance benchmark (tools/bench/run.js, docs/performance.md).
//
//   node tools/bench/generate.js --out <new folder> [--transcripts N] [--total-mb MB] [--seed S] [--jobs N] [--running N]
//                                [--projects N] [--big N] [--rare-hits N]
//
// Layout under --out (the folder must not exist or must be empty; it is never inside the real `~/.claude`):
//   claude/projects/<encoded cwd>/<uuid>.jsonl   transcripts, shapes of test/fixtures/claude-2.1.348/
//   claude/jobs/<id>/state.json                  background job state files
//   claude/agents.json                           what `claude agents --json --all` would print
//   manifest.json                                parameters, counts, bytes, the search words and what to expect
// The folders named by the transcripts (`<out>/work/pNNNN`) are never created: nothing reads them.
//
// Mix (defaults for N = 10,000 and 2,048 MB): about 0.1% big files of 50 to 200 MB (they take what the small and medium
// ones leave of the total), 3% medium files of 256 KiB to 4 MiB, the rest small files of 2 to 64 KiB. A few lines of
// the big files are over 1 MiB (tool output Familiar skips). Titles are sparse (20% AI title, 4% custom title), 8% of the
// transcripts start background tasks, the running jobs have tasks that never finished. The same seed and parameters give
// byte-identical files; file times come from a fixed anchor (2026-12-21), never from the clock.
// With less than 20 GB free and no explicit size, the default drops to 2,000 transcripts and 400 MB.
// Time O(total bytes); memory O(one 1 MiB write buffer + the text pools).
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseArgs } = require('util');
const model = require('../../src/core/model');

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;
const FULL = { transcripts: 10000, totalMb: 2048 };
const SMALL = { transcripts: 2000, totalMb: 400 };
const MIN_FREE_FOR_FULL = 20 * GIB;
const DEFAULT_SEED = 20261221;
const DEFAULT_JOBS = 200;
const DEFAULT_RUNNING = 30;
const DEFAULT_RARE_HITS = 5;
const TRANSCRIPTS_PER_PROJECT = 40;
const BIG_SHARE = 0.001;
const MEDIUM_SHARE = 0.03;
const BIG_MB = [50, 200];
const MEDIUM_BYTES = [256 * 1024, 4 * MIB];
const SMALL_BYTES = [2 * 1024, 64 * 1024];
const NESTED_SHARE = 0.15;
const AI_TITLE_SHARE = 0.2;
const CUSTOM_TITLE_SHARE = 0.04;
const BACKGROUND_SHARE = 0.08;
const MAX_AGE_DAYS = 120;
const MS_PER_DAY = 86400000;
const ANCHOR_MS = Date.UTC(2026, 11, 21);
const FLUSH_CHARS = MIB;
const TURN_SECONDS = 4;
const BYTES_PER_RECORD = 3000;
const POOL_TEXTS = 3000;
const POOL_LINES = 1500;
const HUGE_BYTES = [1.05 * MIB, 1.6 * MIB];
const MIN_OUTPUT_BYTES = 100;
// Chances per draw (0 to 1): the share of tool results that run to over 1 MiB (big files only), are tiny, or are mid-sized;
// of the turns, those that start a background task, are a reply, a tool call or a new prompt (the rest); of the tool results
// that repeat their output in `toolUseResult`; of the launches that are shell commands (the rest are agents).
const HUGE_CHANCE = 0.001;
const TINY_CUTOFF = 0.7;
const MID_CUTOFF = 0.92;
const LAUNCH_CHANCE = 0.03;
const REPLY_CUTOFF = 0.4;
const TOOL_CUTOFF = 0.97;
const DUPLICATE_OUTPUT_CHANCE = 0.4;
const SHELL_LAUNCH_CHANCE = 0.7;
const COIN = 0.5;
const EARLY_CUSTOM_CHANCE = 0.3;
const CHUNK_SMALL = 1024;
const CHUNK_LARGE = 32 * 1024;
const COMMON_WORD = 'function';
const RARE_WORD = 'quokkaflux';
const PROGRESS_EVERY = 1000;
const CLI_VERSION = '2.1.348';
const FIRST_PID = 4300;

/** Deterministic generator of numbers in [0, 1) (mulberry32). */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A generator for item `index` that does not depend on how many numbers other items drew. */
function seededFor(seed, label, index) {
  return seeded(crypto.createHash('sha256').update(`${seed}:${label}:${index}`).digest().readUInt32LE(0));
}

const between = (rng, lo, hi) => lo + rng() * (hi - lo);
const intBetween = (rng, lo, hi) => Math.floor(between(rng, lo, hi + 1));
const pick = (rng, list) => list[Math.floor(rng() * list.length)];
const logBetween = (rng, lo, hi) => Math.exp(between(rng, Math.log(lo), Math.log(hi)));
const hex = (rng, digits) => Array.from({ length: digits }, () => Math.floor(rng() * 16).toString(16)).join('');
const pad = (n, width) => String(n).padStart(width, '0');
const escaped = (text) => JSON.stringify(text).slice(1, -1);

const STOP_WORDS = ['the', 'and', 'to', 'of', 'a', 'in', 'is', 'that', COMMON_WORD, 'it', 'for', 'with', 'this', 'file', 'on', 'be', 'as', 'are'];
const TOPIC_WORDS = ['session', 'transcript', 'index', 'search', 'build', 'test', 'module', 'class', 'error', 'config', 'update', 'refactor', 'branch',
  'commit', 'folder', 'value', 'result', 'request', 'response', 'handler', 'timeout', 'cache', 'listing', 'refresh', 'background', 'sidebar',
  'command', 'setting', 'package', 'version', 'release', 'review', 'metric', 'memory', 'thread', 'stream', 'buffer', 'parser', 'schema', 'query',
  'café', 'naïve', 'résumé', 'データ', 'Übung', 'señal'];
const SYLLABLES = ['ka', 'lo', 'mi', 'ra', 'te', 'vo', 'zu', 'pen', 'dor', 'lin', 'sar', 'tum', 'bel', 'cor', 'fen'];
const COMMANDS = ['npm test', 'git status', 'ls -la', 'node build.js', 'grep -rn "TODO" src', 'git diff --stat', 'npm run lint', 'cat package.json',
  'sleep 30 && echo done', 'find . -name "*.js" -newer package.json'];
const NEUTRAL_DIRS = ['src', 'lib', 'app', 'docs', 'tools'];
const END_STATES = [['done', 70], ['failed', 8], ['interrupted', 8], ['waiting', 4], ['apierror', 5], ['unanswered', 5]];

/** The words of the vocabulary, most common first (a pick that favours the low end gives a Zipf-like frequency). */
function vocabulary(rng) {
  const made = Array.from({ length: 300 }, () => Array.from({ length: intBetween(rng, 2, 4) }, () => pick(rng, SYLLABLES)).join(''));
  return [...STOP_WORDS, ...TOPIC_WORDS, ...made];
}

const zipfWord = (rng, vocab) => vocab[Math.floor(vocab.length * rng() ** 3)];

/** `n` message texts of `lo` to `hi` words, with sentence ends and line breaks, as `{ json, common }` (`json` is escaped for a JSON string). */
function textPool(rng, vocab, n, lo, hi) {
  return Array.from({ length: n }, () => {
    const words = Array.from({ length: intBetween(rng, lo, hi) }, () => zipfWord(rng, vocab));
    let text = '';
    words.forEach((w, i) => {
      text += i === 0 ? w[0].toUpperCase() + w.slice(1) : w;
      const last = i === words.length - 1;
      const r = rng();
      text += last || r < 0.08 ? '.' : r < 0.1 ? '?' : '';
      text += last ? '' : r < 0.02 ? '\n' : ' ';
    });
    return { json: escaped(text), common: words.includes(COMMON_WORD) };
  });
}

/** Pools of tool output lines, joined into 1 KiB and 32 KiB chunks, so a large output is a few joins, not thousands of picks. */
function outputPools(rng) {
  const levels = ['INFO', 'WARN', 'DEBUG', 'ERROR'];
  const lines = Array.from({ length: POOL_LINES }, () => escaped(
    `[${pad(intBetween(rng, 0, 23), 2)}:${pad(intBetween(rng, 0, 59), 2)}:${pad(intBetween(rng, 0, 59), 2)}] ${pick(rng, levels)} worker-${intBetween(rng, 1, 16)} `
    + `processed batch ${intBetween(rng, 1, 9999)} in ${intBetween(rng, 1, 900)}ms "${hex(rng, 12)}"\n`,
  ));
  const chunk = (bytes) => {
    let out = '';
    while (out.length < bytes) out += pick(rng, lines);
    return out;
  };
  return { small: Array.from({ length: 64 }, () => chunk(CHUNK_SMALL)), large: Array.from({ length: 32 }, () => chunk(CHUNK_LARGE)) };
}

/** Tool output text (JSON-escaped) of about `bytes`. */
function outputOf(rng, pools, bytes) {
  const parts = [];
  for (let left = bytes; left > 0;) {
    const large = left >= CHUNK_LARGE;
    const piece = pick(rng, large ? pools.large : pools.small);
    parts.push(piece);
    left -= piece.length;
  }
  return parts.join('');
}

/** Size class of one tool result, in bytes: mostly tiny, a few large, and (big files only) a rare one over 1 MiB. */
function toolOutputBytes(rng, tier) {
  const r = rng();
  if (tier === 'big' && r < HUGE_CHANCE) return between(rng, HUGE_BYTES[0], HUGE_BYTES[1]);
  if (r < TINY_CUTOFF) return between(rng, MIN_OUTPUT_BYTES, 1500);
  if (r < MID_CUTOFF) return between(rng, 2 * 1024, 16 * 1024);
  return between(rng, 20 * 1024, 200 * 1024);
}

/** Collects lines and writes them to `fd` in chunks of about 1 MiB. */
class LineSink {
  constructor(fd) {
    this.fd = fd;
    this.parts = [];
    this.chars = 0;
    this.written = 0;
  }

  push(line) {
    this.parts.push(line, '\n');
    this.chars += line.length + 1;
    if (this.chars >= FLUSH_CHARS) this.flush();
  }

  flush() {
    if (!this.chars) return;
    const buf = Buffer.from(this.parts.join(''), 'utf8');
    fs.writeSync(this.fd, buf);
    this.written += buf.length;
    this.parts = [];
    this.chars = 0;
  }

  /** Characters pushed so far, written or not (equal to bytes for the ASCII that makes up almost all text). */
  get size() {
    return this.written + this.chars;
  }
}

/** One transcript, record by record. `plan` says what it holds; `ctx` holds the shared pools. */
class TranscriptWriter {
  constructor(plan, ctx, sink) {
    this.plan = plan;
    this.ctx = ctx;
    this.sink = sink;
    this.rng = seededFor(ctx.seed, 'file', plan.index);
    this.n = 0;
    this.common = false;
    this.cwdJson = JSON.stringify(plan.cwd);
    this.uuidBase = plan.sessionId.slice(0, 24);
    this.launched = 0;
    this.owed = [];
  }

  head() {
    this.n += 1;
    const ts = new Date(this.plan.startMs + this.n * TURN_SECONDS * 1000).toISOString();
    return `{"parentUuid":null,"isSidechain":false,"userType":"external","entrypoint":"claude-vscode","cwd":${this.cwdJson},"sessionId":"${this.plan.sessionId}",`
      + `"version":"${CLI_VERSION}","gitBranch":"main","uuid":"${this.uuidBase}${pad(this.n.toString(16), 12)}","timestamp":"${ts}"`;
  }

  text(pool) {
    const t = pick(this.rng, pool);
    if (t.common) this.common = true;
    return t.json;
  }

  user(content, extra = '') {
    this.sink.push(`${this.head()},"type":"user","message":{"role":"user","content":${content}}${extra}}`);
  }

  assistant(blocks, extra = '') {
    this.sink.push(`${this.head()},"type":"assistant","message":{"role":"assistant","content":[${blocks}]}${extra}}`);
  }

  prompt() {
    this.user(`"${this.text(this.ctx.userTexts)}"`);
  }

  reply(extraSentence = '') {
    this.assistant(`{"type":"text","text":"${this.text(this.ctx.assistantTexts)}${extraSentence}"}`);
  }

  toolId() {
    return `toolu_${hex(this.rng, 16)}`;
  }

  toolUse(id, input = `{"command":"${escaped(pick(this.rng, COMMANDS))}"}`) {
    this.assistant(`{"type":"tool_use","id":"${id}","name":"Bash","input":${input}}`);
  }

  /** A tool call and its result; the result duplicates the output in `toolUseResult` for 40% of the calls, as Claude Code does. */
  toolPair() {
    const id = this.toolId();
    this.toolUse(id);
    // Outside the big files an output never runs far past the file's target size, so the totals stay near --total-mb.
    const room = Math.max(MIN_OUTPUT_BYTES, this.plan.targetBytes - this.sink.size);
    const wanted = toolOutputBytes(this.rng, this.plan.tier);
    const out = outputOf(this.rng, this.ctx.pools, this.plan.tier === 'big' ? wanted : Math.min(wanted, room));
    const dup = this.rng() < DUPLICATE_OUTPUT_CHANCE ? `,"toolUseResult":{"stdout":"${out}","stderr":"","interrupted":false,"isImage":false}` : '';
    this.user(`[{"type":"tool_result","tool_use_id":"${id}","content":"${out}"}]`, dup);
  }

  /** The launch record of a background shell command or an async agent; its id. */
  launch() {
    const id = this.rng() < SHELL_LAUNCH_CHANCE ? `b${hex(this.rng, 8)}` : `a${hex(this.rng, 15)}`;
    const tool = this.toolId();
    this.toolUse(tool);
    const result = id.startsWith('b')
      ? `{"stdout":"","stderr":"","interrupted":false,"isImage":false,"noOutputExpected":true,"backgroundTaskId":"${id}","backgroundOutputPath":"synthetic/out"}`
      : `{"isAsync":true,"status":"async_launched","agentId":"${id}","description":"Synthetic agent","prompt":"Synthetic prompt","outputFile":"synthetic/agent-out"}`;
    this.user(`[{"type":"tool_result","tool_use_id":"${tool}","content":"started"}]`, `,"toolUseResult":${result},"sourceToolAssistantUUID":"${this.uuidBase}${pad(this.n.toString(16), 12)}"`);
    this.launched += 1;
    return id;
  }

  notify(id, status) {
    const body = `<task-notification>\\n<task-id>${id}</task-id>\\n<output-file>synthetic/out</output-file>\\n<status>${status}</status>\\n<summary>Synthetic task ${status}</summary>\\n</task-notification>`;
    if (this.rng() < COIN) this.user(`"${body}"`, ',"origin":{"kind":"task-notification","producer":"synthetic"}');
    else this.sink.push(`{"type":"queue-operation","operation":"enqueue","timestamp":"${new Date(this.plan.startMs + this.n * TURN_SECONDS * 1000).toISOString()}","sessionId":"${this.plan.sessionId}","content":"${body}"}`);
  }

  title(kind) {
    const words = Array.from({ length: intBetween(this.rng, 2, 6) }, () => zipfWord(this.rng, this.ctx.vocab)).join(' ');
    const key = kind === 'ai' ? 'ai-title' : 'custom-title';
    const field = kind === 'ai' ? 'aiTitle' : 'customTitle';
    this.sink.push(`{"type":"${key}","sessionId":"${this.plan.sessionId}","${field}":"${escaped(words)}"}`);
  }

  /** Body: a prompt, then turns until the target size is reached; a launch now and then for a transcript with background tasks. */
  body() {
    const { plan, rng } = this;
    this.prompt();
    this.reply();
    if (plan.ai && rng() < COIN) this.title('ai');
    if (plan.custom && rng() < EARLY_CUSTOM_CHANCE) this.title('custom');
    const toLaunch = plan.finished;
    while (this.sink.size < plan.targetBytes) {
      const r = rng();
      if (this.launched < toLaunch && r < LAUNCH_CHANCE) this.owed.push(this.launch());
      else if (r < REPLY_CUTOFF) this.reply();
      else if (r < TOOL_CUTOFF) this.toolPair();
      else this.prompt();
      if (this.owed.length && rng() < COIN) this.notify(this.owed.shift(), pick(rng, ['completed', 'completed', 'failed', 'killed']));
    }
  }

  /** Tail: the rest of the background tasks, the rare word's sentence, the end state, the titles that sit at the end. */
  tail() {
    const { plan, rng } = this;
    while (this.owed.length) this.notify(this.owed.shift(), 'completed');
    while (this.launched < plan.finished) this.notify(this.launch(), 'completed');
    for (let i = 0; i < plan.pending; i += 1) this.launch();
    this.reply(plan.rare ? ` Tracked in ticket ${RARE_WORD}-${plan.index}.` : '');
    const end = plan.endState;
    if (end === 'failed') this.toolUse(this.toolId());
    else if (end === 'interrupted') this.user('[{"type":"text","text":"[Request interrupted by user]"}]');
    else if (end === 'waiting') this.toolUse(this.toolId(), '{"questions":[]}');
    else if (end === 'apierror') this.assistant(`{"type":"text","text":"API error: overloaded."}`, ',"isApiErrorMessage":true');
    else if (end === 'unanswered') this.prompt();
    if (plan.ai) this.title('ai');
    if (plan.custom && rng() >= EARLY_CUSTOM_CHANCE) this.title('custom');
    this.sink.push(`{"type":"last-prompt","sessionId":"${plan.sessionId}","lastPrompt":"Synthetic last prompt","leafUuid":"${this.uuidBase}${pad(this.n.toString(16), 12)}"}`);
  }
}

/** Writes one transcript file with its modification time; returns `{ bytes, common }`. */
function writeTranscript(file, plan, ctx) {
  const fd = fs.openSync(file, 'wx');
  try {
    const sink = new LineSink(fd);
    const writer = new TranscriptWriter(plan, ctx, sink);
    writer.body();
    writer.tail();
    sink.flush();
    const mtime = new Date(plan.mtimeMs);
    fs.futimesSync(fd, mtime, mtime);
    return { bytes: sink.written, common: writer.common };
  } finally {
    fs.closeSync(fd);
  }
}

/** Sizes in bytes for every transcript, by tier: big files take what the small and medium ones leave of `totalBytes`. */
function sizesOf(rng, tiers, totalBytes) {
  const sizes = tiers.map((t) => (t === 'medium' ? logBetween(rng, ...MEDIUM_BYTES) : t === 'small' ? logBetween(rng, ...SMALL_BYTES) : 0));
  const bigs = tiers.flatMap((t, i) => (t === 'big' ? [i] : []));
  const left = Math.max(0, totalBytes - sizes.reduce((a, b) => a + b, 0));
  const weights = bigs.map(() => between(rng, 0.5, 1.5));
  const sum = weights.reduce((a, b) => a + b, 0);
  bigs.forEach((i, k) => { sizes[i] = Math.min(Math.max((left * weights[k]) / sum, BIG_MB[0] * MIB), BIG_MB[1] * MIB); });
  return sizes;
}

/** Every transcript's plan, from the parameters alone. */
function plansOf(options, roots) {
  const rng = seeded(options.seed);
  const n = options.transcripts;
  const big = options.big === undefined ? Math.round(n * BIG_SHARE) : options.big;
  const medium = Math.round(n * MEDIUM_SHARE);
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const tiers = new Array(n).fill('small');
  order.slice(0, big).forEach((i) => { tiers[i] = 'big'; });
  order.slice(big, big + medium).forEach((i) => { tiers[i] = 'medium'; });
  const sizes = sizesOf(rng, tiers, options.totalMb * MIB);
  const projects = options.projects || Math.ceil(n / TRANSCRIPTS_PER_PROJECT);
  const plans = tiers.map((tier, index) => {
    const project = Math.floor(projects * rng() ** 2);
    const nested = rng() < NESTED_SHARE ? `${path.sep}${pick(rng, NEUTRAL_DIRS)}` : '';
    const cwd = path.join(roots.work, `p${pad(project, 4)}${nested}`);
    return {
      index,
      tier,
      targetBytes: sizes[index],
      sessionId: `${hex(rng, 8)}-${hex(rng, 4)}-4${hex(rng, 3)}-8${hex(rng, 3)}-${hex(rng, 12)}`,
      cwd,
      dirName: model.encodeProjectDir(cwd),
      ai: rng() < AI_TITLE_SHARE,
      custom: rng() < CUSTOM_TITLE_SHARE,
      finished: rng() < BACKGROUND_SHARE ? intBetween(rng, 1, 4) : 0,
      pending: 0,
      rare: false,
      endState: weighted(rng, END_STATES),
      startMs: 0,
      mtimeMs: ANCHOR_MS - Math.floor(MAX_AGE_DAYS * MS_PER_DAY * rng() ** 2),
      job: undefined,
    };
  });
  // A conversation of about BYTES_PER_RECORD bytes per record, one record every TURN_SECONDS, ends at its file time.
  for (const p of plans) p.startMs = p.mtimeMs - Math.floor(p.targetBytes / BYTES_PER_RECORD) * TURN_SECONDS * 1000;
  markRare(rng, plans, options.rareHits);
  assignJobs(rng, plans, options);
  return plans;
}

function weighted(rng, list) {
  let r = rng() * list.reduce((a, [, w]) => a + w, 0);
  for (const [value, w] of list) {
    r -= w;
    if (r < 0) return value;
  }
  return list[0][0];
}

/** Marks `hits` transcripts (not big ones, except one if there is any) as holding the rare word. */
function markRare(rng, plans, hits) {
  const pool = plans.filter((p) => p.tier !== 'big');
  for (let k = 0; k < hits && pool.length; k += 1) pool.splice(Math.floor(rng() * pool.length), 1)[0].rare = true;
  const bigs = plans.filter((p) => p.tier === 'big');
  if (bigs.length && hits > 0) bigs[0].rare = true;
}

/** Picks the transcripts of the background jobs; the running ones (the first `running`, two of them big) have tasks that never finished. */
function assignJobs(rng, plans, { jobs, running }) {
  const bigs = plans.filter((p) => p.tier === 'big');
  const others = plans.filter((p) => p.tier !== 'big');
  const chosen = bigs.slice(0, Math.min(2, running));
  while (chosen.length < Math.min(jobs, plans.length) && others.length) chosen.push(others.splice(Math.floor(rng() * others.length), 1)[0]);
  chosen.forEach((p, k) => {
    const live = k < running;
    p.job = { id: hex(rng, 8), live, pid: live ? FIRST_PID + k : undefined, state: live ? weighted(rng, [['working', 60], ['blocked', 40]]) : weighted(rng, [['done', 60], ['stopped', 40]]) };
    p.finished = Math.max(p.finished, intBetween(rng, 1, 3));
    p.pending = live ? intBetween(rng, 1, 3) : 0;
  });
}

function rowOf(plan) {
  const { job } = plan;
  const row = { cwd: plan.cwd, id: job.id, kind: 'background', name: `synthetic job ${job.id}`, sessionId: plan.sessionId, startedAt: plan.startMs, state: job.state };
  if (job.live) Object.assign(row, { status: job.state === 'blocked' ? 'idle' : 'busy', pid: job.pid });
  return row;
}

function jobStateOf(plan) {
  const { job } = plan;
  return {
    backend: 'synthetic',
    bgIsolation: 'none',
    cliVersion: CLI_VERSION,
    createdAt: new Date(plan.startMs).toISOString(),
    cwd: plan.cwd,
    detail: `Synthetic detail of job ${job.id}.`,
    lastTerminalAt: new Date(plan.mtimeMs).toISOString(),
    name: `synthetic job ${job.id}`,
    needs: job.state === 'blocked' ? 'Synthetic question for the user?' : undefined,
    output: job.state === 'done' ? { result: `Synthetic result of job ${job.id}.\nSecond line.` } : null,
    providerEnv: {},
    resumeSessionId: plan.sessionId,
    sessionId: plan.sessionId,
    state: job.state,
    updatedAt: new Date(plan.mtimeMs - 60000).toISOString(),
  };
}

/** Free bytes of the file system that holds `dir` (or its nearest existing parent). */
function freeBytes(dir) {
  let at = path.resolve(dir);
  while (!fs.existsSync(at)) at = path.dirname(at);
  const s = fs.statfsSync(at);
  return Number(s.bavail) * Number(s.bsize);
}

/** The home folder the password database names (it can differ from `$HOME`); undefined when it cannot be read. */
function accountHome() {
  try {
    return os.userInfo().homedir || undefined;
  } catch {
    return undefined;
  }
}

/**
 * `target` as an absolute path with every part that exists resolved through links (`realpathSync.native`); the part that
 * does not exist yet is appended as written, so a target below a symbolic link is judged by where the link leads.
 * O(depth of the path) file system calls.
 */
function realPathOf(target) {
  const absolute = path.resolve(target);
  const missing = [];
  for (let at = absolute; ;) {
    try {
      return path.join(fs.realpathSync.native(at), ...missing.reverse());
    } catch (e) {
      if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e;
      const up = path.dirname(at);
      if (up === at) return absolute;
      missing.push(path.basename(at));
      at = up;
    }
  }
}

/** True when `child` is `parent` or lies below it; both are absolute and already resolved; compared case-insensitively when `fold`. */
function isWithin(child, parent, fold = false) {
  const key = (p) => (fold ? p.toLowerCase() : p);
  const rel = path.relative(key(parent), key(child));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/**
 * Throws when `target` is, or lies inside, a Claude config folder: `<home>/.claude` for `$HOME` and for the account's
 * home, and `CLAUDE_CONFIG_DIR` (a relative value is resolved, not ignored). Real paths are compared, so a link or a `..`
 * cannot hide it, and case is ignored on macOS and Windows (`platform` is a parameter for tests). The message never
 * names a path.
 */
function refuseRealConfig(target, { platform = process.platform } = {}) {
  const fold = platform === 'darwin' || platform === 'win32';
  const homes = [os.homedir(), accountHome()].filter(Boolean);
  const fromEnv = (process.env.CLAUDE_CONFIG_DIR || '').trim();
  const candidates = [...homes.map((home) => path.join(home, '.claude')), ...(fromEnv ? [path.resolve(fromEnv)] : [])];
  const where = realPathOf(target);
  if (candidates.some((c) => isWithin(where, realPathOf(c), fold))) throw new Error('refusing to use the real Claude config folder');
}

/** Throws unless `out` may be written: not inside the real Claude config folder, and not an existing non-empty folder. */
function checkTarget(out) {
  refuseRealConfig(out);
  if (fs.existsSync(out) && fs.readdirSync(out).length) throw new Error(`${out} is not empty; give a new folder (move the old one to trash/)`);
}

/** Parameters from the command line, with the free-disk rule for the defaults. */
function optionsFrom(argv, repoRoot = path.resolve(__dirname, '..', '..')) {
  const { values } = parseArgs({
    args: argv,
    options: {
      out: { type: 'string', default: path.join(repoRoot, '.cache', 'bench', 'tree') },
      transcripts: { type: 'string' },
      'total-mb': { type: 'string' },
      seed: { type: 'string', default: String(DEFAULT_SEED) },
      jobs: { type: 'string', default: String(DEFAULT_JOBS) },
      running: { type: 'string', default: String(DEFAULT_RUNNING) },
      projects: { type: 'string' },
      big: { type: 'string' },
      'rare-hits': { type: 'string', default: String(DEFAULT_RARE_HITS) },
    },
  });
  const out = path.resolve(values.out);
  const explicit = values.transcripts !== undefined || values['total-mb'] !== undefined;
  const lowDisk = !explicit && freeBytes(out) < MIN_FREE_FOR_FULL;
  const base = lowDisk ? SMALL : FULL;
  const num = (v, name) => {
    const x = Number(v);
    if (!Number.isFinite(x) || x < 0) throw new Error(`--${name} must be a non-negative number`);
    return x;
  };
  const options = {
    out,
    transcripts: Math.floor(values.transcripts === undefined ? base.transcripts : num(values.transcripts, 'transcripts')),
    totalMb: values['total-mb'] === undefined ? base.totalMb : num(values['total-mb'], 'total-mb'),
    seed: Math.floor(num(values.seed, 'seed')),
    jobs: Math.floor(num(values.jobs, 'jobs')),
    running: Math.floor(num(values.running, 'running')),
    projects: values.projects === undefined ? undefined : Math.floor(num(values.projects, 'projects')),
    big: values.big === undefined ? undefined : Math.floor(num(values.big, 'big')),
    rareHits: Math.floor(num(values['rare-hits'], 'rare-hits')),
    lowDisk,
  };
  if (options.transcripts < 1) throw new Error('--transcripts must be at least 1');
  return options;
}

/** Builds the tree and returns its manifest. */
function generate(options, log = () => undefined) {
  checkTarget(options.out);
  const roots = { config: path.join(options.out, 'claude'), work: path.join(options.out, 'work') };
  const plans = plansOf(options, roots);
  const rng = seededFor(options.seed, 'pools', 0);
  const vocab = vocabulary(rng);
  const ctx = { seed: options.seed, vocab, pools: outputPools(rng), userTexts: textPool(rng, vocab, POOL_TEXTS, 4, 40), assistantTexts: textPool(rng, vocab, POOL_TEXTS, 15, 120) };
  const dirTimes = new Map();
  const stats = { small: [0, 0], medium: [0, 0], big: [0, 0] };
  const common = [];
  plans.forEach((plan, i) => {
    const dir = path.join(roots.config, 'projects', plan.dirName);
    if (!dirTimes.has(dir)) fs.mkdirSync(dir, { recursive: true });
    const { bytes, common: hasCommon } = writeTranscript(path.join(dir, `${plan.sessionId}.jsonl`), plan, ctx);
    plan.bytes = bytes;
    dirTimes.set(dir, Math.max(dirTimes.get(dir) || 0, plan.mtimeMs));
    stats[plan.tier][0] += 1;
    stats[plan.tier][1] += bytes;
    if (hasCommon) common.push(plan.sessionId);
    if ((i + 1) % PROGRESS_EVERY === 0) log(`${i + 1} / ${plans.length} transcripts`);
  });
  for (const [dir, ms] of dirTimes) fs.utimesSync(dir, new Date(ms), new Date(ms));
  const jobPlans = plans.filter((p) => p.job);
  for (const p of jobPlans) {
    const dir = path.join(roots.config, 'jobs', p.job.id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'state.json'), `${JSON.stringify(jobStateOf(p), null, 2)}\n`);
  }
  fs.writeFileSync(path.join(roots.config, 'agents.json'), `${JSON.stringify(jobPlans.map(rowOf))}\n`);
  const sum = (k) => stats[k][1];
  const manifest = {
    schema: 1,
    generator: 'tools/bench/generate.js',
    parameters: { transcripts: options.transcripts, totalMb: options.totalMb, seed: options.seed, jobs: options.jobs, running: options.running, big: options.big === undefined ? 'default' : options.big, rareHits: options.rareHits, lowDiskDefault: options.lowDisk },
    configDir: roots.config,
    workRoot: roots.work,
    counts: { transcripts: plans.length, projects: dirTimes.size, small: stats.small[0], medium: stats.medium[0], big: stats.big[0], jobs: jobPlans.length, runningJobs: jobPlans.filter((p) => p.job.live).length },
    bytes: { total: sum('small') + sum('medium') + sum('big'), small: sum('small'), medium: sum('medium'), big: sum('big'), largest: Math.max(...plans.map((p) => p.bytes)) },
    words: { common: COMMON_WORD, rare: RARE_WORD },
    expect: {
      filesWithCommonWord: common.length,
      filesWithRareWord: plans.filter((p) => p.rare).length,
      withAiTitle: plans.filter((p) => p.ai).length,
      withCustomTitle: plans.filter((p) => p.custom).length,
      withBackgroundTasks: plans.filter((p) => p.finished > 0 || p.pending > 0).length,
      runningJobsWithUnfinishedTasks: jobPlans.filter((p) => p.job.live && p.pending > 0).length,
    },
  };
  fs.writeFileSync(path.join(options.out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

function main() {
  let options;
  try {
    options = optionsFrom(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(2);
  }
  if (options.lowDisk) process.stderr.write(`less than 20 GB free: using ${SMALL.transcripts} transcripts and ${SMALL.totalMb} MB\n`);
  const started = Date.now();
  let manifest;
  try {
    manifest = generate(options, (m) => process.stderr.write(`${m}\n`));
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(1);
  }
  process.stderr.write(`generated in ${((Date.now() - started) / 1000).toFixed(1)} s\n`);
  process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
}

if (require.main === module) main();

module.exports = { generate, optionsFrom, seeded, refuseRealConfig, realPathOf, isWithin, COMMON_WORD, RARE_WORD };
