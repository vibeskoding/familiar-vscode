'use strict';
// The one check of a folder that another window names in the shared window registry (no `vscode` import). The registry is a file any local
// process of the user can write, so the folder is believed only as a plain local absolute path. windows.js uses it when it reads a heartbeat,
// notice-owner.js `safeFolder` before it opens one; one rule, so the two never disagree on what a folder may hold.
const path = require('path');
const { hasUnsafe, isNetworkPath, isAbsolute } = require('./path-scan');

/** The longest folder a heartbeat may name; anything longer is not believed. */
const MAX_FOLDER_CHARS = 1024;
/** C0 and C1 controls, DEL and the two Unicode line separators. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/**
 * `folder` normalised when it is a plain local absolute path, else undefined: a non-empty string of at most MAX_FOLDER_CHARS, no control
 * or line-separator character, no network share or device path, no unsafe character (path-scan.js), and already in normal form (a trailing
 * separator aside). O(length of the folder).
 */
function plainLocalFolder(folder) {
  if (typeof folder !== 'string' || !folder || folder.length > MAX_FOLDER_CHARS || CONTROL.test(folder)) return undefined;
  if (isNetworkPath(folder) || !isAbsolute(folder) || hasUnsafe(folder)) return undefined;
  const clean = path.normalize(folder);
  return clean === folder || `${clean}${path.sep}` === folder ? clean : undefined;
}

module.exports = { plainLocalFolder, MAX_FOLDER_CHARS };
