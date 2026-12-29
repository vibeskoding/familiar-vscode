'use strict';
// Requests another window left in pending.json. The file is writable by any local process, so a request only ever
// does something harmless: open a listed session of a folder open here, raise an existing chat tab, start a chat, or show the Familiar
// tab this window already has of a session (`reveal`, asked by the window that told the user the session needs input).
const { ids, model } = require('../core');

/**
 * Act on one validated request. `deps`: trusted() -> boolean, folders() -> open folder paths, knownSession(id) ->
 * session of the current listing or undefined, chatTabs(), focusTab(tab), openNewChat(), open(session), reveal(sessionId) (shows an open tab only).
 * Nothing here can stop, delete or kill anything.
 */
async function handleRequest(p, deps) {
  if (p.action === 'new') {
    if (deps.trusted()) await deps.openNewChat();
  } else if (p.action === 'focus') {
    // A title is all the request and a tab share: with two chats of one title neither is known to be the one meant.
    const tabs = typeof p.name === 'string' ? deps.chatTabs().filter((t) => t.label === p.name) : [];
    if (tabs.length === 1) await deps.focusTab(tabs[0]);
  } else if (p.action === 'open') {
    await openListed(p, deps);
  } else if (p.action === 'reveal' && ids.isSessionId(p.sessionId) && deps.reveal) {
    await deps.reveal(p.sessionId);
  }
}

/** `open` acts only on a session the current listing shows, whose folder is open in this window. */
async function openListed(p, deps) {
  if (!ids.isSessionId(p.sessionId)) return;
  const s = await deps.knownSession(p.sessionId);
  if (s && model.canOpenInPanel(s, deps.folders())) await deps.open(s);
}

module.exports = { handleRequest };
