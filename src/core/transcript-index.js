'use strict';
// A tolerant, incremental index of one session transcript (a jsonl file), for the chat panel (no `vscode` import).
//
// The file is append-only. `update` reads only the bytes after the committed offset, which always sits just after the last
// line feed seen: a final line without one may still be in the writer's hands, so it is neither indexed nor committed. Each
// complete line is classified from its first HEAD_BYTES bytes by a few regular expressions (no JSON.parse; the spike measured
// about 265 MB/s) and stored as numbers: byte offset, byte length, kind, parent record. A line longer than RENDER_CAP (1 MiB,
// FC-TRN-24) is never held in memory: only its head is kept, and its record is drawn as a large item.
//
// The records form a tree by `parentUuid` (a rewind starts a new branch). The ACTIVE CHAIN is the path from the root to the
// newest record; entries (what the list draws) are built from that chain only. A record the reader cannot place is never lost:
// only the types of CONVERSATION_TYPES are drawn (an allow-list: every other type is skipped, never an "unsupported item"); a user or assistant record whose content cannot be read becomes an "unsupported item" entry; a malformed line is skipped.
//
// Complexity: n records, B bytes. `update` O(new bytes) time and O(CHUNK + RENDER_CAP) space; an append that continues the chain
// is O(1) for the chain and O(length of the current turn) for the entries; a branch (rewind) rebuilds the chain in O(n).
// Space is O(n): about ten numbers per record plus one uuid key.
//
// The CLI writes nothing at the moment of a rewind (observed on 2.1.357): only the next prompt branches. Until then `cutBefore` takes the rewound
// records off the chain, for whoever saw the rewind elsewhere (rewound.js), and what is written next confirms or undoes that (`settleCut`).
const { openRegular } = require('./util');
const { notificationsOf, launchOf } = require('./task-notes');
const { shellRecord } = require('./shell-record');
const notice = require('./notice');
const { isMidTurnMessage } = require('./queued-command');
const { closingKey, markFolds, READING_TOOLS } = require('./closing-lines');

/** A line longer than this is not parsed or drawn (FC-TRN-24: 1 MiB). */
const RENDER_CAP = 1048576;
/** Bytes of a line that are classified. */
const HEAD_BYTES = 2048;
/** How much of an assistant line's end is read for its token usage. */
const USAGE_BYTES = 1024;
/** Read size of one `update` step. */
const CHUNK = 1048576;
const LF = 0x0a;
/** How much of the file's head identifies it: a rewritten file starts differently. */
const FINGERPRINT_BYTES = 256;

/** Record kinds (numbers: the index holds one per record). SKIP records are linked but never drawn. */
const K = Object.freeze({ SKIP: 0, USER: 1, ASSISTANT: 2, THINK: 3, TOOLUSE: 4, TOOLRESULT: 5, COMPACT: 6, SUMMARY: 7, UNSUPPORTED: 8, ERROR: 9, SHELLIN: 10, SHELLOUT: 11, NOTICE: 12, MIDTURN: 13, PLUGIN: 14 });
/** Kinds that say nothing about the conversation: a plugin's line is drawn, but is no turn, reply or anchor, and never ends a run of records. */
const isAside = (k) => k === K.SKIP || k === K.PLUGIN;
/**
 * Records indexed at most. None by default: every record of a transcript stays reachable (the index costs about a hundred bytes a record,
 * so a 180 MB session is about 10 MB). A test passes a smaller number to see the stop; `truncated` then says the index is not whole.
 */
const MAX_RECORDS = Infinity;
/**
 * The record types the panel draws: what the user and the model said (`user`, `assistant`) and the compaction boundary (`system`). This is an
 * allow-list. Every other type is the CLI writing about itself (titles, snapshots, queue operations, api requests, cost state, hooks, modes,
 * links, tool lists, and any type a later CLI adds) and is skipped, never drawn and never an "unsupported" row. The allow-list holds only
 * three words, so a new bookkeeping type needs no change here.
 */
const CONVERSATION_TYPES = new Set(['user', 'assistant', 'system']);

