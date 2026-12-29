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

/**
 * What the CLI did with command `text`, written at `sentAt` while a turn ran, as its transcript `records` tell it: `record` (it ran the command and
 * wrote the command's own record), `queued` (its queue entry: the command runs when the turn ends), or undefined (neither, yet). A command the CLI
 * runs at once in the middle of a turn (/rename, /color and the like) leaves neither: /rename wrote only a `custom-title` record, which has no
 * time stamp, and a meta reminder at the end of the turn (CLI 2.1.357, 2026-12-25). A shell input (`!cmd`) may be queued with or without its `!`.
 * O(records).
 */
function commandFate(records, text, sentAt) {
  const key = commandKey(text);
  if (!key) return undefined;
  const queuedAs = new Set([key, key.replace(/^!/, '')]);
  let fate;
  for (const record of records) {
    if (!(Date.parse(record && record.timestamp) >= sentAt - EARLY_STAMP_MS)) continue;
    const source = fromRecord(record);
    if (source && source.command && source.says === key) return 'record';
    if (queuedAs.has(probes.queuedText(record))) fate = 'queued';
  }
  return fate;
}

/**
 * The items of `left` (`[{ id, text, sentAt }]`) that `record` holds, taken out of it: a prompt that says their text (one record can hold several:
 * the CLI joins queued messages), or the CLI's own record of a command as typed. Only a record stamped at or after an item's send counts. For the
 * scan of a whole transcript after a reload, where no oldest-left fallback may apply. O(left).
 */
function heldBy(record, left) {
  const source = fromRecord(record);
  const found = [];
  if (!source || !source.says) return found;
  for (let at = left.length - 1; at >= 0; at -= 1) {
    const item = left[at];
    const command = commandKey(item.text);
    const hit = source.command ? command === source.says : !command && probes.matchKey(item.text) && source.says.includes(probes.matchKey(item.text));
    if (hit && source.at >= item.sentAt) found.push(...left.splice(at, 1));
  }
  return found;
}

/**
 * True when `records` hold `text` itself, typed at or after `since`: a prompt or a command that says exactly that, or the CLI's queue entry for it. For a
 * message that is about to be typed again, where "holds the words" would drop a message nobody typed. O(records).
 */
function showsCopy(records, text, since) {
  const command = commandKey(text);
  const key = command || probes.matchKey(text);
  if (!key) return false;
  return records.some((record) => {
    if (!(Date.parse(record && record.timestamp) >= since)) return false;
    const source = fromRecord(record);
    return source ? source.command === Boolean(command) && source.says === key : probes.queuedText(record) === key;
  });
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

module.exports = { Claims, fromRecord, fromItem, commandKey, commandFate, heldBy, showsCopy, EARLY_STAMP_MS };
