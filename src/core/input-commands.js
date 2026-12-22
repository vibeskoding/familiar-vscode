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

/**
 * What typing `text` is: `{ ok: true }` for text, `{ ok: true, name, cls }` for a command (after trimming leading blanks). Always ok: nothing is
 * refused because of its name. `cls` `detach` (/exit, /quit) is closed by the panel and never written.
 */
function check(text) {
  const found = /^\/([^\s/]+)/.exec(String(text).trim());
  if (!found) return { ok: true };
  return { ok: true, name: found[1], cls: classify(found[1]) };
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

module.exports = { CLASS, DETACH, DIALOG, TEXT, MAX_COMMANDS, LIST_TTL_MS, classify, parseInit, check, CommandRegistry };
