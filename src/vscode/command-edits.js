'use strict';
// What every editable command view shares (docs/command-views.md): where the session's settings files are, the confirmation step, a settings
// write with its outcome, a CLI call with its outcome, and a command typed into the session. A view body is `{ note, sections, buttons, input }`
// as panel-commands.js `show` takes it; a `go(text)` on a row or button resolves the next body, drawn in the same open view.
const path = require('path');
const os = require('os');
const host = require('../core/host');
const settings = require('../core/claude-settings');
const { localRoot } = require('../core/settings-places');
const { getIn } = require('../core/settings-edit');
const { keepLocalOutOfGit, PATTERN } = require('../core/git-exclude');
const { copy } = require('../core/panel-copy');
const { redactReport } = require('../core/redact');

/** One line of what the CLI said, with anything that looks like a secret masked. */
const said = (value) => redactReport(String(value || '').split('\n')[0]).slice(0, 300);
/** Every line of what the CLI said, joined, masked like `said`: a message that lists what else it acted on (a plugin's dependencies) keeps them. */
const SAID_ALL_CHARS = 1500;
const saidAll = (value) => redactReport(String(value || '').split('\n').map((line) => line.trim()).filter(Boolean).join(' ')).slice(0, SAID_ALL_CHARS);

/** A CLI subcommand that reads gets this long; one that installs or downloads gets INSTALL_TIMEOUT_MS. */
const READ_TIMEOUT_MS = 60000;
const INSTALL_TIMEOUT_MS = 300000;
/** The plugin list with the marketplace directory is several MB (7,228 plugins with CLI 2.1.357): a bound against a runaway, not a product limit. */
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const SETTINGS_NAMES = Object.freeze({ user: 'settings.json', project: 'settings.json', local: 'settings.local.json' });

/** `~/…` for a path in the home folder. */
const short = (file, home = os.homedir()) => (file === home || file.startsWith(home + path.sep) ? `~${file.slice(home.length)}` : file);

/** The last line of `out` that parses as JSON (the CLI prints a marketplace's command before its result), or undefined. O(output). */
function lastJson(out) {
  const lines = String(out).trim().split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      return JSON.parse(lines[i]);
    } catch {
      // Not this line.
    }
  }
  return undefined;
}

class CommandEdits {
  /**
   * `commands` is the PanelCommands that shows the views (its `folder`, `composer`); `claudePath()` the CLI; `run` a seam for `host.run`; `git` the
   * options of git-exclude.js (tests point its environment and home into a temporary folder); `platform` a seam for where the local file lives
   * (settings-places.js: on Windows the CLI keeps it in the folder itself).
   */
  constructor({ commands, claudePath = () => undefined, run = host.run, git = {}, platform = process.platform }) {
    Object.assign(this, { commands, claudePath, run, git, platform });
  }

  /** The session's folders and trust: `{ configDir, cwd, root, trusted, writable }`; `root` holds the local settings file. */
  async place(entry) {
    const at = await this.commands.folder(entry);
    // The repository's pointer files are looked at only in a trusted folder; elsewhere nothing local is read or written anyway.
    const root = at.cwd && at.trusted === true ? await localRoot(at.cwd, { platform: this.platform }) : undefined;
    return { ...at, root, writable: at.trusted === true && Boolean(at.cwd) };
  }

  /** The note of a view that cannot change anything here, or undefined. */
  readOnlyNote(at) {
    if (at.writable) return undefined;
    return copy(at.cwd ? 'ce.untrusted' : 'ce.noFolder');
  }

  /** The path of the settings file of `scope` that a change writes. */
  pathOf(at, scope) {
    const folder = scope === 'user' ? at.configDir : path.join(scope === 'local' ? at.root || at.cwd : at.cwd, '.claude');
    return path.join(folder, SETTINGS_NAMES[scope]);
  }

  /** The settings file of `scope` as the user reads it (`~/.claude/settings.json`). */
  fileOf(at, scope) {
    return short(this.pathOf(at, scope));
  }

  /**
   * Whether the file a change to `scope` writes already holds every `[keys, value]` of `pairs` itself. Only then may a widening change skip its
   * question: a value the view shows from a default or from another file is not the file's (security review, 2026-12-25). `files` are the settings
   * files as read (command-data.js `settingsFiles`); a user file reached through a link compares by the path read. O(files + pairs).
   */
  holds(at, files, scope, pairs) {
    const target = this.pathOf(at, scope);
    const file = files.find((f) => f.scope === scope && (f.file === target || scope === 'user'));
    return Boolean(file && file.json) && pairs.every(([keys, value]) => getIn(file.json, keys) === value);
  }

