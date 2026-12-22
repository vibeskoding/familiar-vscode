'use strict';
// Reads the text of bookmarked replies from the transcripts (FC-BMK-13: no text is stored; it is read when a list opens; no `vscode`
// import). A session whose panel is open is read through that panel's own TranscriptSession; any other session through a short-lived
// one (the same index, read-only), of which at most CACHE_SESSIONS are kept while the pane is open, and none after `dispose`.
// A session with no transcript file is `nosession`; a reply that is not in the transcript, or a transcript that cannot be read, is `gone`
// (FC-BMK-15). Complexity: indexing a transcript is O(its bytes), once per session while it is cached; a read is O(the reply).
const { TranscriptSession, resolveTranscript } = require('./transcript-session');

/** Sessions kept indexed between reads: the one on screen and the one before it. */
const CACHE_SESSIONS = 2;

class BookmarkReader {
  /** `configDir` is the folder of the session files; `live(sessionId)` returns the TranscriptSession of an open panel, or undefined. */
  constructor({ configDir, live = () => undefined }) {
    this.configDir = configDir;
    this.live = live;
    this.cache = new Map();
  }

  /** The TranscriptSession of `sessionId` (live, cached or new, refreshed), or undefined when it has no transcript file. */
  async session(sessionId) {
    const live = this.live(sessionId);
    if (live) return live;
    const cached = this.cache.get(sessionId);
    if (cached) {
      this.cache.delete(sessionId);
      this.cache.set(sessionId, cached);
      await cached.refresh().catch(() => undefined);
      return cached;
    }
    const file = await resolveTranscript(sessionId, { configDir: this.configDir });
    if (!file) return undefined;
    const fresh = new TranscriptSession({ file });
    await fresh.refresh().catch(() => undefined);
    this.cache.set(sessionId, fresh);
    while (this.cache.size > CACHE_SESSIONS) this.cache.delete(this.cache.keys().next().value);
    return fresh;
  }

  /** True when `sessionId` has a transcript file (or an open panel). */
  async exists(sessionId) {
    return Boolean(await this.session(sessionId));
  }

  /** `{ state: 'ok', text }`, `{ state: 'gone' }` or `{ state: 'nosession' }` for the bookmark `b`. Never rejects. */
  async read(b) {
    try {
      const session = await this.session(b.session);
      if (!session) return { state: 'nosession' };
      const at = session.index.entryOfUuid(b.id);
      const text = at >= 0 ? await session.textOf(at) : undefined;
      return typeof text === 'string' ? { state: 'ok', text } : { state: 'gone' };
    } catch {
      return { state: 'gone' };
    }
  }

  /**
   * Read `bookmarks` one session at a time (so only one extra index is ever being built) and call `onBatch(results)` after each
   * session, `results` being `[{ bookmark, read }]`. Stops when `isCurrent()` turns false. O(bytes of the sessions read).
   */
  async readAll(bookmarks, onBatch, isCurrent = () => true) {
    const bySession = new Map();
    for (const b of bookmarks) {
      if (!bySession.has(b.session)) bySession.set(b.session, []);
      bySession.get(b.session).push(b);
    }
    for (const group of bySession.values()) {
      if (!isCurrent()) return;
      const results = [];
      for (const bookmark of group) results.push({ bookmark, read: await this.read(bookmark) });
      if (!isCurrent()) return;
      onBatch(results);
    }
  }

  /** Forget the short-lived sessions (the pane closed or its panel went away). */
  dispose() {
    this.cache.clear();
  }
}

module.exports = { BookmarkReader, CACHE_SESSIONS };
