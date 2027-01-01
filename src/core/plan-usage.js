'use strict';
// The account and the plan limits of the login in use (no `vscode` import). The limits come from the CLI itself: the prompt `/usage` in a headless
// process answers without a model turn, with a structured `usage_report` on its assistant message (SDKUsageReport, experimental:
// https://code.claude.com/docs/en/agent-sdk/typescript, read 2027-01-01), for a claude.ai login only. Measured on CLI 2.1.357: the account answers in
// 0.16 s, the report after 7 to 11 s, because the CLI first reads the transcripts of the last days for its own text (1,975 files there) and offers no
// way to leave that out. So the last answer is shown at once with its age, and a new one is asked only for an open view, at most once a minute.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { spawnPlan } = require('./host');
const ids = require('./ids');
const { INERT_ARGS, prepareDiscoveryDir } = require('./cli-capabilities');
const { atLeast } = require('./cliversion');
const { readAccount, loginKey } = require('./account-status');
const { loginStamp } = require('./login-source');
const { acquire } = require('./lock');

/** The first CLI whose `/usage` carries `usage_report` (Agent SDK 0.3.273, the same section of the docs). */
const REPORT_FROM = Object.freeze([2, 1, 273]);
/** The scan of a large history takes tens of seconds; a process that says nothing for this long is stopped. */
const PROBE_TIMEOUT_MS = 90000;
/** The least time between two questions to the CLI. */
const MIN_INTERVAL_MS = 60000;
const MAX_ROWS = 40;
const MAX_NAME = 80;
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
/** One question at a time across windows: a lock of this fixed name (lock.js takes a session id's shape). */
const LOCK_NAME = '00000000-0000-4000-8000-00000000a5a9';
const STORE_VERSION = 1;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v.slice(0, MAX_NAME) : '');
const number = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

// ---------- the report ----------

/** One meter of the server as the view draws it, or undefined without a kind and a percent. Rows keep the server's order. */
function normalizeLimit(raw) {
  if (!isObject(raw) || typeof raw.kind !== 'string' || !raw.kind || number(raw.percent) === null) return undefined;
  const scope = isObject(raw.scope) ? raw.scope : {};
  const name = (part) => str(isObject(part) ? part.display_name : '');
  const resets = Date.parse(raw.resets_at);
  return {
    kind: str(raw.kind), percent: raw.percent, resetsAt: Number.isFinite(resets) ? resets : null,
    scope: name(scope.model) || name(scope.surface), severity: str(raw.severity), active: raw.is_active === true,
  };
}

/** Usage credits: only what the server sent, amounts in minor units of the currency. */
function normalizeExtra(raw) {
  if (!isObject(raw)) return null;
  return { enabled: raw.is_enabled === true, used: number(raw.used_credits), limit: number(raw.monthly_limit), percent: number(raw.utilization), currency: str(raw.currency) || 'USD' };
}

/** `{ limits, extra }` of a `usage_report`, or undefined when it carries no rows to read (`rate_limits: null`). O(rows). */
function normalizeReport(report) {
  const rates = isObject(report) ? report.rate_limits : undefined;
  if (!isObject(rates) || !Array.isArray(rates.limits)) return undefined;
  return { limits: rates.limits.slice(0, MAX_ROWS).map(normalizeLimit).filter(Boolean), extra: normalizeExtra(rates.extra_usage) };
}

/** Why a login has no plan limits, as a word of the copy, or '' when it has them. */
function noLimitsReason(account, cliVersion) {
  if (!account) return 'failed';
  const byHow = { none: 'signedOut', apiKey: 'apiKey', helper: 'helper', cloud: 'cloud', longToken: 'longToken', token: account.host ? 'gateway' : 'token', other: 'other' };
  if (account.how !== 'claude') return byHow[account.how] || 'other';
  return cliVersion && !atLeast(cliVersion, REPORT_FROM) ? 'old' : '';
}

// ---------- the question ----------

const userLine = (text) => `${JSON.stringify({ type: 'user', message: { role: 'user', content: text } })}\n`;

/**
 * Ask a headless, inert CLI process for `/usage`. `/usage` is typed only after `initialize` listed it: a CLI that does not know the command would send the
 * words to the model. Resolves `{ report }` (undefined when the CLI gave none) or `{ old: true }`; rejects with `code` when the CLI cannot be started, does
 * not answer in time or ends early. One process, no transcript, no model turn. Space: the output, bounded by MAX_OUTPUT_BYTES.
 */
