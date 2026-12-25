'use strict';
// What every editable command view shares (docs/command-views.md): where the session's settings files are, the confirmation step, a settings
// write with its outcome, a CLI call with its outcome, and a command typed into the session. A view body is `{ note, sections, buttons, input }`
// as panel-commands.js `show` takes it; a `go(text)` on a row or button resolves the next body, drawn in the same open view.
const path = require('path');
const os = require('os');
const host = require('../core/host');
const settings = require('../core/claude-settings');
const { localRoot } = require('../core/settings-places');
const { copy } = require('../core/panel-copy');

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
  /** `commands` is the PanelCommands that shows the views (its `folder`, `composer`); `claudePath()` the CLI; `run` a seam for `host.run`. */
  constructor({ commands, claudePath = () => undefined, run = host.run }) {
    Object.assign(this, { commands, claudePath, run });
  }

  /** The session's folders and trust: `{ configDir, cwd, root, trusted, writable }`; `root` holds the local settings file. */
  async place(entry) {
    const at = await this.commands.folder(entry);
    const root = at.cwd ? await localRoot(at.cwd) : undefined;
    return { ...at, root, writable: at.trusted === true && Boolean(at.cwd) };
  }

  /** The note of a view that cannot change anything here, or undefined. */
  readOnlyNote(at) {
    if (at.writable) return undefined;
    return copy(at.cwd ? 'ce.untrusted' : 'ce.noFolder');
  }

  /** The settings file of `scope` as the user reads it (`~/.claude/settings.json`). */
  fileOf(at, scope) {
    const folder = scope === 'user' ? at.configDir : path.join(scope === 'local' ? at.root || at.cwd : at.cwd, '.claude');
    return short(path.join(folder, SETTINGS_NAMES[scope]));
  }

  /**
   * The confirmation step: what changes, where, and one button that does it. `apply()` resolves the next body; Cancel goes `back()`.
   * `where` is `{ file }` or `{ command }`.
   */
  confirm({ change, where, label, apply, back }) {
    const rows = [
      { label: change, hint: copy('ce.confirm.change'), mono: true, icon: 'warning' },
      where.file ? { label: where.file, hint: copy('ce.confirm.file'), mono: true, icon: 'file' } : { label: where.command, hint: copy('ce.confirm.command'), mono: true, icon: 'terminal' },
    ];
    return { note: copy('ce.confirm.note'), sections: [{ rows }], buttons: [{ label: copy('ce.cancel'), go: back }, { label, primary: true, go: apply }] };
  }

  /** A step that only says something, with Back. */
  message(note, back, tone) {
    return { note, ...(tone ? { tone } : {}), sections: [], buttons: back ? [{ label: copy('ce.back'), go: back }] : [] };
  }

  /**
   * Edit the settings file of `scope` with `change(json)` (settings-edit.js) and go on to `then(saved)`, where `saved` is the note to show; a refusal
   * is said in its own step with Back. Never writes outside a trusted folder.
   */
  async save(at, scope, change, then, back) {
    const file = this.fileOf(at, scope);
    if (!at.writable) return this.message(this.readOnlyNote(at), back, 'error');
    const result = await settings.edit({ scope, configDir: at.configDir, cwd: at.cwd, root: at.root, change });
    if (!result.ok) return this.message(copy(`ce.write.${result.reason}`, { file }), back, 'error');
    return then(copy('ce.saved', { file }));
  }

  /**
   * Run `claude <args>` in the session's folder (never a shell, its own process group, a timeout) and resolve `{ ok, json, reason }`: `json` is the
   * last JSON line of its output; `reason` a one-line failure for the view (the CLI's own message for an exit with a result line).
   */
  async cli(at, args, { timeoutMs = READ_TIMEOUT_MS } = {}) {
    let out;
    try {
      out = await this.run(this.claudePath() || 'claude', args, { cwd: at.cwd || os.homedir(), timeoutMs, maxBuffer: MAX_OUTPUT_BYTES, group: true });
    } catch (err) {
      if (host.isMissingProgram(err)) return { ok: false, reason: copy('ce.cli.missing', { setting: 'familiar.claudePath' }) };
      if (err && err.code === 'ETIMEDOUT') return { ok: false, reason: copy('ce.cli.timeout') };
      const json = lastJson(err && err.stdout);
      return { ok: false, json, reason: copy('ce.cli.failed', { reason: (json && typeof json.message === 'string' ? json.message : String(err && err.message || '')).split('\n')[0].slice(0, 300) }) };
    }
    const json = lastJson(out);
    if (json && json.outcome === 'failed') return { ok: false, json, reason: copy('ce.cli.failed', { reason: String(json.message || '').split('\n')[0].slice(0, 300) }) };
    return { ok: true, json };
  }

  /** Type `/line` into the session (queued behind a running turn, held for a chat that is starting). */
  async typed(entry, line) {
    await this.commands.composer.runCommand(entry, line);
    return copy('ce.typed', { command: `/${line}` });
  }
}

module.exports = { CommandEdits, lastJson, short, READ_TIMEOUT_MS, INSTALL_TIMEOUT_MS };
