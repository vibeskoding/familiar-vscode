'use strict';
// The slash commands of a session (no `vscode` import): where the list comes from, how each command is classified, and which text may
// be sent. Source of the list: `claude -p "/context" --output-format stream-json --verbose --no-session-persistence` reports
// `slash_commands` in its `system/init` event without a model turn (spikes/io/REPORT.md 4.1; documented at
// https://code.claude.com/docs/en/agent-sdk/slash-commands.md, read 2026-12-22). Classes come from spikes/io/p4-classification.md.
const host = require('./host');
const { SingleFlight } = require('./util');

const NAME = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,99}$/;
const MAX_COMMANDS = 2000;
const LIST_TIMEOUT_MS = 30000;
const LIST_TTL_MS = 10 * 60 * 1000;
const MAX_CACHED_FOLDERS = 20;
/** The list is about 20 KB: a run that prints more than this is not the list. */
const LIST_MAX_BYTES = 1024 * 1024;

/** Command classes: `text` runs by paste with output in the transcript, `model` starts a turn, `dialog` opens a TUI menu, `unavailable`, `never` must not be sent. */
const CLASS = Object.freeze({ TEXT: 'text', MODEL: 'model', DIALOG: 'dialog', UNAVAILABLE: 'unavailable', NEVER: 'never', UNKNOWN: 'unknown' });

/** Never sent from the panel: they detach, end or fork the session, or move it away from this client (observed or documented, P4 class X). */
const NEVER_SENT = Object.freeze([
  'exit', 'quit', 'clear', 'background', 'stop', 'fork', 'branch', 'resume', 'teleport', 'restart', 'remote-control', 'desktop',
]);
/** Open a TUI dialog when sent (P4 class T and the documented T? rows): the panel hands the step to the terminal (DV-3). */
const DIALOG = Object.freeze([
  'usage', 'cost', 'stats', 'status', 'help', 'config', 'mcp', 'model', 'effort', 'memory', 'permissions', 'hooks', 'skills', 'tasks', 'theme',
  'rewind', 'changelog', 'goal', 'powerup', 'ide', 'mobile', 'passes', 'autocompact', 'plugin', 'sandbox', 'login', 'logout', 'keybindings',
  'terminal-setup', 'upgrade', 'fast', 'vim', 'voice', 'statusline', 'tui', 'focus', 'color', 'import', 'feedback', 'bug', 'chrome', 'radio',
]);
/** Run by paste with output in the transcript and no model turn (P4 class R-text). */
const TEXT = Object.freeze([
  'agents', 'cd', 'context', 'copy', 'diff', 'export', 'list-agents', 'output-style', 'reload-plugins', 'reload-skills', 'stickers', 'add-dir', 'compact',
]);
const UNAVAILABLE = Object.freeze(['notifications', 'privacy-settings', 'skill-doctor']);

const NEVER_SET = new Set(NEVER_SENT);
const DIALOG_SET = new Set(DIALOG);
const TEXT_SET = new Set(TEXT);
const UNAVAILABLE_SET = new Set(UNAVAILABLE);

/** The class of command `name` (no leading slash). Anything else the session lists is a skill or bundled prompt: a model turn. O(1). */
function classify(name) {
  if (NEVER_SET.has(name)) return CLASS.NEVER;
  if (UNAVAILABLE_SET.has(name)) return CLASS.UNAVAILABLE;
  if (DIALOG_SET.has(name)) return CLASS.DIALOG;
  return TEXT_SET.has(name) ? CLASS.TEXT : CLASS.MODEL;
}

/**
 * The commands of an `init` event: `{ names: [...], terminal: [...] }` from the output of `claude -p ... --output-format stream-json`,
 * one JSON object per line; undefined when no init event carries `slash_commands`. A leading slash is dropped, a name that is not a
 * plain command word is skipped, and at most MAX_COMMANDS are kept. `terminal_slash_commands` is optional (observed, not documented). O(output).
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
    const clean = (list) => [...new Set((Array.isArray(list) ? list : []).filter((n) => typeof n === 'string').map((n) => n.replace(/^\//, '')).filter((n) => NAME.test(n)))].slice(0, MAX_COMMANDS);
    return { names: clean(event.slash_commands), terminal: clean(event.terminal_slash_commands) };
  }
  return undefined;
}

/** The commands the panel itself emits (menu rows, the model and effort pickers, Compact, the add-folder button): allowed even though the headless list omits some. */
const PANEL_COMMANDS = new Set(['compact', 'model', 'effort', 'add-dir', 'rewind', 'fast', 'mcp', 'plugin', 'hooks', 'memory', 'output-style', 'permissions', 'sandbox', 'usage', 'status']);