async function probeUsage({ claudePath, cwd, env, spawner = spawn, timeoutMs = PROBE_TIMEOUT_MS, signal, home, lookup = {} }) {
  const flavour = (lookup.platform || process.platform) === 'win32' ? path.win32 : path.posix;
  if (!ids.isAbsolutePath(claudePath, flavour)) throw Object.assign(new Error('the CLI path is not absolute'), { code: 'EPROGRAM' });
  const plan = await spawnPlan(claudePath, [...INERT_ARGS], lookup);
  await prepareDiscoveryDir(cwd, { home });
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(Object.assign(new Error('stopped'), { code: 'EABORT' }));
      return;
    }
    const child = spawner(plan.file, plan.args, { ...plan.options, env, cwd, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    let buffer = '';
    let size = 0;
    let report;
    let done = false;
    let timer;
    const finish = (error, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', stop);
      try {
        child.stdin.end();
      } catch { /* already closed */ }
      child.kill('SIGTERM');
      if (error) reject(error);
      else resolve(value);
    };
    const fail = (code, message) => finish(Object.assign(new Error(message), { code }));
    const stop = () => fail('EABORT', 'stopped');
    const onMessage = (message) => {
      if (!isObject(message)) return;
      if (message.type === 'control_response' && isObject(message.response)) {
        const answer = message.response;
        const commands = isObject(answer.response) && Array.isArray(answer.response.commands) ? answer.response.commands : [];
        if (!commands.some((c) => isObject(c) && String(c.name).replace(/^\//, '') === 'usage')) finish(null, { old: true });
        else child.stdin.write(userLine('/usage'));
      } else if (message.type === 'assistant' && message.usage_report) {
        report = message.usage_report;
      } else if (message.type === 'result') {
        finish(null, { report: normalizeReport(report) });
      }
    };
    timer = setTimeout(() => fail('ETIMEOUT', 'the CLI did not answer in time'), timeoutMs);
    if (signal) signal.addEventListener('abort', stop, { once: true });
    child.stdin.on('error', () => undefined);
    child.on('error', (err) => finish(err));
    child.on('close', () => fail('EEND', 'the CLI ended before it answered'));
    child.stdout.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_OUTPUT_BYTES) {
        fail('EOUTPUT', 'the CLI printed too much');
        return;
      }
      buffer += chunk;
      for (let at = buffer.indexOf('\n'); at >= 0 && !done; at = buffer.indexOf('\n')) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        try {
          onMessage(JSON.parse(line));
        } catch { /* not a message */ }
      }
    });
    child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: 'init', request: { subtype: 'initialize' } })}\n`);
  });
}

// ---------- the service ----------

/**
 * The one holder of the account and of the limits for every tab of a window. The last answer stays in memory and, without any name, in `file` of the
 * extension's storage, which another window reads instead of asking again. `account()` asks the CLI who it is (no cache: 60 ms); `refresh()` asks for the
 * limits at most once in MIN_INTERVAL_MS. Nothing runs on a timer: only a caller starts a question.
 */
class PlanUsage {
  constructor({
    claudePath, dir, file, configDir, env = () => process.env, cliVersion = () => undefined, clock = Date.now, log = () => undefined,
    account = readAccount, probe = probeUsage, prepare = prepareDiscoveryDir, stamp = loginStamp, lock = acquire,
  }) {
    Object.assign(this, { claudePath, dir, file, configDir, env, cliVersion, clock, log, readAccountWith: account, probe, prepare, stamp, lock });
    this.answer = undefined;
    this.key = '';
    this.asked = 0;
    this.flight = undefined;
    this.accountFlight = undefined;
    this.listeners = new Set();
    this.generation = 0;
    this.stopping = new AbortController();
  }

  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  announce() {
    for (const listener of [...this.listeners]) listener();
  }

  /** The last answer, if any: `{ takenAt, limits, extra }`. */
  cached() {
    return this.answer;
  }

  /** The meter the server marks active in the last answer, or undefined. */
  active() {
    return this.answer && this.answer.limits.find((limit) => limit.active);
  }

  /** Read the answer another window (or an earlier run) left, when it is newer and of the login now on disk. */
  async load() {
    let stored;
    try {
      stored = JSON.parse(await fs.promises.readFile(this.file, 'utf8'));
    } catch {
      return;
    }
    if (!isObject(stored) || stored.v !== STORE_VERSION || !Array.isArray(stored.limits) || !Number.isFinite(stored.takenAt)) return;
    if (this.answer && this.answer.takenAt >= stored.takenAt) return;
    if (stored.stamp !== await this.stamp(this.configDir)) return;
    this.answer = { takenAt: stored.takenAt, limits: stored.limits.slice(0, MAX_ROWS), extra: isObject(stored.extra) ? stored.extra : null };
    this.announce();
  }

  async save() {
    const body = JSON.stringify({ v: STORE_VERSION, stamp: await this.stamp(this.configDir), ...this.answer });
    await fs.promises.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    await fs.promises.writeFile(this.file, body, { mode: 0o600 });
  }

  /** Forget the limits of the login before: they are not the ones of the login now. */
  reset() {
    this.generation += 1;
    this.answer = undefined;
    this.key = '';
    this.asked = 0;
    this.announce();
    return fs.promises.rm(this.file, { force: true }).catch(() => undefined);
  }

  /** Who the CLI is signed in as now; one question at a time. A login other than the one the limits are of drops them. Rejects when the CLI gives none. */
  account() {
    if (!this.accountFlight) {
      this.accountFlight = (async () => {
        const account = await this.readAccountWith({ claudePath: this.claudePath(), cwd: await this.prepare(this.dir), env: this.env(), signal: this.stopping.signal });
        const key = loginKey(account);
        if (this.key && this.key !== key) await this.reset();
        this.key = key;
        return account;
      })().finally(() => {
        this.accountFlight = undefined;
      });
    }
    return this.accountFlight;
  }

  /**
   * Ask for new limits for the login `account`, unless one was asked less than MIN_INTERVAL_MS ago. Resolves `{ why }`: '' when the answer in `cached()`
   * is the newest there is, else the reason there is none (`timeout`, `failed`, `server`, `old`, `busy`, `changed`, or why the login has none, then with
   * `none: true`). Never rejects.
   */
  async refresh(account) {
    const why = noLimitsReason(account, this.cliVersion());
    // `none`: this login has no plan limits at all, so none are shown, also not the ones of a login before.
    if (why) return { why, none: true };
    if (this.flight) return this.flight;
    await this.load();
    if (this.answer && this.clock() - this.answer.takenAt < MIN_INTERVAL_MS) return { why: '' };
    // A question that failed is not repeated at once either.
    if (this.asked && this.clock() - this.asked < MIN_INTERVAL_MS) return { why: this.lastWhy || '' };
    if (!this.flight) this.flight = this.ask().finally(() => { this.flight = undefined; });
    return this.flight;
  }

  async ask() {
    const generation = this.generation;
    const release = await this.lock(LOCK_NAME, { staleMs: PROBE_TIMEOUT_MS }).catch(() => undefined);
    // Another window is asking right now: its answer reaches the file, which the next look reads.
    if (!release) return { why: this.answer ? '' : 'busy' };
    this.asked = this.clock();
    let why = '';
    try {
      const found = await this.probe({ claudePath: this.claudePath(), cwd: this.dir, env: this.env(), signal: this.stopping.signal });
      // The login changed while the CLI answered: this answer is of the one before.
      if (generation !== this.generation) return { why: 'changed' };
      if (found.old) why = 'old';
      else if (!found.report) why = 'server';
      else {
        this.answer = { takenAt: this.clock(), ...found.report };
        await this.save().catch(() => undefined);
        this.announce();
      }
    } catch (err) {
      why = err && err.code === 'ETIMEOUT' ? 'timeout' : 'failed';
      this.log(`plan usage: ${err && err.code ? err.code : 'error'}`);
    } finally {
      await release();
    }
    this.lastWhy = why;
    return { why };
  }

  dispose() {
    this.stopping.abort();
    this.listeners.clear();
  }
}

module.exports = { REPORT_FROM, PROBE_TIMEOUT_MS, MIN_INTERVAL_MS, LOCK_NAME, normalizeReport, noLimitsReason, probeUsage, PlanUsage };