const TYPE_RE = /"type":"([^"\\]{1,80})"/;
const SUBTYPE_RE = /"subtype":"([^"\\]{1,80})"/;
const UUID_RE = /"uuid":"([0-9A-Za-z-]{1,64})"/;
const PARENT_RE = /"parentUuid":"([0-9A-Za-z-]{1,64})"/;
/** The parent of the first record of a conversation; a compaction has it too, and then names the record before it as `logicalParentUuid`. */
const NO_PARENT = '"parentUuid":null';
const LOGICAL_PARENT = '"logicalParentUuid":"';
const TIME_RE = /"timestamp":"([0-9TZ:.+-]{10,40})"/;
const FIRST_BLOCK_RE = /"content":\[\{"type":"([a-z_]{1,40})"/;
const TOOL_RESULT = '"type":"tool_result"';
/** The outer tag of a user record's text (a string content, or the first text block, after any blanks): system-injected content starts with one. */
const OUTER_TAG_RE = /"content":(?:\[\{"type":"text","text":)?"(?:\\[nrt]|\s)*<([a-z][a-z_-]{0,40})>/;
const SHELL_CONTENT = '"content":"<bash-';
const PROMPT_RE = /"promptId":"([0-9A-Za-z_-]{1,64})"/;
const TOOL_NAME_RE = /"type":"(?:tool_use|server_tool_use|mcp_tool_use)","id":"[^"]*","name":"([A-Za-z0-9_.:-]{1,64})"/;
const TOOL_PATH_RE = /"(?:file_path|notebook_path)":"((?:[^"\\]|\\.){1,400})"/;
const ID_RE = /^[0-9A-Za-z-]{1,64}$/;
const SIDECHAIN = '"isSidechain":true';
/** `type` values of content blocks and messages: a head whose first `"type"` is one of these did not start with the record's own type. */
const NESTED_TYPES = new Set(['text', 'thinking', 'redacted_thinking', 'tool_use', 'server_tool_use', 'mcp_tool_use', 'tool_result', 'image', 'message']);
const FLAG_META = Buffer.from('"isMeta":true');
const FLAG_SUMMARY = Buffer.from('"isCompactSummary":true');
const FLAG_ERROR = Buffer.from('"isApiErrorMessage":true');
const MAX_NAME = 40;
const NOTE_TAG = Buffer.from('<task-notification>');
/** A longer line is not parsed to see whether it is a closing line: a short text with its usage figures is one to two kilobytes. */
const CLOSING_BYTES = 8192;
/** Kinds without words of the conversation: a rewind may stand above a run of them (a `/model` typed before the next prompt). At most MAX_WALK are passed. */
const PASSED_KINDS = new Set([K.SKIP, K.PLUGIN, K.NOTICE, K.SHELLIN, K.SHELLOUT]);
const MAX_WALK = 1000;
/** Tools that write the task list (todo-list.js), and the mark of the result of a task creation (it names the new task's id). */
const TODO_TOOLS = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate']);
const TODO_RESULT = Buffer.from('"task":{"id"');
const LAUNCH_TAGS = [Buffer.from('"backgroundTaskId"'), Buffer.from('"async_launched"'), Buffer.from('"isAsync":true')];

/** A content that says nothing: an empty list, a blank string, or only blank text blocks. Sticky: tried at the message's own content only. */
const BLANK_CONTENT_RE = /"content":(?:\[\]|"(?:\\[nrt]| )*"|\[(?:\{"type":"text","text":"(?:\\[nrt]| )*"\},?)+\])[,}]/y;
/** The mark of a mid-turn message's attachment; the record's own type (`attachment`) may be written before or after it. */
const QUEUED_TYPE = '"type":"queued_command"';
const OUTPUT_RE = /"output_tokens":(\d{1,12})/;
const MESSAGE_ID_RE = /"id":"(msg_[A-Za-z0-9_-]{1,80})"/;

/** The output tokens one assistant line reports, with its message id (usage is near the end of the line), or undefined. O(TAIL). */
function outputOf(view) {
  const out = OUTPUT_RE.exec(view.subarray(Math.max(0, view.length - USAGE_BYTES)).toString('latin1'));
  if (!out) return undefined;
  const id = MESSAGE_ID_RE.exec(view.subarray(0, HEAD_BYTES).toString('latin1'));
  return { id: id ? id[1] : undefined, n: Number(out[1]) };
}

/** Whether the line `view` is a person's mid-turn message with something in it; a line that does not parse is not. */
function isMidTurnLine(view) {
  try {
    const record = JSON.parse(view.toString('utf8'));
    return isMidTurnMessage(record) && !isBlank(record.attachment.prompt);
  } catch {
    return false;
  }
}

/** A content with nothing in it to read: a blank string, or a list of blank text blocks only (also the empty list). O(length). */
function isBlank(content) {
  const blank = (text) => typeof text === 'string' && text.trim() === '';
  return Array.isArray(content) ? content.every((block) => block !== null && typeof block === 'object' && block.type === 'text' && blank(block.text)) : blank(content);
}

/**
 * What one line is: `{ kind, uuid?, parent?, time?, type, big }`, or undefined for a line that is not a JSON object or is a
 * sidechain (a subagent's own records). `head` is the first bytes as a Buffer, `view` the whole line when it is within RENDER_CAP
 * (else undefined), `big` true for a line over the cap. Never throws. O(HEAD_BYTES + length of a user or assistant line for the flag scan).
 */
