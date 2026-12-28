'use strict';
// Transcript search: the query box, the debounce, the index prebuild and the results view.
const vscode = require('vscode');
const { model, search, sources, text } = require('../core');

const SEARCH_DEBOUNCE_MS = 250;
const INDEX_DELAY_MS = 20000;

/**
 * `deps`: life, data, provider (SearchProvider), view (the Search tree view), index (SearchIndex), setContext(key, value),
 * ensureProjects(), anyVisible(), and optionally indexDelayMs (wait before the prebuild starts).
 */
class Searching {
  constructor(deps) {
    this.deps = deps;
    this.query = '';
    this.seq = 0;
    this.indexStarted = false;
    this.indexTimer = undefined;
    this.closeBox = () => undefined;
  }

  /**
   * Every session the views know (projects, agent view, chat panels), once per conversation, with its transcript file.
   * O(P + S) time and space; P = saved sessions of the open folders, S = agent-view rows.
   */
  searchable() {
    const { data } = this.deps;
    const byId = new Map();
    for (const p of data.projects) byId.set(p.sessionId, { ...p });
    for (const s of data.sessions) {
      if (!s.sessionId || s.empty) continue;
      const known = byId.get(s.sessionId) || {};
      byId.set(s.sessionId, { ...known, ...s, title: known.title });
    }
    return [...byId.values()].filter((s) => s.cwd).map((s) => ({ session: s, file: s.file || sources.transcriptOf(s.sessionId, s.cwd) }));
  }

  /** Cancel the search that is running now (a newer keystroke makes its answer stale). */
  invalidate() {
    this.seq += 1;
  }

  /** Search `query`; an empty query clears the results. A newer call or a dispose cancels this one between files. */
  async run(query) {
    const { life, provider, view, setContext } = this.deps;
    const seq = ++this.seq;
    this.query = query;
    const active = Boolean(query.trim());
    await setContext('familiar.searching', active);
    if (!active) {
      view.message = undefined;
      provider.results = [];
      provider.changed();
      return;
    }
    await this.deps.ensureProjects();
    const list = this.searchable();
    const cancelled = () => life.disposed || seq !== this.seq;
    try {
      await this.gatherAndMatch(query, list, cancelled);
    } catch (e) {
      // The progress text must not outlive a failed search; a newer search owns it already.
      if (!cancelled()) view.message = undefined;
      throw e;
    }
  }

  /** `run` from a timer or a button: nobody awaits it, so a failure ends the search quietly instead of reaching the host as an unhandled rejection. */
  runQuietly(query) {
    return this.run(query).catch(() => undefined);
  }

  /** The gather, the match and the results of `run` for `list`; returns without a trace when `cancelled()` turns true. */
  async gatherAndMatch(query, list, cancelled) {
    const { provider, view, index } = this.deps;
    // One pass: at most 16 files at once, the files already indexed first, no separate build pass (index.gather); then the
    // match in chunks with a turn of the event loop between them. Neither step holds it for long.
    const found = await index.gather(list.map((x) => x.file), {
      isCancelled: cancelled,
      onProgress: (done, total) => { if (!cancelled() && done < total) view.message = `Indexing transcripts ${done} / ${total}…`; },
    });
    if (cancelled()) return;
    view.message = undefined;
    const entries = list.map(({ session }, i) => ({ key: model.keyOf(session), title: model.labelOf(session), session, messages: found[i] }));
    const byKey = new Map(entries.map((e) => [e.key, e.session]));
    const matched = await search.searchEntriesChunked(entries, query, { isCancelled: cancelled });
    if (!matched || cancelled()) return;
    provider.results = matched.map((r) => ({ session: byKey.get(r.key), hits: r.hits, count: r.count }));
    // An empty tree says nothing, and the other sections are hidden while a search is on.
    view.message = provider.results.length ? undefined : `No session matches "${text.cleanDisplay(query)}".`;
    const count = provider.results.length;
    view.description = `"${query.trim()}" · ${count} session${count === 1 ? '' : 's'}`;
    provider.changed();
  }

  /**
   * Build the transcript index once in the background, so the first search is instant. It stops when no Familiar view
   * is visible and starts again the next time the project scan finishes while one is.
   */
  prebuild() {
    const { life, index, anyVisible, indexDelayMs = INDEX_DELAY_MS } = this.deps;
    if (this.indexStarted || this.indexTimer) return;
    this.indexTimer = life.setTimeout(() => {
      this.indexTimer = undefined;
      if (!anyVisible()) return;
      this.indexStarted = true;
      const stopped = () => life.disposed || !anyVisible();
      index.build(this.searchable(), undefined, stopped)
        .then(() => { if (stopped()) this.indexStarted = false; })
        .catch(() => { this.indexStarted = false; });
    }, indexDelayMs);
  }

  /** The input box of Search Sessions…; every listener and timer is released when it hides or the extension stops. */
  openBox() {
    const { life } = this.deps;
    this.closeBox();
    const box = vscode.window.createInputBox();
    box.title = 'Search sessions';
    box.placeholder = 'Words from a title, your prompts or Claude\'s replies';
    box.value = this.query;
    let timer;
    const listeners = [
      box.onDidChangeValue((v) => {
        this.invalidate();
        life.clearTimeout(timer);
        timer = life.setTimeout(() => this.runQuietly(v), SEARCH_DEBOUNCE_MS);
      }),
      box.onDidAccept(() => { life.clearTimeout(timer); this.runQuietly(box.value); box.hide(); }),
      box.onDidHide(() => this.closeBox()),
    ];
    let closed = false;
    this.closeBox = () => {
      if (closed) return;
      closed = true;
      life.clearTimeout(timer);
      listeners.forEach((l) => l.dispose());
      box.dispose();
      this.closeBox = () => undefined;
    };
    box.show();
  }
}

module.exports = { Searching };