  /**
   * The confirmation step: what changes, where, and one button that does it. `apply()` resolves the next body; Cancel goes `back()`.
   * `where` names the file, the CLI command, or both: `{ file?, command? }`. `details` (`{ heading, rows }`) lists everything the change lets run or
   * allows, one value per row. Every row is drawn whole (`whole`: never clamped, spaces kept), so the question shows all of what it names.
   */
  confirm({ change, where, label, apply, back, details }) {
    const rows = [
      { label: change, hint: copy('ce.confirm.change'), mono: true, icon: 'warning' },
      ...(where.command ? [{ label: where.command, hint: copy('ce.confirm.command'), mono: true, icon: 'terminal' }] : []),
      ...(where.file ? [{ label: where.file, hint: copy('ce.confirm.file'), mono: true, icon: 'file' }] : []),
    ];
    const whole = (row) => ({ ...row, whole: true });
    const sections = [{ rows: rows.map(whole) }, ...(details && details.rows.length ? [{ heading: details.heading, rows: details.rows.map(whole) }] : [])];
    return { note: copy('ce.confirm.note'), sections, buttons: [{ label: copy('ce.cancel'), go: back }, { label, primary: true, go: apply }] };
  }

  /** A step that only says something, with Back. */
  message(note, back, tone) {
    return { note, ...(tone ? { tone } : {}), sections: [], buttons: back ? [{ label: copy('ce.back'), go: back }] : [] };
  }

  /**
   * Edit the settings file of `scope` with `change(json)` (settings-edit.js) and go on to `then(note, tone)` with what happened; a refusal is said in
   * its own step with Back. `from` is the path an entry was read from: the change edits that file or nothing. A `removal` that changed nothing did
   * not happen (the entry moved or went meanwhile) and is said as such, never as saved. Never writes outside a trusted folder.
   */
  async save(at, scope, change, then, back, { from, removal = false } = {}) {
    const file = this.fileOf(at, scope);
    if (!at.writable) return this.message(this.readOnlyNote(at), back, 'error');
    const beforeNew = (target) => keepLocalOutOfGit(target, { root: at.root || at.cwd, ...this.git });
    const result = await settings.edit({ scope, configDir: at.configDir, cwd: at.cwd, root: at.root, change, expect: from, beforeNew });
    if (!result.ok) return this.message(copy(`ce.write.${result.reason}`, { file, pattern: PATTERN }), back, 'error');
    if (!result.changed) return removal ? then(copy('ce.gone', { file }), 'error') : then(copy('ce.already', { file }));
    return then(result.excluded ? copy('ce.savedExcluded', { file, excludes: short(result.excluded), pattern: PATTERN }) : copy('ce.saved', { file }));
  }

  /** Whether an entry read from `file` under `scope` is in the file a change to `scope` writes (an older local file in the folder itself is not). */
  writes(at, scope, file) {
    return scope === 'user' || file === this.pathOf(at, scope);
  }

  /**
   * Run `claude <args>` (never a shell, its own process group, a timeout) in the session's folder when it may be changed here, else in the home folder,
   * and resolve `{ ok, out, json, reason }`: `out` is stdout, `json` its last JSON line; `reason` a one-line failure for the view (the CLI's own
   * message when it printed a result).
   */
  async cli(at, args, { timeoutMs = READ_TIMEOUT_MS } = {}) {
    let out;
    try {
      out = await this.run(this.claudePath() || 'claude', args, { cwd: at.writable ? at.cwd : os.homedir(), timeoutMs, maxBuffer: MAX_OUTPUT_BYTES, group: true });
    } catch (err) {
      if (host.isMissingProgram(err)) return { ok: false, reason: copy('ce.cli.missing', { setting: 'familiar.claudePath' }) };
      if (err && err.code === 'ETIMEDOUT') return { ok: false, reason: copy('ce.cli.timeout') };
      const json = lastJson(err && err.stdout);
      return { ok: false, json, reason: copy('ce.cli.failed', { reason: said(json && typeof json.message === 'string' ? json.message : err && err.message) }) };
    }
    const json = lastJson(out);
    if (json && json.outcome === 'failed') return { ok: false, json, reason: copy('ce.cli.failed', { reason: said(json.message) }) };
    return { ok: true, out, json };
  }

  /**
   * Type `/line` into the session (queued behind a running turn, held for a chat that is starting) and resolve `{ note, tone }` for the view: a send
   * that did not reach the session (no live session, refused, failed) is an error there, never "typed".
   */
  async typed(entry, line) {
    const { composer } = this.commands;
    const command = `/${line}`;
    const status = await composer.sendCommand(entry, line);
    composer.refresh(entry).catch(() => undefined);
    if (status === 'sent') return { note: copy('ce.typed', { command }) };
    if (status === 'queued' || status === 'held') return { note: copy(`ce.typed.${status}`, { command }) };
    return { note: copy('ce.typed.not', { command }), tone: 'error' };
  }
}

module.exports = { CommandEdits, lastJson, said, saidAll, short, READ_TIMEOUT_MS, INSTALL_TIMEOUT_MS };
