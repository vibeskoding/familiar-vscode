'use strict';
// Which messages sent from the panel a session's transcript holds (no `vscode` import). THE ONE RULE, for every list that shows a message before the
// CLI has recorded it (the waiting bubbles, the rows above the box, what an earlier page or window left): a sent message is taken by exactly one record,
// and a record keeps the messages it took for good. Both readers of the transcript (the poll of the file's end, the page's list) hand their records to the
// same ledger (`Deliveries`, one per session), so they cannot disagree, and whoever draws a record asks what it holds (`heldBy`).
//
// Only a record written after the send can hold the message, and "after" is the place in the file, not the record's own stamp: the CLI stamps a message
// when Enter is pressed but writes it when it takes it (after the UserPromptSubmit hooks, or at the next tool call of a running turn: seconds to minutes
// later, CLI 2.1.357, 2026-12-30). What stands in the file so far tells the time of a place: the newest stamp of the inputs and queue entries up to it.
// Among the records after the send the text decides, the oldest message first (one that was called Not sent last), so two equal messages are taken by two records.
const probes = require('./input-probe');

/** Records whose messages are remembered, per session (the oldest are forgotten first; an old record is before every later send anyway). */
const RECORDS_KEPT = 1000;
/** An unfinished picture token or mention line at the end of a text that was cut. */
const CUT_END = /(?:\[[^\]\n]*|\n\s*@[^\n]*)$/;

/** The token of a picture in a sent message. */
const PICTURE = /\[Image #\d+\]/;

/** The command a typed text is (`/name args`, `!cmd`), in the form a command record gives it; '' for a message that is not a command. */
function commandKey(text) {
  const key = probes.matchKey(text);
  return /^[/!]/.test(key) ? key.replace(/^!\s+/, '!') : '';
}

/** The lines of a text that say something, each folded as matchKey does, between line feeds: a message stands in a joined one as a run of whole lines. O(length). */
const linesOf = (text) => `\n${String(text).split('\n').map(probes.matchKey).filter(Boolean).join('\n')}\n`;

/** Letters and digits only: what is left the same when the CLI changed the marks or the spaces of a text. O(length). */
const lettersOf = (text) => text.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * What a transcript record says about sent messages, or undefined: `{ id, kind, says, text, cut }`. `kind` is `prompt` (typed by someone; `says` is '' for a
 * picture alone), `command`, or `back`: the queue entry the CLI writes when a waiting message is put back into its input box (`popAll`), so that no
 * record of it will follow. O(length).
 */
function fromRecord(record) {
  if (record && record.type === 'queue-operation' && record.operation === 'popAll' && typeof record.content === 'string') {
    const says = probes.matchKey(record.content);
    return { id: `back|${record.timestamp}|${says}`, kind: 'back', says, text: record.content, cut: false };
  }
  const kind = probes.inputKind(record);
  if (kind !== 'prompt' && kind !== 'command') return undefined;
  const cut = record.oversize === true;
  const text = kind === 'command' ? '' : probes.userText(record).replace(cut ? CUT_END : '', '');
  const says = kind === 'command' ? probes.commandSays(record) : probes.matchKey(text);
  return { id: record.uuid || `${record.timestamp}|${says}`, kind, says, text, cut };
}

/** Reads records in file order and gives each source `at`, the time of its place in the file; a file can be handed over in batches. */
class FileOrder {
  constructor() {
    this.at = 0;
    this.putBack = new Map();
  }

  /** The sources of the next `records`. O(length). */
  sources(records) {
    const found = [];
    for (const record of records) {
      const source = fromRecord(record);
      if (!source && !(record && record.type === 'queue-operation')) continue;
      this.at = Math.max(this.at, Date.parse(record.timestamp) || 0);
      if (source) found.push({ ...source, id: source.kind === 'back' ? this.numbered(source.id) : source.id, at: this.at });
    }
    return found;
  }

  /** Two equal messages put back at once leave two entries that differ in nothing: the second gets a number. */
  numbered(id) {
    const n = (this.putBack.get(id) || 0) + 1;
    this.putBack.set(id, n);
    return n > 1 ? `${id}|${n}` : id;
  }
}

/** The sources of `records`, in file order. */
const sourcesOf = (records) => new FileOrder().sources(records);

/**
 * The source of one input of a list that knows the place of its records: `{ id, at, record }` (transcript-session.js `inputsOf`). A record that was not read
 * (too large) says nothing: it is a message with pictures.
 */
function sourceAt({ id, at, record }) {
  const source = record ? fromRecord(record) : { kind: 'prompt', says: '', text: '', cut: true };
  return source && { ...source, id: (record && record.uuid) || id || source.id, at: Math.max(at, (record && Date.parse(record.timestamp)) || 0) };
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
    if (!(Date.parse(record && record.timestamp) >= sentAt)) continue;
    const source = fromRecord(record);
    if (source && source.kind === 'command' && source.says === key) return 'record';
    if (queuedAs.has(probes.queuedText(record))) fate = 'queued';
  }
  return fate;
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
    return source ? source.kind === (command ? 'command' : 'prompt') && source.says === key : probes.queuedText(record) === key;
  });
}

