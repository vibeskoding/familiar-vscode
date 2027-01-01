'use strict';
// The session menu of the chat panel (the three dots of the header) and the directory list behind it. The session is always the
// tab's own: the page sends an item name, never an id or a path. Every action reuses an existing command or CLI call; the menu
// itself only picks the row and says which items can work now.
const { folderOf } = require('../core/current-folder');
const os = require('os');
const { dirParts } = require('../core/header-dir');
const vscode = require('vscode');
const { ids, sources } = require('../core');
const addedDirs = require('../core/added-dirs');
const panelProtocol = require('../core/panel-protocol');
const panelCopy = require('../core/panel-copy');
const panelFollow = require('../core/panel-follow');
const { cliMessage, isTrusted, requireTrust } = require('./cli');
const notify = require('./notify');
const { REASONS, queuedLine } = require('../core/session-events');
const switches = require('./switches');
const { openFolderTerminal } = require('./folder-terminal');
const fs = require('fs');
const path = require('path');

const NOOP = () => {};
const DISMISS = 'Dismiss';
/** A CLI answer that means the job was kept: it offers one of the two flags that force the removal, which Familiar never passes. */
const KEPT = /--discard-unpushed|--force-remove-worktree|not removed|\bkept\b/i;
const MAX_NOTICE_CHARS = 600;
/** How long after Open Terminal the page's next request of that panel is ignored. */
const SHELL_COOLDOWN_MS = 1000;
const WORKTREE_SEGMENT = `${path.sep}.claude${path.sep}worktrees${path.sep}`;

/** The folder of the job's own git worktree, when the session folder is one: under `.claude/worktrees`, or a folder whose `.git` is a file. */
async function worktreeOf(cwd) {
  if (!ids.isAbsolutePath(cwd)) return undefined;
  if (cwd.includes(WORKTREE_SEGMENT)) return cwd;
  const dotGit = await fs.promises.lstat(path.join(cwd, '.git')).catch(() => undefined);
  return dotGit && dotGit.isFile() ? cwd : undefined;
}

class PanelMenu {
  /**
   * `panels`: ChatPanels (post, sessionRows, controlsOf, syncControls, transcriptOf, pickFolder). `jobs`: `{ run(verb, jobId, cwd), claim(row), refresh() }`
   * of the extension, or undefined (Dismiss then says it is not available). `fork`: SessionFork. `life`: the Lifecycle of the confirm prompt.
   */
  constructor({ panels, jobs, fork, life, configDir }) {
    this.panels = panels;
    this.fork = fork;
    this.jobs = jobs;
    this.life = life;
    this.configDir = configDir;
  }

  register(router) {
    router.on('menu.open', (entry) => this.panels.syncControls(entry))
      .on('menu.run', (entry, msg) => this.run(entry, msg.item))
      .on('dirs.open', (entry) => this.openDirs(entry))
      .on('dirs.close', (entry) => { entry.dirs = undefined; });
    return this;
  }

  /** The listing row the actions work on: the background job's, else any row that says what the session is, else any. O(rows). */
  rowOf(entry) {
    const { sessionId } = entry.state;
    if (!sessionId) return undefined;
    const rows = this.panels.sessionRows(sessionId);
    const jobId = panelFollow.jobIdOf(rows);
    return rows.find((r) => r.kind === 'background' && r.id === jobId) || rows.find((r) => r.kind) || rows[0];
  }