function classify(head, view, big) {
  if (head.length < 2 || head[0] !== 0x7b) return undefined;
  if (view && view[view.length - 1] !== 0x7d && !/}\s*$/.test(view.subarray(Math.max(0, view.length - 4)).toString('latin1'))) return undefined;
  const text = head.toString('utf8');
  if (text.includes(SIDECHAIN)) return undefined;
  let type = TYPE_RE.exec(text);
  if (type && NESTED_TYPES.has(type[1])) type = null;
  let doc;
  if (!type && view) {
    try {
      doc = JSON.parse(view.toString('utf8'));
    } catch {
      return undefined;
    }
    type = [null, doc && typeof doc.type === 'string' ? doc.type.slice(0, MAX_NAME) : '?'];
  }
  if (!type) return undefined;
  const name = type[1];
  const uuid = UUID_RE.exec(text);
  const parent = PARENT_RE.exec(text);
  const time = TIME_RE.exec(text);
  const out = { kind: K.SKIP, type: name, big, uuid: uuid ? uuid[1] : undefined, parent: parent ? parent[1] : undefined, time: time ? Date.parse(time[1]) : undefined };
  const flags = view || head;
  if (name === 'queued_command' || (name === 'attachment' && flags.includes(QUEUED_TYPE))) {
    // A message delivered mid-turn (queued-command.js). It draws like a prompt and is never a rewind branch. A line over the cap holds pictures.
    out.kind = !view || isMidTurnLine(view) ? K.MIDTURN : K.SKIP;
    if (out.kind === K.MIDTURN && (out.uuid === undefined || out.time === undefined)) fillIdentity(out, doc, view);
  } else if (name === 'user') {
    if (flags.includes(FLAG_META)) out.kind = K.SKIP;
    else if (flags.includes(FLAG_SUMMARY)) out.kind = K.SUMMARY;
    else if (text.includes(SHELL_CONTENT)) Object.assign(out, shellKind(text, doc, view));
    else out.kind = text.includes(TOOL_RESULT) ? K.TOOLRESULT : injectedKind(text, doc, view);
    if (out.kind === K.NOTICE) out.command = commandPartOf(text);
  } else if (name === 'assistant') {
    out.kind = flags.includes(FLAG_ERROR) ? K.ERROR : assistantKind(text, doc, view);
    if (out.kind === K.TOOLUSE) {
      const tool = TOOL_NAME_RE.exec(text);
      if (tool) out.tool = { name: tool[1], path: (TOOL_PATH_RE.exec(text) || [])[1] };
    }
  } else if (name === 'system') {
    const sub = SUBTYPE_RE.exec(text);
    out.kind = sub && sub[1] === 'compact_boundary' ? K.COMPACT : K.SKIP;
    out.local = Boolean(sub) && sub[1] === 'local_command';
    if (sub && sub[1] === 'informational' && view) Object.assign(out, pluginKind(doc, view));
  }
  if (out.uuid === undefined && view && CONVERSATION_TYPES.has(name)) fillIdentity(out, doc, view);
  out.typed = out.kind === K.USER || out.kind === K.SHELLIN || out.command === 'command';
  out.root = (out.typed || out.local === true) && out.parent === undefined && text.includes(NO_PARENT) && !text.includes(LOGICAL_PARENT);
  return out;
}

/**
 * What a user record with no tool result is: a notice or nothing for system-injected content (notice.js), nothing for a blank one, else a prompt. A record that
 * starts with a hidden block (a system reminder) is still a prompt when text the user can read follows it; the page cuts the block out.
 */
function injectedKind(text, doc, view) {
  const tag = OUTER_TAG_RE.exec(text);
  if (!tag) return saysNothing(text) ? K.SKIP : K.USER;
  if (notice.isHidden(tag[1])) return view && hasReadableText(doc, view) ? K.USER : K.SKIP;
  return notice.variantOf(tag[1]) ? K.NOTICE : K.USER;
}

/** `{ kind, plugin }` when the system record `view` is a line a plugin logged (notice.js), else nothing. O(length). */
function pluginKind(doc, view) {
  try {
    const line = notice.pluginLine(doc || JSON.parse(view.toString('utf8')));
    return line ? { kind: K.PLUGIN, plugin: line.name } : undefined;
  } catch {
    return undefined;
  }
}

/** `command` or `output` for the notice record of a slash command, else undefined (a task notification). */
function commandPartOf(text) {
  const tag = OUTER_TAG_RE.exec(text);
  const variant = tag && notice.variantOf(tag[1]);
  return variant === 'command' || variant === 'output' ? variant : undefined;
}

/** Whether the whole record `view` holds text or an image outside its hidden blocks. A line that does not parse holds none. */
function hasReadableText(doc, view) {
  try {
    const parsed = doc || JSON.parse(view.toString('utf8'));
    return notice.hasVisibleContent(parsed && parsed.message && parsed.message.content);
  } catch {
    return false;
  }
}

/** The record's own `uuid`, `parentUuid` and `timestamp` when the head did not show them (a CLI that writes `message` first): from the parsed line. */
function fillIdentity(out, doc, view) {
  let parsed = doc;
  if (!parsed) {
    try {
      parsed = JSON.parse(view.toString('utf8'));
    } catch {
      return;
    }
  }
  if (!parsed || typeof parsed !== 'object') return;
  if (typeof parsed.uuid === 'string' && ID_RE.test(parsed.uuid)) out.uuid = parsed.uuid;
  if (typeof parsed.parentUuid === 'string' && ID_RE.test(parsed.parentUuid)) out.parent = parsed.parentUuid;
  if (out.time === undefined && typeof parsed.timestamp === 'string') {
    const time = Date.parse(parsed.timestamp);
    if (Number.isFinite(time)) out.time = time;
  }
}

/** A user record with a `<bash-` content: a shell input or output record when `shellRecord` accepts the content, else an ordinary prompt. */
function shellKind(text, doc, view) {
  if (!view) return { kind: K.USER };
  let parsed = doc;
  try {
    parsed = doc || JSON.parse(view.toString('utf8'));
  } catch {
    return { kind: K.USER };
  }
  const prompt = PROMPT_RE.exec(text);
  const record = shellRecord(parsed && parsed.message && parsed.message.content);
  return { kind: kindOfShell(record), prompt: prompt ? prompt[1] : typeof parsed.promptId === 'string' ? parsed.promptId : undefined };
}

const kindOfShell = (record) => (record === null ? K.USER : record.kind === 'input' ? K.SHELLIN : K.SHELLOUT);

/** Whether the head of a user or assistant record shows a blank content: the first `content` key is the message's, one inside a tool's input comes later. */
function saysNothing(text) {
  BLANK_CONTENT_RE.lastIndex = Math.max(0, text.indexOf('"content":'));
  return BLANK_CONTENT_RE.test(text);
}