/**
 * True when `name` may be sent. With the session's own list (`registry`, a Set, and `terminal`, the names the CLI marks terminal-only) a name
 * passes when the list has it or the panel itself emits it (observed 2026-12-22: the headless list had 285 names and no /add-dir). Without a
 * list (the probe did not run: Restricted Mode, an untrusted folder, a failure) the static text and dialog sets stand in. A name in neither
 * is not sent: the CLI could complete it to another command (/access to /access-review).
 */
function isKnown(name, registry, terminal) {
  if (!registry) return TEXT_SET.has(name) || DIALOG_SET.has(name) || PANEL_COMMANDS.has(name);
  return registry.has(name) || Boolean(terminal && terminal.has(name)) || PANEL_COMMANDS.has(name);
}

/**
 * What typing `text` would do, for a text that starts with a slash (after trimming leading blanks): `{ ok: true, name, cls }` when the first
 * word may be sent, else `{ ok: false, reason }` with `blocked` (never sent), `unknown` or `unavailable`. The never-send list wins over every
 * list. Text without a slash is `{ ok: true }`.
 */
function check(text, registry, terminal) {
  const found = /^\/([^\s/]+)/.exec(String(text).trim());
  if (!found) return { ok: true };
  const name = found[1];
  const cls = classify(name);
  if (cls === CLASS.NEVER) return { ok: false, reason: 'blocked', name };
  if (!isKnown(name, registry, terminal)) return { ok: false, reason: 'unknown', name };
  return cls === CLASS.UNAVAILABLE ? { ok: false, reason: 'unavailable', name } : { ok: true, name, cls };
}

/** A command list per folder: one `claude -p` run per folder at a time, kept LIST_TTL_MS; a folder that fails keeps its last good list. */
class CommandRegistry {
  /** `claudePath()` returns the program; `runner` is `host.run`; `clock` and `ttlMs` are test seams. */
  constructor(claudePath, { runner = host.run, clock = Date.now, ttlMs = LIST_TTL_MS } = {}) {
    this.claudePath = claudePath;
    this.runner = runner;
    this.clock = clock;
    this.ttlMs = ttlMs;
    this.byFolder = new Map();
    this.flight = new SingleFlight();
  }

  /**
   * The commands of `cwd` as `{ names: Set, terminal: Set }`. A list older than the lifetime is returned at once and refreshed in the background
   * (one run per folder at a time), so a send never waits for the process; with no list yet the first run is awaited. `fresh` forces a run.
   * Rejects when none was ever read. O(1) cached, else one process.
   */
  async commands(cwd, { fresh = false } = {}) {
    const hit = this.byFolder.get(cwd);
    if (hit && !fresh) {
      if (this.clock() - hit.at >= this.ttlMs) this.flight.run(cwd, () => this.read(cwd)).catch(() => undefined);
      return hit.value;
    }
    try {
      return await this.flight.run(cwd, () => this.read(cwd));
    } catch (err) {
      if (hit) return hit.value;
      throw err;
    }
  }

  /** Forget the list of `cwd` (after /reload-skills, /reload-plugins or /add-dir changed it). */
  forget(cwd) {
    this.byFolder.delete(cwd);
  }

  async read(cwd) {
    const output = await this.runner(this.claudePath(), ['-p', '/context', '--output-format', 'stream-json', '--verbose', '--no-session-persistence'], { cwd, timeoutMs: LIST_TIMEOUT_MS, group: true, maxBuffer: LIST_MAX_BYTES });
    const parsed = parseInit(output);
    if (!parsed) throw Object.assign(new Error('the command list was not in the output'), { code: 'ENOLIST' });
    const value = { names: new Set(parsed.names), terminal: new Set(parsed.terminal) };
    this.byFolder.set(cwd, { at: this.clock(), value });
    while (this.byFolder.size > MAX_CACHED_FOLDERS) this.byFolder.delete(this.byFolder.keys().next().value);
    return value;
  }
}

module.exports = { isKnown, PANEL_COMMANDS, CLASS, NEVER_SENT, DIALOG, TEXT, UNAVAILABLE, MAX_COMMANDS, LIST_TTL_MS, classify, parseInit, check, CommandRegistry };
