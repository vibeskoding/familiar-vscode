'use strict';
// The address of a session row (`TreeItem.resourceUri`). VS Code puts it in the data of a drag, so another window can open the session
// dropped there (session-editor.js).
const vscode = require('vscode');

const SCHEME = 'familiar-session';

/** The URI every row of session `sessionId` carries; undefined for a row without a session id. O(1). */
const uriOf = (sessionId) => (sessionId ? vscode.Uri.from({ scheme: SCHEME, path: `/${sessionId}` }) : undefined);

/** The session id in the URI of a row; undefined for any other URI. O(1). */
const sessionIdOf = (uri) => (uri.scheme === SCHEME ? uri.path.slice(1) : undefined);

module.exports = { SCHEME, uriOf, sessionIdOf };
