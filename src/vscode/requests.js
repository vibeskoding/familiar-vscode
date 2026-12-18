'use strict';
// Requests another window left in pending.json. The file is writable by any local process, so a request only ever
// does something harmless: open a listed session of a folder open here, raise an existing chat tab, start a chat.
const { ids, model } = require('../core');

/**
 * Act on one validated request. `deps`: trusted() -> boolean, folders() -> open folder paths, knownSession(id) ->
 * session of the current listing or undefined, chatTabs(), focusTab(tab), openNewChat(), open(session).
 * Nothing here can stop, delete or kill anything.
 */
async function handleRequest(p, deps) {
  if (p.action === 'new') {
    if (deps.trusted()) await deps.openNewChat();
  } else if (p.action === 'focus') {
    const tab = typeof p.name === 'string' ? deps.chatTabs().find((t) => t.label === p.name) : undefined;
    if (tab) await deps.focusTab(tab);
  } else if (p.action === 'open') {
    await openListed(p, deps);
  }
}

/** `open` acts only on a session the current listing shows, whose folder is open in this window. */
async function openListed(p, deps) {
  if (!ids.isSessionId(p.sessionId)) return;
  const s = await deps.knownSession(p.sessionId);
  if (s && model.canOpenInPanel(s, deps.folders())) await deps.open(s);
}

module.exports = { handleRequest };