/** True when `records` hold the CLI's own queue entry for `text`, written at or after `since`: it has the message and will take it later. O(records). */
function isQueued(records, text, since) {
  const key = probes.matchKey(text);
  return records.some((record) => Date.parse(record && record.timestamp) >= since && probes.queuedText(record) === key);
}

/**
 * The messages of `left` (in the order they were sent) that `source` says, taken out of it. A prompt can hold several: the CLI may join what waited.
 * `before` is what the CLI may have put back into its box ahead of it, where the next message can be typed right behind it.
 */
function take(left, source, before) {
  const pick = (test) => {
    const at = left.findIndex(test);
    return at < 0 ? [] : left.splice(at, 1);
  };
  const { kind, says, cut } = source;
  if (kind === 'command') return pick((w) => w.command !== '' && w.command === says);
  // A record too large to read may say anything but a command; a picture alone is the oldest message that was one, else the oldest that carries one.
  if (!says) {
    const alone = pick(cut ? (w) => !w.command : (w) => !w.key);
    return alone.length ? alone : pick((w) => PICTURE.test(w.text));
  }
  const same = pick((w) => w.key === says);
  if (same.length || kind === 'back') return same;
  const begun = cut ? pick((w) => w.key.startsWith(says)) : [];
  if (begun.length) return begun;
  const joined = joinedIn(left, linesOf(source.text));
  if (joined.length) return joined;
  const alone = runOf(left, lettersOf(says));
  if (alone.length || !before || !says.startsWith(before)) return alone;
  // Somebody who goes on from the earlier words types a space; what was glued to them has none.
  const behind = says.slice(before.length);
  return /^\s/.test(behind) ? [] : runOf(left, lettersOf(behind));
}

/** The messages of `left` that, one right behind the other, are all of `letters`, taken out of it; else none. O(left^2 * length); `left` is a few. */
function runOf(left, letters) {
  const found = [];
  let at = 0;
  const next = () => left.find((w) => !w.command && w.letters() && !found.includes(w) && letters.startsWith(w.letters(), at));
  for (let w = next(); w; w = next()) {
    found.push(w);
    at += w.letters().length;
  }
  if (at !== letters.length) return [];
  for (const w of found) left.splice(left.indexOf(w), 1);
  return found;
}

/** The messages of `left` that stand in `lines` as runs of whole lines, no line in two of them, taken out of it. O(left * (length + left^2)); `left` is a few. */
function joinedIn(left, lines) {
  const found = [];
  const runs = [];
  for (const w of [...left]) {
    if (!w.key) continue;
    // The line feed that ends one message begins the next.
    const length = w.lines.length - 1;
    let at = lines.indexOf(w.lines);
    for (let used; at >= 0 && (used = runs.find((run) => at < run.end && run.at < at + length));) at = lines.indexOf(w.lines, used.end);
    if (at < 0) continue;
    runs.push({ at, end: at + length });
    found.push(...left.splice(left.indexOf(w), 1));
  }
  return found;
}

/**
 * What may have stood in the CLI's box when `source` was typed, by the source `last` ahead of it: a prompt that was stopped before its first word, or
 * messages taken out of the queue, go back there. A reader can start again further up, so `last` may be a later one: it says nothing. O(1).
 */
const putBack = (last, source) => (last && source && last.kind !== 'command' && last.id !== source.id && last.at <= source.at ? last.says : '');

