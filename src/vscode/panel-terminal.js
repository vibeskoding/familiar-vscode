'use strict';
// R4 of plan E5b (B6d): a read-only card for a prompt that waits in a session Familiar cannot answer (an external terminal, the vendor's panel).
// The card shows the full request, read from the session's transcript, and one line saying where it waits. It has no button and no key: nothing is
// ever written into the session from here. It is drawn only when the CLI's own session file says the session waits (src/core/terminal-waiting.js)
// and the transcript has exactly one unresolved call of the matching kind; it never exists next to a hook card or a key-route card of the same
// session; it is retired as soon as the file stops saying "waiting" or the call changed. No `vscode` import: the caller injects the readers.
// Complexity: one directory listing and the stats of the session files, plus one transcript tail read, per refresh of a tab with a card open
// or a waiting file; none when no file says the session waits.
const card = require('../core/card-model');
const { openCalls, hasResult } = require('../core/pending-call');
const waitingRequest = require('../core/waiting-request');

const SOURCE = 'terminal';

class TerminalCards {
  /**
   * `files.waitingOf(sessionId)` (see SessionFiles), `records(sessionId)` resolves the parsed transcript tail, `push(rec, item)` posts a card to the
   * page, `foldersOf(rec, request)` gives the folders for the risk hints. `held(rec)` gives the fingerprints of the calls whose hook request is held (request-gate.js): they are not drawn from here.
   */
  constructor({ files, records, push, foldersOf, open, held = () => new Set(), now = Date.now }) {
    this.held = held;
    this.files = files;
    this.open = open || {
      list: async (sessionId) => ({ calls: openCalls(await records(sessionId)), complete: true }),
      answered: async (sessionId, callId) => hasResult(await records(sessionId), callId),
    };
    this.push = push;
    this.foldersOf = foldersOf;
    this.now = now;
    this.seq = 0;
  }

  openOf(rec) {
    return rec.store.pending().filter((item) => item.source === SOURCE);
  }

  /**
   * The views redrew (`rows` are the session's listing rows, when known): draw the card when the session waits and nothing else explains it, keep it while it still does, retire it when it does not.
   * Resolves when done; never rejects (every failure leaves the cards as they are).
   */
  async consider(rec, rows) {
    try {
      const sessionId = rec.sessionId || rec.entry.state.sessionId;
      if (!sessionId || rec.disposed || rec.consideringTerminal) return;
      rec.consideringTerminal = true;
      try {
        await this.look(rec, sessionId, rows);
      } finally {
        rec.consideringTerminal = false;
      }
    } catch {
      // A failed read changes nothing: the card stays as it is until the next look.
    }
  }

  async look(rec, sessionId, rows) {
    const open = this.openOf(rec);
    // A background job is Familiar's own: the key route (panel-waiting.js) answers it, so no read-only card.
    if ((Array.isArray(rows) ? rows : []).some((r) => r && r.kind === 'background')) return;
    // A prompt that a hook card or a key-route card explains is answered there.
    if (rec.store.pending().some((item) => item.source !== SOURCE)) {
      for (const item of open) await this.retire(rec, item);
      return;
    }
    const found = await this.files.waitingOf(sessionId);
    if (!found) {
      for (const item of open) await this.retire(rec, item);
      return;
    }
    const started = (Array.isArray(rows) ? rows : []).find((r) => r && r.startedAt);
    const { calls, complete } = await this.open.list(sessionId, { since: started ? started.startedAt : 0 });
    const picked = waitingRequest.pick({ situation: found.situation, calls, complete });
    const signature = JSON.stringify([picked.call && picked.call.id, calls.map((c) => [c.id, c.fingerprint])]);
    for (const item of open.filter((c) => c.signature !== signature)) {
      // The same request is drawn again below (only what else is open changed): no row for a request that is still open.
      const replaced = picked.call && item.callId === picked.call.id && rec.store.move(item.id, 'dropped');
      if (replaced) this.push(rec, replaced);
      else await this.retire(rec, item);
    }
    if (rec.disposed || rec.store.pending().length) return;
    const { call } = picked;
    const held = this.held(rec);
    if ((call ? [call] : calls).some((c) => held.has(c.fingerprint))) return;
    const id = `${BigInt(this.now()) * 1000000n}-${++this.seq}`;
    let item;
    if (call) {
      const request = { sessionId, cwd: rec.entry.state.cwd, toolName: call.name, toolInput: call.input };
      item = Object.assign(card.build({ id, request, folders: this.foldersOf(rec, request) }), { dialog: call.kind, callId: call.id, fingerprint: call.fingerprint, agent: call.agent });
    } else item = card.notice({ id, sessionId, calls });
    Object.assign(item, { source: SOURCE, signature, keys: [], state: 'pending' });
    rec.store.add(item);
    this.push(rec, item);
  }

  /** The prompt of an open card is gone: `gone` when its call has a result in the transcript, else `stale`. A failed read counts as stale. */
  async retire(rec, item) {
    if (!card.PENDING_STATES.includes(item.state)) return;
    let done = false;
    try {
      done = Boolean(item.callId) && await this.open.answered(item.sessionId, item.callId);
    } catch {
      done = false;
    }
    const moved = rec.store.close(item.id, done ? 'gone' : 'stale');
    if (moved) this.push(rec, moved);
  }
}

module.exports = { TerminalCards, SOURCE };