  /** Which items can work now (the `controls` message): `dismiss`, `terminal`, `move`, `compact`, `fork` and `session` (rename and delete). */
  controls(entry) {
    const row = this.rowOf(entry);
    const elsewhere = Boolean(row && (row.inPanel || row.inOtherWindow));
    const job = Boolean(row && row.kind === 'background' && ids.isJobId(row.id));
    return {
      session: row ? 'enabled' : 'none',
      dismiss: job && !elsewhere ? 'enabled' : 'notBackground',
      // No row is no reason: a saved session of a folder that is not open here has none, and is found by its id when asked for.
      terminal: !switches.isAttachOn() ? 'off' : entry.state.sessionId && !elsewhere && isTrusted() ? 'enabled' : 'none',
      move: row && row.cwd && !elsewhere ? 'enabled' : 'none',
      compact: this.compactable(entry) ? 'enabled' : 'none',
      fork: this.fork.stateOf(entry, this.panels.sessionRows(entry.state.sessionId)),
    };
  }

  /** The keyboard's Open in Terminal: what the menu item does, under the same `controls` state, with the reason said when it is off. */
  async openTerminal(entry) {
    if (this.controls(entry).terminal === 'enabled') return this.run(entry, 'terminal');
    this.sayNoTerminal(entry);
    return undefined;
  }

  /** One notice for why `controls(entry).terminal` is not `enabled`, in the order `controls` decides it. O(rows). */
  sayNoTerminal(entry) {
    if (switches.refuseIfOff(switches.ATTACH)) return;
    const row = this.rowOf(entry);
    if (!entry.state.sessionId) notify.info(panelCopy.copy('cmd.starting'));
    else if (row && (row.inPanel || row.inOtherWindow)) notify.info(panelCopy.copy('smn.off.elsewhere'));
    else requireTrust('Opening Claude TUI');
  }

  /**
   * Open in Terminal for the tab's session: its listed row, else the saved conversation of whatever folder. The command's own checks follow
   * (trust, a folder that is gone, open elsewhere, one start at a time).
   */
  async openInTerminal(entry) {
    const row = this.rowOf(entry) || await this.panels.sessions.savedSession(entry.state.sessionId);
    if (entry.disposed) return undefined;
    if (!row) {
      notify.info(panelCopy.copy('smn.off.transcript'));
      return undefined;
    }
    return vscode.commands.executeCommand('familiar.attach', { session: row });
  }

  /** Open Terminal for the page: one at a time per panel, then a short pause, so a page cannot pile up terminals that take the keyboard. */
  async openShell(entry) {
    const since = Date.now() - entry.shellAt;
    if (entry.shellBusy || (since >= 0 && since < SHELL_COOLDOWN_MS)) return;
    entry.shellBusy = true;
    try {
      await openFolderTerminal(() => folderOf(entry), this.panels.folders());
    } finally {
      entry.shellBusy = false;
      entry.shellAt = Date.now();
    }
  }

  /** Whether `/compact` can be typed into this session: the composer's own rule (a running job that is not read only). O(1). */
  compactable(entry) {
    const facts = entry.composer && entry.composer.facts;
    return Boolean(facts && facts.live && !facts.readOnly);
  }

  async run(entry, item) {
    if (item === 'compact') return this.panels.composer.compact(entry);
    if (item === 'fork') return this.fork.run(entry.state, entry);
    if (item === 'copyTitle' || item === 'copyId' || item === 'copyDir') return this.copy(entry, item);
    if (item === 'terminal') return this.openInTerminal(entry);
    if (item === 'shell') return this.openShell(entry);
    const row = this.rowOf(entry);
    if (!row) {
      notify.info(panelCopy.copy('smn.gone'));
      return undefined;
    }
    if (item === 'rename') return vscode.commands.executeCommand('familiar.rename', { session: row });
    if (item === 'changeDir') return vscode.commands.executeCommand('familiar.moveToFolder', { session: row });
    if (item === 'dismiss') return this.dismiss(entry, row);
    // The sidebar's own command: it asks, and the session-change event closes this tab once the session is gone.
    return vscode.commands.executeCommand('familiar.deletePermanently', { session: row });
  }

  async copy(entry, item) {
    const { title, sessionId } = entry.state;
    const value = item === 'copyTitle' ? title : item === 'copyId' ? sessionId : folderOf(entry);
    if (!value) return;
    await vscode.env.clipboard.writeText(value);
    this.panels.post(entry, panelProtocol.message('menu.copied', {}));
  }

