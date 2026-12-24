'use strict';
// Familiar's own attaches of one job end together (no `vscode` import). When a client detaches, the CLI gives the session the size of the
// latest ATTACHED client that is left, not of the latest resized one (measured 2026-12-23, CLI 2.1.348). Were one Familiar attach left when
// another ends, the session could fall back to its old size after the user had resized their own terminal. With none left it falls back to
// the user's terminals alone.
const groups = new Map();

/**
 * Registers an open attach of `jobId`; `end` closes it. Returns `leave()`, to be called once that attach is closed for any reason: it ends
 * the job's other attaches and answers how many there were. A second call, or one from an attach already ended that way, does nothing.
 * An attach whose `stays()` answers true (its terminal is in front of the user, or being written to) is not ended by another's end. O(members of the job).
 */
function join(jobId, end, stays = () => false) {
  const members = groups.get(jobId) || new Set();
  groups.set(jobId, members);
  const member = { end, stays };
  members.add(member);
  return function leave() {
    if (!members.delete(member)) return 0;
    const others = [...members].filter((other) => !other.stays());
    for (const other of others) members.delete(other);
    if (!members.size && groups.get(jobId) === members) groups.delete(jobId);
    for (const other of others) other.end();
    return others.length;
  };
}

module.exports = { join };
