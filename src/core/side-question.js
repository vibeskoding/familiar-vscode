'use strict';
// The side question (the CLI's /btw) of the Familiar chat panel (no `vscode` import; contract FC-SQ-01 to 08). The CLI answers /btw only
// on its own screen: nothing is written to the transcript or to any file (spike 2026-12-22, spikes/btw), so the host asks the question
// itself with a fork that is never saved: `claude -p --resume <id> --fork-session --no-session-persistence --permission-mode dontAsk
// --settings <TOOL_BLOCK>`.
// Measured on CLI 2.1.348 with a haiku session: the answer came in about 6 s, the session's transcript and folder were unchanged, and the
// prompt cache of the session was read (50,770 tokens read against 4,954 written; a variant with its own tool list or system prompt
// missed the cache and cost 11 times more), so the instruction travels in the question, not in a changed prompt or tool list, and the
// tools are refused when they are called, not removed (`--tools ""` and `--disallowedTools "*"` remove them).
// This file holds the rules and the per-session store of exchanges; every dependency (the runner, the timers) is injected.

/** The Undo bar of Clear stays this long (FC-SQ-07). */
const UNDO_MS = 8000;

const INSTRUCTION = 'Side question. Do not use any tool and do not change anything. Answer only from what is already in this conversation, briefly. The question: ';

/**
 * `raw` as a question: line breaks become spaces, both ends are trimmed. Resolves `{ ok: true, text }` or `{ ok: false, reason }` with
 * `empty` when nothing is left; a question has no length limit (FC-CGP-06: the context window is the only limit). O(length).
 */
function validate(raw) {
  const text = String(raw === undefined || raw === null ? '' : raw).replace(/\s*[\r\n\u2028\u2029]+\s*/g, ' ').trim();
  return text ? { ok: true, text } : { ok: false, reason: 'empty' };
}

/**
 * The CLI settings of a side question: every tool call is refused by the CLI itself, so no allow rule, allow hook or default of the user
 * or the folder lets one run, while the tool list and the system prompt stay as the session has them.
 * - `ask: ['*']` makes every call need a prompt, which `--permission-mode dontAsk` refuses; it holds when hooks are turned off.
 * - The PreToolUse hook exits 2 (blocks the call, in any shell) and holds when only an organisation's permission rules apply.
 * Checked on CLI 2.1.348 and 2.1.357 (2026-12-24). The CLI ignores the whole value without a message if it cannot validate it, so a
 * change here needs that check again. https://code.claude.com/docs/en/permissions and /hooks.
 */
const TOOL_BLOCK = JSON.stringify({
  permissions: { ask: ['*'] },
  hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'exit 2', onFailure: 'block' }] }] },
});

/** The CLI arguments that answer `question` from session `sessionId` without saving anything and with every tool refused. */
function buildArgs(sessionId, question) {
  return ['-p', '--resume', sessionId, '--fork-session', '--no-session-persistence', '--permission-mode', 'dontAsk', '--settings', TOOL_BLOCK, '--output-format', 'json', INSTRUCTION + question];
}