/** The kind of an assistant record from its first content block (one record per block is what the CLI writes); parse when the head does not show it. */
function assistantKind(text, doc, view) {
  if (saysNothing(text)) return K.SKIP;
  let block = FIRST_BLOCK_RE.exec(text);
  let first = block && block[1];
  if (!first && view) {
    try {
      const content = (doc || JSON.parse(view.toString('utf8'))).message.content;
      first = typeof content === 'string' ? 'text' : content[0].type;
    } catch {
      first = undefined;
    }
    // A record whose content cannot be read is drawn as an unsupported item (FC-TRN-24), not left out.
    if (!first) return K.UNSUPPORTED;
  }
  block = first;
  if (block === 'text') return K.ASSISTANT;
  if (block === 'thinking' || block === 'redacted_thinking') return K.THINK;
  if (block === 'tool_use' || block === 'server_tool_use' || block === 'mcp_tool_use') return K.TOOLUSE;
  return block ? K.UNSUPPORTED : K.SKIP;
}

/** Entry kinds: what one row of the list is. */
const E = Object.freeze({ SHELL: 'shell', USER: 'user', ASSISTANT: 'assistant', TOOLS: 'tools', COMPACT: 'compact', UNSUPPORTED: 'unsupported', NOTICE: 'notice', PLUGIN: 'plugin', LARGE: 'large', ERROR: 'error' });

class TranscriptIndex {
  /** `maxRecords`: the record budget (a test seam; MAX_RECORDS otherwise). */
  constructor({ maxRecords = MAX_RECORDS } = {}) {
    this.maxRecords = maxRecords;
    this.reset();
  }

  /** Forget everything; `epoch` rises so a reply to an older state is recognised and dropped. */
  reset() {
    this.epoch = (this.epoch || 0) + 1;
    this.committed = 0;
    this.fingerprint = '';
    this.ino = undefined;
    this.off = [];
    this.len = [];
    this.kind = [];
    this.parent = [];
    this.time = [];
    this.big = [];
    this.uuid = [];
    this.typeName = new Map();
    /** The records that are a plugin's line -> the plugin's name. */
    this.pluginName = new Map();
    this.byUuid = new Map();
    this.anchored = new Map();
    this.chain = [];
    this.chainPos = [];
    this.entries = [];
    this.branched = false;
    /** The records `cutBefore` took off the chain, until the next one shows whether the CLI really left them: `{ at, recs, set }`. */
    this.cut = undefined;
    /** The newest stamp of the inputs and queue entries read so far, and for each input that stamp at its place: the time of a place in the file (delivery-match.js). */
    this.placeTime = 0;
    this.places = new Map();
    /** The first record was typed and has no parent, and nothing was compacted since: a later one like it starts over. */
    this.rooted = false;
    /** The typed records that say they have no parent. */
    this.roots = new Set();
    this.truncated = false;
    this.shellPrompt = new Map();
    this.toolMeta = new Map();
    /** A local command's own records (`<command-name>` and its output), record -> the notice variant; they open no turn. */
    this.commands = new Map();
    /** Short replies that end the wake of a task notification: record -> what the line says (closing-lines.js). `woken`: no reply or prompt since the last one. */
    this.closing = new Map();
    this.woken = false;
    /** Assistant records that report output tokens: record -> `{ id, n }` (one message writes several records with the same usage). */
    this.outputs = new Map();
    /** Records that write the task list (the calls and the results that name a created task), in file order; `todoVersion` rises with each. */
    this.todoRecs = [];
    this.planRecs = [];
    this.todoVersion = (this.todoVersion || 0) + 1;
    this.taskNotes = new Map();
    this.taskLaunch = new Map();
    this.taskTouched = new Set();
  }

  get size() {
    return this.entries.length;
  }

  /** Records indexed (for tests and diagnostics). */
  get records() {
    return this.off.length;
  }

  /**
   * Read what the writer appended since the last call. Resolves `{ changed, reset, from }`: `reset` when the file shrank or its
   * head changed (rewritten: the index was dropped and rebuilt, the epoch rose), `from` the first entry index whose content differs
   * from before (every index from `from` on must be sent again), `textFrom` (only when later than `from`) the same without a task's state change. Throws only for an unreadable file. O(new bytes).
   */
  async update(file) {
    const handle = await openRegular(file);
    try {
      const st = await handle.stat();
      let reset = false;
      if (this.committed > 0 && (st.size < this.committed || (await readHead(handle, this.fingerprint.length)) !== this.fingerprint || (this.ino !== undefined && st.ino !== this.ino))) {
        this.reset();
        reset = true;
      }
      this.ino = st.ino;
      if (this.truncated) return { changed: reset, reset, from: 0 };
      if (st.size === this.committed) return { changed: reset, reset, from: 0 };
      if (!this.fingerprint) this.fingerprint = await readHead(handle, Math.min(FINGERPRINT_BYTES, st.size));
      const previous = this.entries;
      this.taskTouched.clear();
      const turnStart = this.turnStart();
      await this.scan(handle, this.committed, st.size);
      const from = this.branched ? 0 : Math.min(turnStart, previous.length);
      this.branched = false;
      this.entries = previous.slice(0, from);
      this.buildFrom(from ? this.entries[from - 1].b + 1 : 0, from === 0);
      this.markLast(from);
      markFolds(this.entries, from, (entry) => this.wakeRole(entry));
      // A task's new state redraws the entry that launched it, but changes no text there: a reader of the text starts at `textFrom`.
      const textFrom = reset ? 0 : firstDifference(previous, this.entries, from);
      const redrawFrom = Math.min(textFrom, this.firstTaskEntry());
      return { changed: true, reset, from: redrawFrom, ...(textFrom > redrawFrom ? { textFrom } : {}) };
    } finally {
      await handle.close().catch(() => undefined);
    }
  }

