'use strict';
// The one session-change event of the extension (no `vscode` import). Whatever changes a session publishes here, whether this window did it or
// something outside it (session-watch.js), and every surface that shows sessions subscribes.
//   { type: 'changed' }                                    something about some session changed: read the lists again
//   { type: 'gone', sessionId, reason, purge }             deleted or dismissed (`reason`): close what shows it; `purge` also discards what was held for it
//   { type: 'back', sessionId }                            a dismiss was undone: what it closed comes back
//   { type: 'jobRemoved', jobId }                          Familiar itself removed this job: nothing may read its absence as a dismiss
// Publishing is synchronous, O(subscribers); a subscriber that throws does not keep the others from hearing the event.

const { plural } = require('./text');

const TYPES = Object.freeze({ changed: 'changed', gone: 'gone', back: 'back', jobRemoved: 'jobRemoved' });
const REASONS = Object.freeze({ deleted: 'deleted', dismissed: 'dismissed' });

class SessionEvents {
  constructor({ onError = (e) => console.error('Familiar session event:', e && e.message) } = {}) {
    this.listeners = new Set();
    this.onError = onError;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  publish(event) {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch (e) {
        this.onError(e);
      }
    }
  }

  changed() {
    this.publish({ type: TYPES.changed });
  }

  gone(sessionId, reason, { purge }) {
    if (sessionId) this.publish({ type: TYPES.gone, sessionId, reason, purge });
  }

  back(sessionId) {
    if (sessionId) this.publish({ type: TYPES.back, sessionId });
  }

  jobRemoved(jobId) {
    this.publish({ type: TYPES.jobRemoved, jobId });
  }
}

/** The line every delete and dismiss question carries when `n` messages are still held for the session's chat tab; undefined when none are. */
const queuedLine = (n) => (n > 0 ? `${plural(n, 'queued message')} of its chat tab ${n === 1 ? 'is' : 'are'} discarded.` : undefined);

module.exports = { SessionEvents, TYPES, REASONS, queuedLine };