/** The one line of a failure cause: control characters and runs of space become one space; the CLI's reason is never cut. */
const cleanReason = (value) => String(value || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();

/** The answer in the CLI's `--output-format json` output: `{ ok: true, text }` or `{ ok: false, reason }`. O(length). */
function parseResult(stdout) {
  let body;
  try {
    body = JSON.parse(String(stdout));
  } catch {
    return { ok: false, reason: 'the CLI printed no answer' };
  }
  if (body === null || typeof body !== 'object') return { ok: false, reason: 'the CLI printed no answer' };
  const text = typeof body.result === 'string' ? body.result : '';
  if (body.is_error === true) return { ok: false, reason: cleanReason(text || body.subtype || 'the CLI reported an error') };
  if (!text.trim()) return { ok: false, reason: 'the answer was empty' };
  return { ok: true, text };
}

/** What one session keeps: its exchanges (oldest first), the question being answered, the next id, and the cleared ones that Undo can bring back. */
class SessionThread {
  constructor() {
    this.items = [];
    this.nextId = 1;
    this.pending = null;
    this.cleared = null;
    this.timer = undefined;
    this.abort = undefined;
  }
}

class SideQuestions {
  /**
   * `answer(sessionId, question, { cwd, signal })` resolves `{ ok: true, text }` or `{ ok: false, reason }` and never rejects;
   * `onChange(sessionId, announce)` is called after every change (`announce` is `'ok'` or `'fail'` once per answer); `setTimer` and
   * `clearTimer` are the Undo timer (the life cycle's, so dispose clears it).
   */
  constructor({ answer, onChange = () => undefined, setTimer = setTimeout, clearTimer = clearTimeout }) {
    this.answerFn = answer;
    this.onChange = onChange;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.threads = new Map();
    this.disposed = false;
  }

  thread(sessionId) {
    if (!this.threads.has(sessionId)) this.threads.set(sessionId, new SessionThread());
    return this.threads.get(sessionId);
  }

  /** The payload of the page's `sq.state` message for `sessionId`, without `open` and `reason` (the panel adds them). O(exchanges). */
  view(sessionId) {
    const thread = this.threads.get(sessionId);
    if (!thread) return { items: [], pending: null, undo: false };
    return {
      items: thread.items.map((x) => ({ id: x.id, q: x.q, a: x.a, err: x.err })),
      pending: thread.pending ? { id: thread.pending.id, q: thread.pending.q } : null,
      undo: thread.cleared !== null,
    };
  }

  /** The raw Markdown of exchange `id`, or undefined. */
  answerOf(sessionId, id) {
    const thread = this.threads.get(sessionId);
    const found = thread && thread.items.find((x) => x.id === id);
    return found && found.a !== null ? found.a : undefined;
  }

  /** Resolves `{ status: 'asked' }` once the answer (or its failure) is stored, or `{ status: 'refused', reason }` (`empty`, `busy`). */
  async ask(sessionId, raw, context = {}) {
    const checked = validate(raw);
    if (!checked.ok) return { status: 'refused', reason: checked.reason };
    const thread = this.thread(sessionId);
    if (thread.pending) return { status: 'refused', reason: 'busy' };
    const controller = new AbortController();
    thread.abort = controller;
    thread.pending = { id: thread.nextId, q: checked.text };
    thread.nextId += 1;
    this.onChange(sessionId);
    const mine = thread.pending;
    let result;
    try {
      result = await this.answerFn(sessionId, checked.text, { ...context, signal: controller.signal });
    } catch (err) {
      result = { ok: false, reason: cleanReason(err && err.message) || 'the question failed' };
    }
    if (this.disposed || thread.pending !== mine) return { status: 'asked' };
    thread.pending = null;
    thread.abort = undefined;
    thread.items.push({ id: mine.id, q: mine.q, a: result.ok ? result.text : null, err: result.ok ? null : cleanReason(result.reason) || 'the question failed' });
    this.onChange(sessionId, result.ok ? 'ok' : 'fail');
    return { status: 'asked' };
  }

  /** Ask exchange `id` again: a failed one is replaced by the new try. Refused when `id` is not a failed exchange. */
  async retry(sessionId, id, context) {
    const thread = this.threads.get(sessionId);
    const index = thread ? thread.items.findIndex((x) => x.id === id && x.err !== null) : -1;
    if (index < 0) return { status: 'refused', reason: 'unknown' };
    if (thread.pending) return { status: 'refused', reason: 'busy' };
    const [failed] = thread.items.splice(index, 1);
    return this.ask(sessionId, failed.q, context);
  }

  /** Remove every exchange (FC-SQ-07); the Undo stays for UNDO_MS. Nothing to clear: nothing happens. */
  clear(sessionId) {
    const thread = this.threads.get(sessionId);
    if (!thread || !thread.items.length) return false;
    thread.cleared = thread.items;
    thread.items = [];
    this.clearTimer(thread.timer);
    thread.timer = this.setTimer(() => this.expire(sessionId), UNDO_MS);
    this.onChange(sessionId);
    return true;
  }

  expire(sessionId) {
    const thread = this.threads.get(sessionId);
    if (!thread || thread.cleared === null) return;
    thread.cleared = null;
    thread.timer = undefined;
    this.onChange(sessionId);
  }

  /** Bring the cleared exchanges back before any that were asked since, none is dropped. */
  undo(sessionId) {
    const thread = this.threads.get(sessionId);
    if (!thread || thread.cleared === null) return false;
    this.clearTimer(thread.timer);
    thread.timer = undefined;
    thread.items = [...thread.cleared, ...thread.items];
    thread.cleared = null;
    this.onChange(sessionId);
    return true;
  }

  /** Stop every answer in flight and every timer; no change is reported after this. */
  dispose() {
    this.disposed = true;
    for (const thread of this.threads.values()) {
      if (thread.abort) thread.abort.abort();
      this.clearTimer(thread.timer);
    }
    this.threads.clear();
  }
}

module.exports = { UNDO_MS, validate, buildArgs, parseResult, cleanReason, SideQuestions };