  /**
   * Take the record `uuid` and all after it off the chain (the CLI rewound to before it, and writes nothing until the next prompt, which then
   * branches as usual). With `last` (`lastUuid` when the rewind was seen) only while nothing was said since. False when it is not done. O(chain).
   */
  cutBefore(uuid, last) {
    const rec = this.byUuid.get(uuid);
    if (rec === undefined || this.chainPos[rec] < 0 || (last !== undefined && this.lastUuid() !== last)) return false;
    // A second rewind further back takes what the first one took too.
    if (this.cut) this.restoreCut();
    const pos = this.chainPos[rec];
    // What was written since and continues an older record (a `/model` after the rewind) is no part of what the CLI left.
    const set = new Set([rec]);
    const rest = this.chain.slice(pos);
    for (const r of rest) if (this.parent[r] < 0 ? !this.roots.has(r) : set.has(this.parent[r])) set.add(r);
    this.cut = { at: pos, recs: rest.filter((r) => set.has(r)), set };
    this.takeOff(pos, this.chain.length);
    for (const r of rest) if (!set.has(r)) this.append(r);
    this.rebuild();
    return true;
  }

  /** Put back what `cutBefore` took off: the CLI has those messages again. False when there is nothing to put back. O(chain). */
  uncut() {
    if (!this.cut) return false;
    this.restoreCut();
    this.rebuild();
    return true;
  }

  restoreCut() {
    const { at, recs } = this.cut;
    this.cut = undefined;
    this.chain = [...this.chain.slice(0, at), ...recs, ...this.chain.slice(at)];
    for (let p = at; p < this.chain.length; p += 1) this.chainPos[this.chain[p]] = p;
  }

  /** Take the records at positions [from, to) off the chain. O(records from `from` on). */
  takeOff(from, to) {
    const after = this.chain.slice(to);
    for (let i = from; i < this.chain.length; i += 1) this.chainPos[this.chain[i]] = -1;
    this.chain.length = from;
    for (const r of after) this.append(r);
  }

  append(rec) {
    this.chainPos[rec] = this.chain.length;
    this.chain.push(rec);
  }

  /** Every entry anew after the chain changed under them: a new list. O(chain). */
  rebuild() {
    this.entries = [];
    this.buildFrom(0);
    this.markLast(0);
    markFolds(this.entries, 0, (entry) => this.wakeRole(entry));
    this.epoch += 1;
  }

  /** The uuid of the newest record of the chain that is drawn, or undefined. O(skipped records at the end). */
  lastUuid() {
    for (let p = this.chain.length - 1; p >= 0; p -= 1) if (!isAside(this.kind[this.chain[p]])) return this.uuid[this.chain[p]];
    return undefined;
  }

  /** The time (ms) of the newest record that has one, of any type, or 0. O(records without a time at the end). */
  lastTime() {
    for (let at = this.time.length - 1; at >= 0; at -= 1) if (this.time[at] > 0) return this.time[at];
    return 0;
  }

  /**
   * The kind of the newest record of the chain that says where the turn stands, or SKIP. Skipped records say nothing, nor does a
   * finished local command (its output and the command record before it). A command with no output yet counts: it may be a
   * prompt command, which starts a turn. O(records from the end).
   */
  turnKind() {
    let finished = false;
    for (let p = this.chain.length - 1; p >= 0; p -= 1) {
      const rec = this.chain[p];
      const part = this.commands.get(rec);
      if (part === 'output') finished = true;
      else if (finished && part === 'command') finished = false;
      else if (!isAside(this.kind[rec])) return this.kind[rec];
    }
    return K.SKIP;
  }

  /** The index of the entry that starts the last turn (the last user entry, or 0). O(entries from the end). */
  turnStart() {
    for (let i = this.entries.length - 1; i >= 0; i -= 1) if (this.entries[i].kind === E.USER) return i;
    return 0;
  }

  /** Index lines of [from, to) of the open file. A line is held whole only up to RENDER_CAP; beyond it only its head is kept. */
  async scan(handle, from, to) {
    const buf = Buffer.allocUnsafe(CHUNK);
    let parts = [];
    let partsLen = 0;
    let over = false;
    let lineStart = from;
    const feed = (bytes) => {
      partsLen += bytes.length;
      if (over) return;
      if (partsLen > RENDER_CAP) {
        over = true;
        parts = [Buffer.concat([...parts, bytes]).subarray(0, HEAD_BYTES)];
      } else {
        parts.push(Buffer.from(bytes));
      }
    };
    for (let pos = from; pos < to;) {
      const { bytesRead } = await handle.read(buf, 0, Math.min(CHUNK, to - pos), pos);
      if (!bytesRead) break;
      const chunk = buf.subarray(0, bytesRead);
      let at = 0;
      for (let nl = chunk.indexOf(LF, at); nl >= 0; nl = chunk.indexOf(LF, at)) {
        const piece = chunk.subarray(at, nl);
        const total = partsLen + piece.length;
        let accepted = true;
        if (!parts.length && total <= RENDER_CAP) {
          if (total > 0) accepted = this.add(lineStart, total, piece.subarray(0, HEAD_BYTES), piece, false);
        } else {
          feed(piece);
          const whole = over ? undefined : Buffer.concat(parts);
          accepted = this.add(lineStart, total, over ? parts[0] : whole.subarray(0, HEAD_BYTES), whole, over);
        }
        if (!accepted) return;
        parts = [];
        partsLen = 0;
        over = false;
        at = nl + 1;
        lineStart = pos + at;
        this.committed = lineStart;
      }
      if (at < bytesRead) feed(chunk.subarray(at));
      pos += bytesRead;
    }
  }

