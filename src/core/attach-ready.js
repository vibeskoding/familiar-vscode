'use strict';
// A readiness signal for a new `claude attach` (no `vscode` import), so the input channel does not have to wait a fixed time before its first byte.
// The attach client writes one small file into `<config folder>/daemon/attach-journal/` when it starts. Measured 2026-12-22 (CLI 2.1.348, Linux, pty
// harness, 60 trials): the file appears at the client's first output (median 46 to 64 ms after the process starts, 50 to 76 ms to the first frame), and a
// paste written 25 ms or 60 ms after it was delivered 20 of 20 times, 0 ms after it 17 of 20. The file is the CLI's own and undocumented, so this is only
// an accelerator: no folder, no new file or a failed watch means no signal (`undefined` or a promise that never resolves), and the channel then settles
// for its full fixed time as before. A file from another client that attached at the same moment is a false signal; a paste lost that way is caught by the
// confirmation and written once more (input-channel.js).
const fs = require('fs');
const path = require('path');

const JOURNAL_DIR = ['daemon', 'attach-journal'];
/** After the file appears the client gets this long to start reading its input (measured: 25 ms was enough 20 of 20 times). */
const MARGIN_MS = 40;
/** The watch ends by itself after this long if nothing appeared: a terminal waits at most the channel's own settle (400 ms) for it. */
const GIVE_UP_MS = 1000;

/**
 * Start watching for the journal file of an attach that is about to be created. Resolves `{ ready, dispose }` where `ready` is a promise that resolves
 * MARGIN_MS after a new file appeared (and never rejects), or `undefined` when the folder cannot be watched. Call it before the terminal is created, so
 * a file written at once is not missed. `dispose` closes the watcher and the timers. Time O(files in the folder) per event; the folder holds one small
 * file per attach.
 */
async function watchAttachReady(configDir, { watch = fs.watch, readdir = fs.promises.readdir, marginMs = MARGIN_MS, giveUpMs = GIVE_UP_MS, timers = { set: setTimeout, clear: clearTimeout } } = {}) {
  const dir = path.join(configDir, ...JOURNAL_DIR);
  let known;
  try {
    known = new Set(await readdir(dir));
  } catch {
    return undefined;
  }
  let watcher;
  let margin;
  let giveUp;
  let done = false;
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });
  const dispose = () => {
    done = true;
    if (margin !== undefined) timers.clear(margin);
    if (giveUp !== undefined) timers.clear(giveUp);
    margin = undefined;
    giveUp = undefined;
    try {
      if (watcher) watcher.close();
    } catch {
      // Already closed.
    }
    watcher = undefined;
  };
  const look = async () => {
    if (done || margin !== undefined) return;
    let names;
    try {
      names = await readdir(dir);
    } catch {
      return;
    }
    if (done || margin !== undefined || !names.some((name) => !known.has(name))) return;
    margin = timers.set(() => {
      resolveReady();
      dispose();
    }, marginMs);
  };
  try {
    watcher = watch(dir, { persistent: false }, () => { look().catch(() => undefined); });
    watcher.on('error', dispose);
  } catch {
    return undefined;
  }
  giveUp = timers.set(dispose, giveUpMs);
  if (giveUp && giveUp.unref) giveUp.unref();
  look().catch(() => undefined);
  return { ready, dispose };
}

module.exports = { watchAttachReady, JOURNAL_DIR, MARGIN_MS, GIVE_UP_MS };
