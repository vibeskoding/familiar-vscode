'use strict';
// The pull request tied to a branch, from the GitHub CLI (no `vscode` import). `gh pr view --json number,url,state,isDraft,reviewDecision` run in the session's folder
// answers for the branch checked out there. It is asked only by a caller that checked workspace trust (a repository's configuration can name
// the commands `gh` runs), never waits for anything but its own timeout, and never throws: a missing `gh`, a failed or hung call, a branch with no
// pull request and an answer of the wrong shape all read as "none". Answers (and "none") are kept per folder and branch for `ttlMs`, and a call that
// is running is shared. Complexity: O(1) per lookup; the cache holds at most `maxEntries` keys (oldest dropped).
const STATES = Object.freeze(['OPEN', 'MERGED', 'CLOSED']);
/** What the header's tag says of a pull request: ended (merged, closed), then draft, then what its reviewers decided, else open. */
const STATUSES = Object.freeze(['merged', 'closed', 'draft', 'changes', 'approved', 'review', 'open']);
const DECISIONS = Object.freeze({ CHANGES_REQUESTED: 'changes', APPROVED: 'approved', REVIEW_REQUIRED: 'review' });

/** The one status of a pull request from `gh`'s `state`, `isDraft` and `reviewDecision`. O(1). */
function statusOf({ state, isDraft, reviewDecision }) {
  if (state === 'MERGED') return 'merged';
  if (state === 'CLOSED') return 'closed';
  if (isDraft === true) return 'draft';
  return Object.hasOwn(DECISIONS, reviewDecision) ? DECISIONS[reviewDecision] : 'open';
}
const TTL_MS = 60 * 1000;
const TIMEOUT_MS = 5000;
const MAX_ENTRIES = 64;
const KEY_SEPARATOR = '\0';

/** `{ number, url, status }` from the JSON `gh` printed, or undefined when it is not a pull request of the expected shape (the URL must be https). O(length). */
function parsePr(stdout) {
  let doc;
  try {
    doc = JSON.parse(String(stdout));
  } catch {
    return undefined;
  }
  if (!doc || typeof doc !== 'object' || !Number.isInteger(doc.number) || doc.number < 1 || !STATES.includes(doc.state) || typeof doc.url !== 'string') return undefined;
  let url;
  try {
    url = new URL(doc.url);
  } catch {
    return undefined;
  }
  return url.protocol === 'https:' ? { number: doc.number, url: url.href, status: statusOf(doc) } : undefined;
}

class PrLookup {
  /** `run(file, args, { cwd, timeoutMs, env })` resolves stdout (core `host.run`); `program()` the `gh` path; `clock` ms. */
  constructor({ run, program = () => 'gh', clock = Date.now, ttlMs = TTL_MS, timeoutMs = TIMEOUT_MS, maxEntries = MAX_ENTRIES }) {
    this.run = run;
    this.program = program;
    this.clock = clock;
    this.ttlMs = ttlMs;
    this.timeoutMs = timeoutMs;
    this.maxEntries = maxEntries;
    this.cache = new Map();
    this.inflight = new Map();
  }

  /** The kept answer for `cwd` and `branch` (undefined: none asked yet or expired; null: asked, no pull request). */
  cached(cwd, branch) {
    const hit = this.cache.get(`${cwd}${KEY_SEPARATOR}${branch}`);
    return hit && this.clock() - hit.at < this.ttlMs ? hit.value : undefined;
  }

  /** The pull request of `branch` in `cwd`, or null. Resolves; never rejects. */
  async lookup(cwd, branch) {
    const key = `${cwd}${KEY_SEPARATOR}${branch}`;
    const kept = this.cached(cwd, branch);
    if (kept !== undefined) return kept;
    if (this.inflight.has(key)) return this.inflight.get(key);
    const job = this.ask(cwd).then((value) => {
      this.inflight.delete(key);
      this.keep(key, value);
      return value;
    });
    this.inflight.set(key, job);
    return job;
  }

  async ask(cwd) {
    try {
      const env = { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1', GH_PAGER: 'cat' };
      const out = await this.run(this.program(), ['pr', 'view', '--json', 'number,url,state,isDraft,reviewDecision'], { cwd, timeoutMs: this.timeoutMs, env });
      return parsePr(out) || null;
    } catch {
      return null;
    }
  }

  keep(key, value) {
    this.cache.delete(key);
    this.cache.set(key, { at: this.clock(), value });
    while (this.cache.size > this.maxEntries) this.cache.delete(this.cache.keys().next().value);
  }
}

module.exports = { PrLookup, parsePr, statusOf, STATUSES, TTL_MS, TIMEOUT_MS };