  /** Classify one complete line and link it into the chain. */
  add(offset, length, head, view, big) {
    const c = classify(head, view, big);
    if (!c) return true;
    if (this.off.length >= this.maxRecords) {
      this.truncated = true;
      return false;
    }
    const at = this.off.length;
    this.off.push(offset);
    this.len.push(length);
    this.kind.push(c.kind);
    this.time.push(Number.isFinite(c.time) ? c.time : 0);
    this.big.push(big ? 1 : 0);
    this.uuid.push(c.uuid);
    const parentAt = c.parent !== undefined && this.byUuid.has(c.parent) ? this.byUuid.get(c.parent) : -1;
    this.parent.push(parentAt);
    this.chainPos.push(-1);
    const input = c.typed || c.kind === K.MIDTURN;
    if (input || c.type === 'queue-operation') this.placeTime = Math.max(this.placeTime, this.time[at]);
    if (input) this.places.set(at, this.placeTime);
    if (c.kind === K.UNSUPPORTED) this.typeName.set(at, c.type.slice(0, MAX_NAME));
    if (c.prompt !== undefined) this.shellPrompt.set(at, c.prompt);
    if (c.tool) this.toolMeta.set(at, c.tool);
    if (c.command) this.commands.set(at, c.command);
    if (c.plugin) this.pluginName.set(at, c.plugin);
    if (c.type === 'assistant' && view) {
      const usage = outputOf(view);
      if (usage) this.outputs.set(at, usage);
    }
    if ((c.tool && TODO_TOOLS.has(c.tool.name)) || (c.kind === K.TOOLRESULT && view && view.includes(TODO_RESULT))) {
      this.todoRecs.push(at);
      this.todoVersion += 1;
    }
    if (c.tool && c.tool.name === 'ExitPlanMode') this.planRecs.push(at);
    if (view) this.noteTasks(at, c.kind, view);
    this.noteClosing(at, c, view);
    if (c.uuid === undefined) {
      if (!isAside(c.kind)) this.anchor(at);
      return true;
    }
    this.byUuid.set(c.uuid, at);
    this.link(at, c, parentAt);
    return true;
  }

  /** Keep what record `at` says when it is the first reply after a task notification and a closing line. O(1), or O(length) for that one reply. */
  noteClosing(at, c, view) {
    if (c.kind === K.NOTICE) this.woken = c.command === undefined;
    else if (c.kind === K.ASSISTANT && this.woken) {
      this.woken = false;
      const key = view && view.length <= CLOSING_BYTES && c.uuid !== undefined ? closingKeyOf(view) : undefined;
      if (key !== undefined) this.closing.set(at, key);
    } else if (c.kind === K.USER || c.kind === K.MIDTURN) this.woken = false;
  }

  /**
   * Background work seen in record `at` (`view`: its whole line): a launch result links its task id to the record, a notification stores the
   * task's latest status. The ids touched since `update` began are in `taskTouched`. O(length) for a line that holds either mark, else a scan for the marks.
   */
  noteTasks(at, kind, view) {
    if (kind === K.TOOLRESULT && LAUNCH_TAGS.some((tag) => view.includes(tag))) {
      const id = launchOf(view.toString('utf8'));
      if (id !== undefined) {
        this.taskLaunch.set(id, at);
        this.taskTouched.add(id);
      }
    }
    if (view.includes(NOTE_TAG)) {
      for (const { id, ...note } of notificationsOf(view.toString('utf8'))) {
        this.taskNotes.set(id, note);
        this.taskTouched.add(id);
      }
    }
  }

  /** The first entry holding the launch of a task whose state changed in this update, or Infinity. O(touched tasks * log entries). */
  firstTaskEntry() {
    let first = Infinity;
    for (const id of this.taskTouched) {
      const rec = this.taskLaunch.get(id);
      const at = rec === undefined ? -1 : this.entryOfRecord(rec);
      if (at >= 0 && at < first) first = at;
    }
    return first;
  }

  /** A record with no uuid cannot be a parent: it is drawn right after the record that was newest when it was read. */
  anchor(at) {
    const leaf = this.chain.length ? this.chain[this.chain.length - 1] : -1;
    if (!this.anchored.has(leaf)) this.anchored.set(leaf, []);
    this.anchored.get(leaf).push(at);
    this.chainPos[at] = -2;
  }

  /**
   * What record `at` says about a cut: the first one that continues a record on the chain confirms it, one that continues a record taken off
   * undoes it (the CLI brings rewound messages back when it is closed before the next prompt). A skipped record says nothing: a hook of the
   * old turn may still end. O(1), or O(chain) to undo.
   */
  settleCut(kind, parentAt) {
    if (!this.cut || isAside(kind)) return;
    if (this.cut.set.has(parentAt)) {
      this.restoreCut();
      this.branched = true;
    }
    this.cut = undefined;
  }

  /**
   * Put record `at` (`c` of classify) on the active chain. A record that continues the newest one, or whose parent is unknown (a parent in a
   * sidechain, the null parent of a compaction), is appended. A prompt or a compaction whose parent is an older record is a new branch (a
   * rewind): what stands between the two leaves the chain (`branch`). Something typed with no parent at all starts over when the conversation
   * began with one like it (a rewind to the first message). Assistant and tool records are never branches: their parent is often a sibling
   * written a moment before (parallel tool calls). O(1), or O(chain) for a branch.
   */
  link(at, c, parentAt) {
    this.settleCut(c.kind, parentAt);
    if (c.typed && c.root) this.startOver(this.chain.length);
    else if (c.typed || c.kind === K.COMPACT) this.branch(c.kind, parentAt);
    if (c.root) this.roots.add(at);
    if (c.kind === K.COMPACT) this.rooted = false;
    else if (c.root && !this.chain.length) this.rooted = true;
    this.append(at);
  }