  /**
   * Dismiss Background: `claude rm <id>` after a question that says what it does. It is never given the flags that force a
   * removal the CLI refuses; a refusal is shown and nothing more happens.
   */
  async dismiss(entry, row) {
    if (!this.jobs || row.kind !== 'background' || !ids.isJobId(row.id) || row.inPanel || row.inOtherWindow) {
      notify.info(panelCopy.copy('smn.dismiss.notBackground'));
      return;
    }
    const title = entry.state.title;
    const worktree = await worktreeOf(row.cwd);
    const shares = await sources.jobSharesFolder(this.configDir, row.id);
    const lines = [panelCopy.copy('smn.dismiss.what', { id: row.id })];
    if (worktree) lines.push(panelCopy.copy('smn.dismiss.worktree', { path: worktree }));
    else if (!shares) lines.push(panelCopy.copy('smn.dismiss.worktreeUnknown'));
    if (row.pid) lines.push(panelCopy.copy('smn.dismiss.running'));
    const queued = queuedLine(this.panels.queuedCount(row.sessionId));
    if (queued) lines.push(queued);
    if (!await notify.confirm(panelCopy.copy('smn.dismiss.question', { title }), lines.join('\n\n'), DISMISS, { life: this.life })) return;
    // The question can stay open for a while: the job it named must still be this tab's.
    const now = this.rowOf(entry);
    if (entry.disposed || !now || now.id !== row.id || now.inPanel || now.inOtherWindow) {
      notify.info(panelCopy.copy('smn.gone'));
      return;
    }
    await this.jobs.claim(now);
    try {
      const out = String(await this.jobs.run('rm', now.id, now.cwd) || '').trim();
      if (KEPT.test(out)) notify.warn(panelCopy.copy('smn.dismiss.refused', { title, reason: out.slice(0, MAX_NOTICE_CHARS) }));
      else this.panels.sessionEvents.gone(row.sessionId, REASONS.dismissed, { purge: true });
    } catch (e) {
      notify.warn(panelCopy.copy('smn.dismiss.refused', { title, reason: cliMessage(e) }));
    } finally {
      this.jobs.refresh();
    }
  }

  /** Show the directory list of the tab (again from the start when it is already open). */
  openDirs(entry) {
    entry.dirs = { log: new addedDirs.DirLog(), reading: undefined, again: false };
    return this.refreshDirs(entry);
  }

  /** The list again, if it is open. Calls made while a read runs are folded into one more read. */
  refreshDirs(entry) {
    const view = entry.dirs;
    if (!view || entry.disposed) return Promise.resolve();
    if (view.reading) {
      view.again = true;
      return view.reading;
    }
    view.reading = this.readDirs(entry, view).catch(NOOP).finally(() => {
      view.reading = undefined;
      if (view.again && entry.dirs === view) {
        view.again = false;
        this.refreshDirs(entry).catch(NOOP);
      }
    });
    return view.reading;
  }

  async readDirs(entry, view) {
    const { cwd, jobId } = entry.state;
    const projectSettings = this.panels.composer.folderTrusted(cwd);
    const rows = await addedDirs.listDirs({ log: view.log, file: await this.panels.transcriptOf(entry), cwd, jobId, configDir: this.configDir, projectSettings });
    if (entry.dirs !== view) return;
    const shorten = (full) => {
      const parts = dirParts(full, { home: os.homedir() });
      return parts ? parts.parent + parts.name : full;
    };
    this.panels.post(entry, panelProtocol.message('dirs', { primary: cwd || null, ...(cwd ? { primaryShort: shorten(cwd) } : {}), rows: rows.map((row) => ({ ...row, short: shorten(row.path) })) }));
  }
}

module.exports = { PanelMenu, worktreeOf };
