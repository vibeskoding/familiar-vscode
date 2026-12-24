'use strict';
// The folder a session works in NOW (no `vscode` import). The agent view names the folder the job was started (or `/cd`-moved) in and does not follow a
// `cd` the session does; every record of its transcript carries `cwd`, so the newest one says where it is. Only the end of the file is read: windows from
// the end, growing until a record with a folder is found. Sidechain records (a sub-agent's own folder) do not count. The field is read from the parsed
// record's top level, so a `cwd` inside a tool's input or output is never taken. Complexity: O(bytes read), at most MAX_BYTES, once per transcript growth.
const fs = require('fs');
const ids = require('./ids');

const FIRST_BYTES = 64 * 1024;
const GROWTH = 4;
/** Past this the newest records carry no folder that can be read cheaply: the caller keeps what it had. */
const MAX_BYTES = 16 * 1024 * 1024;

/** The newest `{ cwd, at }` of the complete lines of `text`, or undefined. `at` is the record's time in ms (0 when it has none). O(length). */
function newestIn(text) {
  let end = text.length;
  while (end > 0) {
    const start = text.lastIndexOf('\n', end - 1) + 1;
    const line = text.slice(start, end);
    end = start - 1;
    if (!line.includes('"cwd"')) continue;
    let doc;
    try {
      doc = JSON.parse(line);
    } catch {
      continue;
    }
    if (doc && doc.isSidechain !== true && typeof doc.cwd === 'string' && ids.isAbsolutePath(doc.cwd)) return { cwd: doc.cwd, at: Date.parse(doc.timestamp) || 0 };
  }
  return undefined;
}

/** `{ cwd, at }` of the newest record of the transcript `file` that names a folder; undefined when there is none or the file cannot be read. */
async function currentFolder(file, { open = fs.promises.open } = {}) {
  let handle;
  try {
    handle = await open(file, 'r');
    const { size } = await handle.stat();
    for (let window = FIRST_BYTES; ; window *= GROWTH) {
      const length = Math.min(window, size, MAX_BYTES);
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, size - length);
      const text = buffer.toString('utf8', 0, bytesRead);
      // A window that starts inside a line drops that line: it is not a whole record.
      const found = newestIn(length < size ? text.slice(text.indexOf('\n') + 1 || text.length) : text);
      if (found || length === size || length === MAX_BYTES) return found;
    }
  } catch {
    return undefined;
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}


/** The folder the panel of `entry` shows and works in: the one its transcript last named, else the folder of its job. O(1). */
const folderOf = (entry) => entry.current || entry.state.cwd;

module.exports = { currentFolder, newestIn, folderOf, FIRST_BYTES, MAX_BYTES };