/** The sent messages of one session and the records that took them. */
class Deliveries {
  constructor() {
    /** The messages no record has taken, in the order they were sent. */
    this.waiting = [];
    /** Record id -> the ids of the messages it took, and the other way round. */
    this.records = new Map();
    this.taken = new Map();
    /** The newest source a reader has shown so far. */
    this.newest = undefined;
    /** When the last sent of the messages that were taken was sent. A command does not count: the CLI runs some ahead of its queue. */
    this.takenUpTo = 0;
  }

  /**
   * A message is on its way (`sentAt`: before its first key), or was and is `lost`: called Not sent, though its record may still come. One that a record took
   * stays taken; one that waits keeps its first time. O(waiting + length).
   */
  add({ clientId, text, sentAt, lost = false }) {
    if (this.taken.has(clientId)) return;
    const before = this.waiting.find((w) => w.clientId === clientId);
    this.drop(clientId);
    const key = probes.matchKey(text);
    let letters;
    this.waiting.push({
      clientId, text, sentAt: before ? Math.min(before.sentAt, sentAt) : sentAt, key, lines: linesOf(text), command: commandKey(text), lost,
      letters: () => (letters = letters === undefined ? lettersOf(key) : letters),
    });
    this.waiting.sort((a, b) => a.sentAt - b.sentAt);
  }

  /** No record will come for it, or nobody waits for one: it was never typed, the CLI keeps none, or the user is done with it. */
  drop(clientId) {
    this.waiting = this.waiting.filter((w) => w.clientId !== clientId);
  }

  /** The message was called Not sent: a record is given to it only when no other message says the same. */
  lose(clientId) {
    for (const w of this.waiting) if (w.clientId === clientId) w.lost = true;
  }

  isTaken(clientId) {
    return this.taken.has(clientId);
  }

  isWaiting(clientId) {
    return this.waiting.some((w) => w.clientId === clientId);
  }

  /** True when a message sent after `sentAt` was taken: the CLI takes its queue in order, so one of then is not in it any more. */
  isPassed(sentAt) {
    return sentAt < this.takenUpTo;
  }

  /** The ids of the messages that record `id` took: whoever draws the record takes their bubbles away. */
  heldBy(id) {
    return this.records.get(id) || [];
  }

  /**
   * Give each of `sources` (in file order) the messages it holds. A source seen before keeps what it took. Resolves `{ taken: [{ clientId, record }],
   * back: [clientId] }`, what is new. O(sources * waiting) and the length of the texts; both are few: a source from before the oldest send costs O(1).
   */
  match(sources) {
    const found = { taken: [], back: [] };
    let last = this.newest;
    for (const source of sources) {
      const before = putBack(last, source);
      last = source || last;
      if (!this.newest || (last && last.at >= this.newest.at)) this.newest = last;
      if (!this.waiting.length || !source || !(source.at >= this.waiting[0].sentAt) || this.records.has(source.id)) continue;
      // A lost one is looked at last: most often its keys never arrived, or the CLI put it back into its box, and the user sent the same words again.
      // A command that left the queue is never called Not sent (a second try would run it twice), so it is not looked for among them.
      const after = this.waiting.filter((w) => w.sentAt <= source.at && !(source.kind === 'back' && (w.lost || w.command))).sort((a, b) => a.lost - b.lost);
      const mine = take(after, source, before);
      if (!mine.length) continue;
      this.keep(source.id, mine, source.kind === 'back');
      if (source.kind === 'back') found.back.push(...mine.map((w) => w.clientId));
      else found.taken.push(...mine.map(({ clientId }) => ({ clientId, record: source.id })));
    }
    return found;
  }

  keep(record, mine, back) {
    this.records.set(record, back ? [] : mine.map((w) => w.clientId));
    for (const w of mine) {
      if (back) w.lost = true;
      else {
        this.drop(w.clientId);
        this.taken.set(w.clientId, record);
        if (!w.command) this.takenUpTo = Math.max(this.takenUpTo, w.sentAt);
      }
    }
    if (this.records.size <= RECORDS_KEPT) return;
    const [oldest, ids] = this.records.entries().next().value;
    this.records.delete(oldest);
    for (const id of ids) this.taken.delete(id);
  }
}

module.exports = { Deliveries, FileOrder, sourcesOf, sourceAt, fromRecord, commandKey, commandFate, isQueued, showsCopy };
