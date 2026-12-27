'use strict';
// The host's side of the copies of chats that clients keep (docs/chat-panel/local-first.md): the name of each chat's copy, which copies belong to
// a session that is gone, and Clear Saved Chats. The copies themselves lie in the webview's storage on the machine the window is drawn on; the
// host never reads them, it only says which may stay.
const fs = require('fs');
const os = require('os');
const path = require('path');
const ids = require('../core/ids');
const panelProtocol = require('../core/panel-protocol');
const { chatKey } = require('../core/chat-wire');
const { listTrash } = require('../core/trash');
const { NOOP } = require('./lifecycle');

/** When Clear was last pressed (ms). Global state lies on the client, as the copies do, so the time counts for exactly them. */
const CLEARED_KEY = 'familiar.copies.cleared';
const TRANSCRIPT = /^([0-9a-f-]{36})\.jsonl$/i;

/** The ids of every session under `configDir`: its projects folders, and the trash, from which one can come back. Rejects when the folder cannot be read. O(files). */
async function sessionIds(configDir) {
  const base = path.join(configDir, 'projects');
  const found = new Set((await listTrash({ configDir })).map((entry) => entry.sessionId));
  for (const dir of await fs.promises.readdir(base, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    for (const name of await fs.promises.readdir(path.join(base, dir.name))) {
      const match = TRANSCRIPT.exec(name);
      if (match && ids.isSessionId(match[1])) found.add(match[1]);
    }
  }
  return found;
}

const draftOf = ({ sessionId, draftId }, draftKey) => (sessionId ? draftKey : draftId && `draft:${draftId}`);

class ClientCopies {
  /** `form`: the version whose page draws the copies; another one starts without. `post(entry, message)` of the container. */
  constructor({ configDir, memento, form, post, origin = [os.hostname(), os.userInfo().username, configDir] }) {
    this.configDir = configDir;
    this.memento = memento;
    this.form = form;
    this.post = post;
    this.origin = origin;
  }

  register(router) {
    return router.on('copies.check', (entry, msg) => this.check(entry, msg.keys).catch(NOOP));
  }

  /** The name of the copy of `sessionId`, or undefined for a new session that has no id yet. O(1). */
  keyOf(sessionId) {
    return sessionId ? chatKey(this.origin, sessionId) : undefined;
  }

  /** The names a tab's messages are filed under: its session, and the draft it was before that had an id (`draftKey`). */
  namesOf({ state, draftKey }) {
    return [this.keyOf(state.sessionId), draftOf(state, draftKey)].filter(Boolean);
  }

  /** What the page of a tab needs to open its copy before the host has said a word (client-store.js). */
  pageFacts(state, draftKey) {
    const draft = draftOf(state, draftKey);
    return { chat: this.keyOf(state.sessionId), ...(draft ? { draft } : {}), form: this.form, since: (this.memento && this.memento.get(CLEARED_KEY)) || 0 };
  }

  /** The client asks which of its copies are of sessions that are gone. A folder that cannot be read whole answers nothing: no copy goes on a guess. O(sessions). */
  async check(entry, keys) {
    const here = new Set([...await sessionIds(this.configDir)].map((id) => this.keyOf(id)));
    const gone = keys.filter((key) => !here.has(key));
    if (gone.length) this.post(entry, panelProtocol.message('copies.drop', { keys: gone }));
  }

  /** Clear Saved Chats: every open page clears the client's storage now, and any page that starts later takes nothing from before. */
  async clear(entries) {
    if (this.memento) await this.memento.update(CLEARED_KEY, Date.now());
    for (const entry of entries) this.post(entry, panelProtocol.message('copies.drop', { keys: [], all: true }));
  }
}

module.exports = { ClientCopies, sessionIds, CLEARED_KEY };
