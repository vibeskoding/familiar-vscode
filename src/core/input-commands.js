'use strict';
// The slash commands of a session (no `vscode` import): where the list comes from, how each command is classified, and which text may
// be sent. Source of the list: `claude -p "/context" --output-format stream-json --verbose --no-session-persistence` reports
// `slash_commands` in its `system/init` event without a model turn (spikes/io/REPORT.md 4.1; documented at
// https://code.claude.com/docs/en/agent-sdk/slash-commands.md, read 2026-12-22). Classes come from spikes/io/p4-classification.md.
const host = require('./host');
const { SingleFlight } = require('./util');

const NAME = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,99}$/;
const LIST_TIMEOUT_MS = 30000;
const LIST_TTL_MS = 10 * 60 * 1000;
/** A folder whose list could not be read is not run again before this: each run executes the user's hooks. */
const LIST_RETRY_MS = 60000;
const MAX_CACHED_FOLDERS = 20;
/** The list is about 20 KB: a run that prints more than this is not the list. */
const LIST_MAX_BYTES = 1024 * 1024;

/**
 * Command classes, used only to know what to expect after a command is typed: `text` runs with output in the transcript, `model` starts a turn,
 * `dialog` may open a TUI dialog (the terminal step), `detach` is /exit and /quit: the panel closes its tab instead of typing them. No command is
 * refused: every other name is sent as typed and the CLI answers.
 */
const CLASS = Object.freeze({ TEXT: 'text', MODEL: 'model', DIALOG: 'dialog', DETACH: 'detach' });

const DETACH = Object.freeze(['exit', 'quit']);
/** Open a TUI dialog when sent without an argument (P4 class T and the documented T? rows): the panel hands the step to the terminal (DV-3). */
const DIALOG = Object.freeze([
  'usage', 'cost', 'stats', 'status', 'help', 'config', 'mcp', 'model', 'effort', 'memory', 'permissions', 'hooks', 'skills', 'tasks', 'theme',
  'rewind', 'changelog', 'goal', 'powerup', 'ide', 'mobile', 'passes', 'autocompact', 'plugin', 'sandbox', 'login', 'logout', 'keybindings',
  'terminal-setup', 'upgrade', 'fast', 'vim', 'voice', 'statusline', 'tui', 'focus', 'color', 'import', 'feedback', 'bug', 'chrome', 'radio',
]);
/** Run by paste with output in the transcript and no model turn (P4 class R-text). */
const TEXT = Object.freeze([
  'agents', 'cd', 'context', 'copy', 'diff', 'export', 'list-agents', 'output-style', 'reload-plugins', 'reload-skills', 'stickers', 'add-dir', 'compact',
]);

const DETACH_SET = new Set(DETACH);
const DIALOG_SET = new Set(DIALOG);
const TEXT_SET = new Set(TEXT);

/** The class of command `name` (no leading slash). Anything else is a skill or a prompt for the model. O(1). */
function classify(name) {
  if (DETACH_SET.has(name)) return CLASS.DETACH;
  if (DIALOG_SET.has(name)) return CLASS.DIALOG;
  return TEXT_SET.has(name) ? CLASS.TEXT : CLASS.MODEL;
}

/**
 * The commands of an `init` event: `{ names: [...], terminal: [...] }` from the output of `claude -p ... --output-format stream-json`,
 * one JSON object per line; undefined when no init event carries `slash_commands`. A leading slash is dropped, a name that is not a
 * plain command word is skipped; none is dropped for their number. `terminal_slash_commands` is optional (observed, not documented). O(output).
 */
