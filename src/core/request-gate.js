'use strict';
// Between a request file and its card (no `vscode` import): a request is held for a moment, because another hook may be deciding it, then it
// is opened as a card, and it stays watched while it waits, because it can still be decided elsewhere. Only positive evidence
// (decided-calls.js) takes a request away; a look that fails, finds nothing or takes long opens it all the same after HOLD_MS.
// Complexity: per watched request one look every HOLD_STEP_MS while held, then every WATCH_MS; memory O(watched requests). Every timer is
// the caller's `life`'s and ends with the request.
/**
 * How long a request is held: 23 of 26 decisions that other hooks made on 2026-12-24 to 26 came within 0.6 s of the call, and
 * evidence that is not certain by itself takes 0.3 s more.
 */
const HOLD_MS = 1000;
const HOLD_STEP_MS = 100;
const WATCH_MS = 2000;
/** The result of a call is readable at most about 150 ms after the event that says the tool ended. */
const NUDGE_MS = 250;

class RequestGate {
  /**
   * `evidence` is a DecidedCalls; `life` has `setTimeout` and `clearTimeout`. `onOpen(found)` shows a request (called once); `onDecided(found, { by, callId })`
   * says that it was decided elsewhere: it answers false to go on watching.
   */
  constructor({ evidence, life, onOpen, onDecided }) {
    this.evidence = evidence;
    this.life = life;
    this.onOpen = onOpen;
    this.onDecided = onDecided;
    /** Request id to `{ found, held, looking, nudged, hold, next }`: three flags and two timers. */
    this.requests = new Map();
  }

  add(found) {
    if (this.requests.has(found.id)) return;
    const entry = { found, held: true, looking: false, nudged: false };
    this.requests.set(found.id, entry);
    entry.hold = this.life.setTimeout(() => this.release(entry), HOLD_MS);
    this.look(entry);
  }

  has(entry) {
    return this.requests.get(entry.found.id) === entry;
  }

  /** The hold is over: the request becomes a card. */
  release(entry) {
    if (!entry.held || !this.has(entry)) return;
    entry.held = false;
    this.life.clearTimeout(entry.hold);
    this.onOpen(entry.found);
  }

  /** Look once, act on it, and look again later. Never rejects; two looks of one request never overlap. */
  async look(entry) {
    if (entry.looking) return;
    entry.looking = true;
    this.life.clearTimeout(entry.next);
    const { id, request } = entry.found;
    const seen = await this.evidence.look(id, request).catch(() => ({}));
    entry.looking = false;
    if (!this.has(entry)) this.evidence.forget(id);
    else if (seen.by && this.onDecided(entry.found, seen) !== false) this.remove(id);
    else if (seen.blind) {
      this.release(entry);
      this.remove(id);
    } else this.again(entry);
  }

  /** Arm the next look of a request. */
  again(entry) {
    this.life.clearTimeout(entry.next);
    const wait = entry.held ? HOLD_STEP_MS : WATCH_MS;
    entry.next = this.life.setTimeout(() => this.look(entry), entry.nudged ? NUDGE_MS : wait);
    entry.nudged = false;
  }

  /** The requests of a session that are held now. O(requests). */
  heldOf(sessionId) {
    if (typeof sessionId !== 'string') return [];
    const wanted = sessionId.toLowerCase();
    return [...this.requests.values()].filter((entry) => entry.held && entry.found.request.sessionId === wanted).map((entry) => entry.found);
  }

  /** A tool of the session ended: look at request `id` soon. False when its file cannot tell how the request ends. */
  nudge(id) {
    const entry = this.requests.get(id);
    if (!entry || !this.evidence.knows(id)) return false;
    entry.nudged = true;
    if (!entry.looking) this.again(entry);
    return true;
  }

  /** The request is over: its hook ended, or it was decided. */
  remove(id) {
    const entry = this.requests.get(id);
    if (!entry) return;
    this.requests.delete(id);
    this.life.clearTimeout(entry.hold);
    this.life.clearTimeout(entry.next);
    if (!entry.looking) this.evidence.forget(id);
  }

  dispose() {
    for (const id of [...this.requests.keys()]) this.remove(id);
  }
}

module.exports = { RequestGate, HOLD_MS, HOLD_STEP_MS, WATCH_MS, NUDGE_MS };