  /**
   * Take off what stands between a typed record and its parent, and between the records above it that hold no words of the conversation and theirs:
   * a command or a shell line typed after a rewind hangs off the older record, and the prompt after it continues the command. Only a prompt's own
   * parent is taken at its word; any other gap is a rewind only when something typed stands in it. O(MAX_WALK + records of the gaps).
   */
  branch(kind, parentAt) {
    let sure = kind === K.USER || kind === K.COMPACT;
    let below = this.chain.length;
    for (let rec = parentAt, n = 0; rec >= 0 && this.chainPos[rec] >= 0 && n < MAX_WALK; rec = this.parent[rec], n += 1) {
      const pos = this.chainPos[rec];
      if (pos < below - 1 && (sure || this.hasTyped(pos + 1, below))) {
        this.takeOff(pos + 1, below);
        this.branched = true;
      }
      if (!PASSED_KINDS.has(this.kind[rec])) return;
      if (this.roots.has(rec)) {
        this.startOver(pos);
        return;
      }
      sure = false;
      below = pos;
    }
  }

  /** Something typed at chain position `to` has no parent: what stands before it was rewound, when the conversation began like that. O(chain). */
  startOver(to) {
    if (!this.rooted || to === 0) return;
    this.takeOff(0, to);
    this.branched = true;
  }

  /** Whether a prompt, a shell line or a command stands at chain positions [from, to). O(to - from). */
  hasTyped(from, to) {
    for (let p = from; p < to; p += 1) {
      const rec = this.chain[p];
      if (this.kind[rec] === K.USER || this.kind[rec] === K.SHELLIN || this.commands.get(rec) === 'command') return true;
    }
    return false;
  }

  /** Entries for the chain positions [startPos, end). A group, a compaction and a reply's text are runs of records. */
  buildFrom(startPos, fresh = startPos === 0) {
    const { chain, kind } = this;
    if (fresh) this.addExtras(-1, -1);
    // The position of the next chain record that can be part of a run: skipped records and plugin lines never end one.
    const after = (from) => {
      let n = from + 1;
      while (n < chain.length && isAside(kind[chain[n]])) n += 1;
      return n;
    };
    let i = startPos;
    while (i < chain.length) {
      const k = kind[chain[i]];
      let b = i;
      let type;
      if (k === K.USER || k === K.MIDTURN) {
        type = E.USER;
      } else if (k === K.ASSISTANT) {
        type = this.big[chain[i]] ? E.LARGE : E.ASSISTANT;
      } else if (k === K.ERROR) {
        type = E.ERROR;
      } else if (isToolKind(k)) {
        for (let n = after(b); n < chain.length && isToolKind(kind[chain[n]]); n = after(b)) b = n;
        type = E.TOOLS;
      } else if (k === K.COMPACT) {
        const n = after(b);
        if (n < chain.length && kind[chain[n]] === K.SUMMARY) b = n;
        type = E.COMPACT;
      } else if (k === K.SHELLIN || k === K.SHELLOUT) {
        const n = after(b);
        if (k === K.SHELLIN && n < chain.length && kind[chain[n]] === K.SHELLOUT && this.samePrompt(chain[i], chain[n])) b = n;
        type = E.SHELL;
      } else if (k === K.NOTICE) {
        type = E.NOTICE;
      } else if (k === K.UNSUPPORTED) {
        type = E.UNSUPPORTED;
      }
      if (type) this.entries.push({ kind: type, a: i, b, r0: chain[i], r1: chain[b], last: 0 });
      for (let p = i; p <= b; p += 1) {
        // A plugin's line written inside a run of records stands after it.
        if (kind[chain[p]] === K.PLUGIN) this.addPluginLine(chain[p], b);
        this.addExtras(chain[p], b);
      }
      i = b + 1;
    }
  }

  /**
   * The entry of the plugin line `rec`, at chain position `pos`. A line of the same plugin goes when only plugin lines stand between them, so
   * plugins that report again and again show their latest only. It is no anchor: `entryOfUuid` never answers with it. O(plugins in the run).
   */
  addPluginLine(rec, pos) {
    const name = this.pluginName.get(rec);
    for (let i = this.entries.length - 1; i >= 0 && this.entries[i].kind === E.PLUGIN; i -= 1) {
      if (this.pluginName.get(this.entries[i].record) === name) {
        this.entries.splice(i, 1);
        break;
      }
    }
    this.entries.push({ kind: E.PLUGIN, a: pos, b: pos, r0: rec, r1: rec, record: rec, last: 0 });
  }

  /** The position, among the records of entry `i`, of its `n`th thinking or tool call record (0-based), or -1. O(records of the entry). */
  blockPos(i, n) {
    let seen = 0;
    const recs = this.recordsOf(i);
    for (let p = 0; p < recs.length; p += 1) {
      const k = this.kind[recs[p]];
      if (k !== K.THINK && k !== K.TOOLUSE) continue;
      if (seen === n) return p;
      seen += 1;
    }
    return -1;
  }

  /** True when two shell records belong to one command: their prompt ids are equal, or either record has none. */
  samePrompt(a, c) {
    const x = this.shellPrompt.get(a);
    const y = this.shellPrompt.get(c);
    return x === undefined || y === undefined || x === y;
  }

