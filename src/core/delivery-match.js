'use strict';
// Which waiting messages of the panel a session's transcript now holds (no `vscode` import). Both readers of the transcript use this one rule: the
// delivery poll (records of the file's tail) and the page's transcript (the items about to be drawn), so a bubble and its message agree.
const probes = require('./input-probe');

/** How much earlier than the send a record may be stamped and still be that message (the CLI stamps a queued message on its own clock reading). */
const EARLY_STAMP_MS = 2000;
/** Records remembered as already used, per ledger (the oldest are forgotten first). */
const CLAIMS_KEPT = 1000;

/** The command a typed text is (`/name args`, `!cmd`), in the form a command record gives it; '' for a message that is not a command. */
function commandKey(text) {
  const key = probes.matchKey(text);
  return /^[/!]/.test(key) ? key.replace(/^!\s+/, '!') : '';
}

/** A transcript record as a source to match, or undefined when nobody typed it: `{ id, at, command, says, cut }`. */
function fromRecord(record) {
  const kind = probes.inputKind(record);
  if (kind !== 'prompt' && kind !== 'command') return undefined;
  const command = kind === 'command';
  const says = command ? probes.commandSays(record) : probes.matchKey(probes.userText(record));
  const at = Date.parse(record.timestamp);
  return { id: record.uuid || `${record.timestamp}|${says}`, at, command, says, cut: false };
}

/** A drawn transcript item (transcript-items.js) as a source to match, or undefined when it is not a message or command of the user. */
function fromItem(item) {
  let command = false;
  let says;
  if (item.k === 'user') says = probes.matchKey(item.text);
  else if (item.k === 'large' && item.prompt) says = '';
  else if (item.k === 'shell') [command, says] = [true, `!${probes.matchKey(item.command)}`];
  else if (item.k === 'notice' && item.variant === 'command') [command, says] = [true, probes.matchKey(`/${String(item.name).replace(/^\//, '')} ${item.detail || ''}`)];
  else return undefined;
  return { id: item.id || `${item.ts}|${says}`, at: item.ts, command, says, cut: item.cut === true };
}

/** The waiting messages `source` holds, taken out of `left` (oldest first). A prompt may hold several (the CLI joins queued messages). */
function take(left, source) {
  const early = (w) => w.sentAt <= source.at + EARLY_STAMP_MS;
  const keyOf = source.command ? commandKey : probes.matchKey;
  const same = (w) => early(w) && (source.cut ? keyOf(w.text).startsWith(source.says) : keyOf(w.text) === source.says);
  const at = source.says ? left.findIndex(same) : -1;
  if (at >= 0) return left.splice(at, 1);
  if (source.command || !source.says) return [];
  const inside = left.filter((w) => early(w) && probes.matchKey(w.text) && source.says.includes(probes.matchKey(w.text)));
  for (const w of inside) left.splice(left.indexOf(w), 1);
  return inside;
}

class Claims {
  constructor() {
    this.used = new Set();
  }

  /**
   * The messages of `waiting` (`[{ clientId, text, sentAt, failed }]`, oldest first) that `sources` hold. A source is used once. A prompt no
   * message says (picture-only, or edited by the CLI) goes to the oldest one left; a message that is Not sent takes only a picture-only one.
   * O(sources * waiting).
   */
  match(waiting, sources) {
    const left = [...waiting];
    const found = [];
    if (!left.length) return found;
    const since = left[0].sentAt - EARLY_STAMP_MS;
    const unmatched = [];
    for (const source of sources) {
      if (!source || !(source.at >= since) || this.used.has(source.id)) continue;
      this.used.add(source.id);
      const taken = take(left, source);
      found.push(...taken);
      if (!taken.length && !source.command) unmatched.push(source);
    }
    for (const source of unmatched) {
      const at = left.findIndex((w) => w.sentAt <= source.at + EARLY_STAMP_MS && !commandKey(w.text) && (!source.says || !w.failed));
      if (at >= 0) found.push(...left.splice(at, 1));
    }
    for (const id of this.used) {
      if (this.used.size <= CLAIMS_KEPT) break;
      this.used.delete(id);
    }
    return found;
  }
}

module.exports = { Claims, fromRecord, fromItem, commandKey, EARLY_STAMP_MS };