function parseInit(output) {
  for (const line of String(output).split('\n')) {
    if (!line.includes('slash_commands')) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (!event || event.type !== 'system' || event.subtype !== 'init' || !Array.isArray(event.slash_commands)) continue;
    const clean = (list) => [...new Set((Array.isArray(list) ? list : []).filter((n) => typeof n === 'string').map((n) => n.replace(/^\//, '')).filter((n) => NAME.test(n)))];
    return { names: clean(event.slash_commands), terminal: clean(event.terminal_slash_commands) };
  }
  return undefined;
}

/** True when typing what `check` answered starts a turn: text, a skill or a prompt command, and /goal with its task. O(1). */
const startsTurn = ({ name, cls }) => !name || cls === CLASS.MODEL || name === 'goal';

/**
 * What typing `text` is: `{ ok: true }` for text, `{ ok: true, name, cls }` for a command (after trimming leading blanks). Always ok: nothing is
 * refused because of its name. `cls` `detach` (/exit, /quit) is closed by the panel and never written.
 */
function check(text) {
  const found = /^\/([^\s/]+)/.exec(String(text).trim());
  if (!found) return { ok: true };
  return { ok: true, name: found[1], cls: classify(found[1]) };
}

/** `map.set`, the oldest folder dropped beyond MAX_CACHED_FOLDERS. */
function keep(map, cwd, value) {
  map.set(cwd, value);
  while (map.size > MAX_CACHED_FOLDERS) map.delete(map.keys().next().value);
}

/**
 * A command list per folder: one `claude -p` run per folder at a time, kept LIST_TTL_MS; a folder that fails keeps its last good list and is
 * not run again for LIST_RETRY_MS.
 */
// `stamp(cwd)` is the fingerprint of what the list is built from (command-stamp.js): a list is kept with the one it was read at.
class CommandRegistry {
  /** `claudePath()` returns the program; `stamp(cwd)` never rejects; `runner` is `host.run`; `clock` and `ttlMs` are test seams. */
  constructor(claudePath, { runner = host.run, clock = Date.now, ttlMs = LIST_TTL_MS, stamp = async () => '' } = {}) {
    this.claudePath = claudePath;
    this.stamp = stamp;
    this.runner = runner;
    this.clock = clock;
    this.ttlMs = ttlMs;
    this.byFolder = new Map();
    /** `cwd -> { at, error }` of the folders whose last run failed. */
    this.failed = new Map();
    this.flight = new SingleFlight();
    /** One stamp per folder at a time: every `/` menu opening asks for one, and each walks the folders. */
    this.stamps = new SingleFlight();
  }

  /** The stamp of `cwd`, shared with every caller that asks while it is taken. */
  stampOf(cwd) {
    return this.stamps.run(cwd, () => this.stamp(cwd));
  }

  /**
   * The commands of `cwd` as `{ names: Set, terminal: Set }`. A list older than the lifetime is returned at once and refreshed in the background
   * (one run per folder at a time), so a send never waits for the process; with no list yet the first run is awaited. `fresh` forces a run.
   * Rejects when none was ever read (within LIST_RETRY_MS of a failure without a new run). O(1) cached, else one process.
   */
  async commands(cwd, { fresh = false } = {}) {
    const hit = this.byFolder.get(cwd);
    if (hit && !fresh) {
      if (this.clock() - hit.at >= this.ttlMs) this.load(cwd).catch(() => undefined);
      return hit.value;
    }
    try {
      if (fresh) this.failed.delete(cwd);
      return await this.load(cwd);
    } catch (err) {
      if (hit) return hit.value;
      throw err;
    }
  }

  /**
   * The list of `cwd` as it is now, for a `/` menu that opens: the held one while its folders are unchanged and it is young, else read again.
   * A run already under way may have started before the change, so one more follows it then. A read that fails keeps the held list.
   * Rejects as `commands` does, only when none was ever read. O(one stamp) cached, else up to two processes.
   */
  async refresh(cwd) {
    if (!this.byFolder.has(cwd)) return this.commands(cwd);
    const stamp = await this.stampOf(cwd);
    let held = this.byFolder.get(cwd);
    if (held && held.stamp === stamp && this.clock() - held.at < this.ttlMs) return held.value;
    const read = () => this.load(cwd).then(() => { held = this.byFolder.get(cwd) || held; }, () => undefined);
    await read();
    if (held && held.stamp !== stamp) await read();
    return held ? held.value : this.commands(cwd);
  }

  /** Forget the list of `cwd` (after /reload-skills, /reload-plugins or /add-dir changed it). */
  forget(cwd) {
    this.byFolder.delete(cwd);
    this.failed.delete(cwd);
  }

  /** The run of `cwd` that is under way, or a new one; the last error again while the folder waits for its retry. */
  load(cwd) {
    const failure = this.failed.get(cwd);
    if (failure && this.clock() - failure.at < LIST_RETRY_MS) return Promise.reject(failure.error);
    return this.flight.run(cwd, () => this.read(cwd).catch((error) => {
      keep(this.failed, cwd, { at: this.clock(), error });
      throw error;
    }));
  }

  async read(cwd) {
    // The stamp is taken as the run starts: what changes while it runs makes the next opening of the menu read again.
    const [stamp, output] = await Promise.all([
      this.stampOf(cwd),
      this.runner(this.claudePath(), ['-p', '/context', '--output-format', 'stream-json', '--verbose', '--no-session-persistence'], { cwd, timeoutMs: LIST_TIMEOUT_MS, group: true, maxBuffer: LIST_MAX_BYTES }),
    ]);
    const parsed = parseInit(output);
    if (!parsed) throw Object.assign(new Error('the command list was not in the output'), { code: 'ENOLIST' });
    const value = { names: new Set(parsed.names), terminal: new Set(parsed.terminal) };
    this.failed.delete(cwd);
    keep(this.byFolder, cwd, { at: this.clock(), value, stamp });
    return value;
  }
}

module.exports = { CLASS, DETACH, DIALOG, TEXT, LIST_TTL_MS, LIST_RETRY_MS, classify, startsTurn, parseInit, check, CommandRegistry };