  /** The records without a uuid that were read right after record `rec` become unsupported entries after it. */
  addExtras(rec, pos) {
    for (const extra of this.anchored.get(rec) || []) this.entries.push({ kind: this.extraKind(extra), a: pos, b: pos, r0: extra, r1: extra, record: extra, last: 0 });
  }

  /** What a record without a uuid is drawn as: its own kind when its type is recognised (a prompt, a reply, a call), else an unsupported item. */
  extraKind(rec) {
    const k = this.kind[rec];
    if (k === K.USER || k === K.MIDTURN) return E.USER;
    if (k === K.ASSISTANT) return this.big[rec] ? E.LARGE : E.ASSISTANT;
    if (k === K.ERROR) return E.ERROR;
    if (isToolKind(k)) return E.TOOLS;
    if (k === K.SHELLIN || k === K.SHELLOUT) return E.SHELL;
    if (k === K.NOTICE) return E.NOTICE;
    return E.UNSUPPORTED;
  }

  /**
   * `last` of each assistant entry from entry `from` (a turn start) on: 2 for the final reply text of the newest turn (its action
   * row always shows), 1 for the final reply text of an earlier turn (its row shows on hover), 0 otherwise. O(entries from `from`).
   */
  markLast(from) {
    let finalSeen = false;
    let newest = true;
    for (let i = this.entries.length - 1; i >= from; i -= 1) {
      const e = this.entries[i];
      if (e.kind === E.USER) {
        finalSeen = false;
        newest = false;
      } else if (e.kind === E.ASSISTANT || e.kind === E.LARGE) {
        e.last = finalSeen ? 0 : (newest ? 2 : 1);
        finalSeen = true;
      }
    }
  }

  /** What `entry` is for the runs of closing lines (`markFolds`). O(records of the entry). */
  wakeRole(entry) {
    if (entry.kind === E.PLUGIN) return { aside: true };
    if (entry.record !== undefined) return {};
    if (entry.kind === E.NOTICE) return { wake: !this.commands.has(entry.r0) };
    if (entry.kind === E.ASSISTANT) return { key: this.closing.get(entry.r0) };
    if (entry.kind !== E.TOOLS) return {};
    for (let p = entry.a; p <= entry.b; p += 1) {
      const rec = this.chain[p];
      if (this.kind[rec] === K.TOOLUSE && !READING_TOOLS.has((this.toolMeta.get(rec) || {}).name)) return {};
    }
    return { quiet: true };
  }

  /** Record indexes (into the arrays above) that make up entry `i`, in file order. */
  recordsOf(i) {
    const e = this.entries[i];
    if (e.record !== undefined) return [e.record];
    const out = [];
    for (let p = e.a; p <= e.b; p += 1) if (!isAside(this.kind[this.chain[p]])) out.push(this.chain[p]);
    return out;
  }

  /** The uuid of the last record of entry `i` (the id a bookmark keeps), or undefined. */
  idOf(i) {
    const records = this.recordsOf(i);
    return this.uuid[records[records.length - 1]];
  }

  /** Entry index of the record with `uuid`, or -1 when it is not on the active chain. O(entries) worst case; a binary search over `a`. */
  entryOfUuid(uuid) {
    return this.entryOfRecord(this.byUuid.get(uuid));
  }

  /** Entry index of record `at` (an index into the arrays above), or -1 when it is not on the active chain. */
  entryOfRecord(at) {
    if (at === undefined || this.chainPos[at] < 0) return -1;
    const pos = this.chainPos[at];
    let lo = 0;
    let hi = this.entries.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const e = this.entries[mid];
      if (e.record !== undefined) {
        // An entry made from a record without a uuid can never hold a uuid; look at the entries around it.
        if (pos <= e.a) hi = mid - 1;
        else lo = mid + 1;
        continue;
      }
      if (pos < e.a) hi = mid - 1;
      else if (pos > e.b) lo = mid + 1;
      else return mid;
    }
    return -1;
  }
}

const isToolKind = (k) => k === K.THINK || k === K.TOOLUSE || k === K.TOOLRESULT;

/** The first `length` bytes of the file as text: a different head means the file was replaced. */
async function readHead(handle, length) {
  const buf = Buffer.alloc(length);
  if (!length) return '';
  const { bytesRead } = await handle.read(buf, 0, length, 0);
  return buf.toString('latin1', 0, bytesRead);
}

/** What the closing line `view` (a whole record) says, or undefined (closing-lines.js). */
function closingKeyOf(view) {
  try {
    return closingKey(JSON.parse(view.toString('utf8')).message.content);
  } catch {
    return undefined;
  }
}

/** Whether two states of one entry fold the same way: the same run, and the same number of lines behind it. */
const sameFold = (x, y) => (x.fold && x.fold.first.r0) === (y.fold && y.fold.first.r0) && (x.fold && x.fold.earlier) === (y.fold && y.fold.earlier);

/** The first index at or after `from` where `after` differs from `before` (or the length of `before` when `after` only grew). O(entries). */
function firstDifference(before, after, from) {
  for (let i = from; i < before.length; i += 1) {
    const x = before[i];
    const y = after[i];
    if (!y || x.kind !== y.kind || x.r0 !== y.r0 || x.r1 !== y.r1 || x.a !== y.a || x.b !== y.b || x.last !== y.last || x.record !== y.record || !sameFold(x, y)) return i;
  }
  return before.length;
}

module.exports = { TranscriptIndex, classify, K, E, RENDER_CAP, HEAD_BYTES, CHUNK, CONVERSATION_TYPES, MAX_RECORDS };
