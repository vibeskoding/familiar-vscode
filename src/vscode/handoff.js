'use strict';
// Opening a session and moving it between the chat panel, the background and a terminal.
const vscode = require('vscode');
const notify = require('./notify');
const { host, ids, model, sources, tasks, text } = require('../core');
const { cfg, chatTabs, cwdFor, focusTab, folders, hasClaudeExtension, RECENT_LIST_MS, status } = require('./editor');
const { cliMessage, cliName, isTrusted, requireTrust } = require('./cli');

const EXIT_TIMEOUT_MS = 15000;
const REOPEN_GRACE_MS = 1500;
const SUPPRESS_MS = 15000;
const VERIFY_TIMEOUT_MS = 8000;
const VERIFY_POLL_MS = 500;
const UNRESOLVABLE_KEY = 'familiar.unresolvable';
const OPEN_IN_PANEL = 'Open in Chat Panel';
const STOP_AND_OPEN = 'Stop and open in panel';
const MOVE_HERE = 'Move to This Window\'s Folder';
// The panel took the URL but nothing showed that it opened the session: the caller keeps the row and says so.
const UNCONFIRMED = 'unconfirmed';
const CONTINUE_PROMPT = 'Your chat tab was closed while you were working. Continue the interrupted step from where it stopped.';

/** argv that continues session `s` as a background session under its id; the name is cleaned, the prompt follows `--`. */
function backgroundArgs(s, name, prompt) {
  if (!ids.isSessionId(s.sessionId)) throw new Error('the session has no valid id');
  return model.moveToBackgroundArgs({ sessionId: s.sessionId, name: cliName(name) }, prompt);
}

/**
 * Where a session opens, and how it moves between the chat panel, the background and a terminal.
 * `deps`: life, agents (AgentsSource), data, globalState, terminals, runClaude(args, cwd), runJob(verb, id, cwd),
 * inFolderWindow(folder, action), moveHere(session, options), acquireLock(sessionId), stopJob(row), tick().
 */
class Handoff {
  constructor(deps) {
    this.deps = deps;
    this.handing = new Set();
    // Sessions Familiar itself handed over, by the time it finished: the poll that sees the result must not announce it as someone else's doing.
    this.handed = new Map();
    // Tabs this extension closes itself, by label: VS Code's close event does not hand back the same Tab object.
    this.suppressed = new Map();
  }

  async closeOwnTab(tab) {
    this.suppressed.set(tab.label, Date.now() + SUPPRESS_MS);
    await vscode.window.tabGroups.close(tab);
  }

  closedByUs(tab) {
    return (this.suppressed.get(tab.label) || 0) > Date.now();
  }

  /** The hand-off of `sessionId` is over: it stops being "in progress" and is remembered as Familiar's own until `settle`. */
  finish(sessionId) {
    this.handing.delete(sessionId);
    this.handed.set(sessionId, Date.now());
  }

  /** True while Familiar is handing `sessionId` over, or did so since the last `settle`. */
  isOwn(sessionId) {
    return this.handing.has(sessionId) || this.handed.has(sessionId);
  }

  /** Forget the hand-offs that ended before `cutoff` (epoch ms): a listing taken after it already shows their result. O(handed). */
  settle(cutoff) {
    for (const [id, at] of this.handed) if (at < cutoff) this.handed.delete(id);
  }

  /** The current listing, reused when younger than RECENT_LIST_MS. */
  recentSessions() {
    return this.deps.agents.list({ maxAgeMs: RECENT_LIST_MS });
  }

  unresolvable() {
    return this.deps.globalState.get(UNRESOLVABLE_KEY) || {};
  }

  markUnresolvable(id, at = Date.now()) {
    return this.deps.globalState.update(UNRESOLVABLE_KEY, { ...this.unresolvable(), [id]: at });
  }

  /** A failure is remembered only until the conversation changes again; then the chat panel gets another try. */
  panelFailedBefore(s) {
    return (this.unresolvable()[s.sessionId] || 0) > (s.lastActivity || 0);
  }

  panelPids() {
    return new Set(this.deps.data.sessions.filter((x) => x.inPanel && x.pid).map((x) => x.pid));
  }

  /**
   * `{ ok: true }` once the chat panel shows `s` (its process, or a new tab with its title); `{ ok: true, unconfirmed: true }`
   * when nothing showed it within the time limit (and nothing else started either); false when the panel started a
   * fresh conversation instead ("Couldn't open that session here, so this is a new one"). A resumed conversation can
   * come back under a new id, so the title counts as a match too.
   * Checks the tabs every VERIFY_POLL_MS and the listing at most once per RECENT_LIST_MS, for at most VERIFY_TIMEOUT_MS:
   * O(timeout / RECENT_LIST_MS) process snapshots, O(rows) space each.
   */
  async verifyPanel(s, beforePids, beforeTabs) {
    const { life } = this.deps;
    const title = model.labelOf(s);
    const end = Date.now() + (this.deps.verifyTimeoutMs || VERIFY_TIMEOUT_MS);
    let strangers = [];
    while (!life.disposed && Date.now() < end) {
      await life.sleep(VERIFY_POLL_MS);
      if (chatTabs().some((t) => !beforeTabs.includes(t) && t.label === title)) return { ok: true };
      const now = await this.recentSessions().catch(() => []);
      const fresh = now.filter((x) => x.inPanel && x.pid && !beforePids.has(x.pid));
      if (fresh.some((x) => x.sessionId === s.sessionId || x.name === title)) return { ok: true };
      strangers = fresh;
    }
    const tab = chatTabs().find((t) => !beforeTabs.includes(t));
    return strangers.length ? { ok: false, tab } : { ok: true, unconfirmed: true };
  }

  /** Open `sessionId` in the chat panel by its documented URL and check the panel really resumed it: true, UNCONFIRMED (nothing showed it) or false. */
  async panelOpen(s) {
    if (!ids.isSessionId(s.sessionId)) return false;
    const beforePids = this.panelPids();
    const beforeTabs = chatTabs();
    const opened = await vscode.env.openExternal(vscode.Uri.parse(model.panelUri(vscode.env.uriScheme, s.sessionId)));
    if (!opened) return false;
    const check = await this.verifyPanel(s, beforePids, beforeTabs);
    if (check.ok) return check.unconfirmed ? UNCONFIRMED : true;
    if (check.tab) await this.closeOwnTab(check.tab);
    await this.markUnresolvable(s.sessionId);
    return false;
  }

  /** A session without a transcript (closed before its first message) cannot be opened: offer to remove its row. */
  async refuseEmpty(s) {
    const choice = await notify.info(
      `"${model.labelOf(s)}" is an empty chat: no message was sent, so there is nothing to open.`, 'Remove');
    if (choice === 'Remove') await this.deps.runJob('rm', s.id, cwdFor(s)).catch(() => undefined);
    this.deps.tick();
  }

  /**
   * The session in a terminal tab of this window that survives closing it: a background session is attached; a
   * saved one is first continued in the background under its id (waiting for input), then attached.
   */
  async openInTerminal(s) {
    if (!requireTrust('Opening a session in a terminal')) return;
    if (s.kind === 'background' && s.empty && !s.pid) {
      await this.refuseEmpty(s);
      return;
    }
    if (s.inPanel || s.inOtherWindow) {
      notify.info(`"${model.labelOf(s)}" is open in a chat panel; send it to Background first.`);
      return;
    }
    let id = s.kind === 'background' ? s.id : undefined;
    // Starting the background job is what must happen once: a second click, or another window, that arrives meanwhile does nothing.
    let release;
    const starts = !id;
    if (starts) {
      if (this.handing.has(s.sessionId)) return;
      this.handing.add(s.sessionId);
      release = await this.deps.acquireLock(s.sessionId).catch(() => undefined);
      if (!release) {
        this.finish(s.sessionId);
        status(`"${text.forNotice(model.labelOf(s))}" is already being started by another window`);
        return;
      }
    }
    try {
      if (!id) {
        const out = await this.deps.runClaude(backgroundArgs(s, s.name || s.title), s.cwd);
        id = model.attachIdFrom(out) || String(s.sessionId).slice(0, 8);
      }
      if (!ids.isJobId(id)) throw new Error('the background session has no valid id');
      this.deps.terminals.open(`attach:${id}`, `claude · ${model.labelOf(s)}`, ['attach', id], s.cwd);
    } catch (e) {
      notify.error(`Could not open "${model.labelOf(s)}" in a terminal: ${cliMessage(e)}`);
    } finally {
      if (release) await release();
      if (starts) this.finish(s.sessionId);
      this.deps.tick();
    }
  }

  /** Ask before a hand-off stops an idle background session when the trigger was not a click (a tab event). */
  async confirmStop(s, askAlways) {
    if (!askAlways) return true;
    const message = `"${model.labelOf(s)}" is running in the background.`;
    const detail = 'Opening it in the chat panel stops its process (a step in progress is interrupted); the conversation so far moves to the panel.';
    return (await notify.warn(message, { modal: true, detail }, OPEN_IN_PANEL)) === OPEN_IN_PANEL;
  }

  /** True only when the user explicitly chose to stop a session that is working or has background tasks running; closing the dialog keeps it. */
  async confirmStopBusy(s, pending) {
    const message = `"${model.labelOf(s)}" is running in the background: ${tasks.keptReason(pending)}.`;
    const detail = 'Stopping it kills its background agents and commands and interrupts the step in progress; they are not restored. Without it, the session stays alive and opens in a terminal.';
    return (await notify.warn(message, { modal: true, detail }, STOP_AND_OPEN)) === STOP_AND_OPEN;
  }

  /** Leave the running session alone: attach it in a terminal and say why it is not in the chat panel. */
  async keepRunning(s, pending) {
    notify.info(tasks.keptNotice(model.labelOf(s), pending));
    await this.openInTerminal(s);
  }

  /**
   * Background -> chat panel: stop the background process (the panel refuses a running one), reopen, drop the agent-view
   * row. A session that is working, or whose transcript shows background agents or commands still running, is never
   * stopped unless the user picks "Stop and open in panel": it is kept alive and attached in a terminal. An unknown
   * count (undefined) of an idle session changes nothing. `options.confirm` asks first even for an idle session (the
   * trigger was a tab event, not a click). `options.ownCdJob`: the id of the job Familiar's own /cd just created, which the
   * guard treats as idle (see `tasks.canStopSafely`).
   */
  async handToPanel(s, failedTab, { confirm = false, ownCdJob } = {}) {
    const { runJob, tick } = this.deps;
    if (this.handing.has(s.sessionId)) return;
    this.handing.add(s.sessionId);
    try {
      // The listing the click or tab event was based on can be a second old: look again before anything is stopped or closed.
      const listing = await this.deps.agents.list().catch(() => undefined);
      // Every row of the session counts: a panel row anywhere in the listing means it is already open.
      const rows = listing ? listing.filter((x) => x.sessionId === s.sessionId) : [];
      if (rows.some((x) => x.inPanel || x.inOtherWindow)) return;
      const current = rows.find((x) => x.kind === 'background');
      if (rows.length && !current) return;
      if (current) s = { ...s, pid: current.pid, startKey: current.startKey, state: current.state, status: current.status, waitingFor: current.waitingFor };
      if (model.isRunningJob(s)) {
        const guard = await tasks.checkStop(s, { ownCdJob });
        if (!guard.ok) {
          if (!await this.confirmStopBusy(s, guard.pendingCount)) {
            await this.keepRunning(s, guard.pendingCount);
            return;
          }
        } else if (!await this.confirmStop(s, confirm)) {
          return;
        }
        if (!await this.deps.stopJob(s)) {
          notify.warn(`"${model.labelOf(s)}" did not stop, so it stays in the background.`);
          return;
        }
      }
      // A tab with this title may be another conversation's: only a tab no other chat of the panel carries is ours to close.
      const owned = listing && model.panelChatWithLabel(listing, s.name, s.sessionId) ? [] : chatTabs().filter((x) => x.label === s.name);
      for (const t of failedTab ? [failedTab] : owned) await this.closeOwnTab(t);
      const opened = await this.panelOpen(s);
      if (opened === UNCONFIRMED) {
        notify.info(`The chat panel did not show "${text.forNotice(model.labelOf(s))}" yet, so it stays in Background. Open it from there if the chat does not appear.`);
      } else if (opened) {
        await runJob('rm', s.id, cwdFor(s)).catch(() => undefined);
      } else {
        status(`the chat panel could not open "${model.labelOf(s)}"; it stays in Background, attached in a terminal`);
        await this.openInTerminal({ ...s, pid: undefined });
      }
    } catch (e) {
      notify.error(`Could not open "${model.labelOf(s)}" in the chat panel: ${cliMessage(e)}`);
    } finally {
      this.finish(s.sessionId);
      tick();
    }
  }

  /**
   * Chat panel -> background, after its process ended: same id, the interrupted step continues when it was working.
   * The session's cross-process lock is taken first and held until the launch settles: a second extension host that
   * reacted to the same close finds it held and does nothing, and one that comes later finds the job in a fresh listing.
   */
  async toBackground(s, label, wasBusy) {
    const { life, runClaude, tick } = this.deps;
    if (!isTrusted() || this.handing.has(s.sessionId)) return;
    this.handing.add(s.sessionId);
    let release;
    try {
      release = await this.deps.acquireLock(s.sessionId);
      if (!release) {
        status(`"${s.name || label}" is already being continued in Background by another window`);
        return;
      }
      await life.sleep(REOPEN_GRACE_MS);
      if (life.disposed) return;
      // A fresh listing, never the cached one: a session reopened within the last second must not be started a second time.
      const now = await this.deps.agents.list();
      // A tab with this title only means "reopened" when no other chat open in the panel carries that title.
      const reopened = chatTabs().some((t) => t.label === label) && !model.panelChatWithLabel(now, label, s.sessionId);
      if (now.some((x) => x.sessionId === s.sessionId && model.runsElsewhere(x, s.pid)) || reopened) return;
      if (!await sources.hasConversation(s.sessionId, s.cwd)) return;
      const prompt = wasBusy && cfg().get('continueOnClose') ? CONTINUE_PROMPT : undefined;
      await runClaude(backgroundArgs(s, s.name || label, prompt), s.cwd);
      status(`"${s.name || label}" ${prompt ? 'keeps working' : 'waits'} in Background`);
    } catch (e) {
      notify.error(`Could not keep "${s.name || label}" in Background: ${cliMessage(e)}`);
    } finally {
      if (release) await release();
      this.finish(s.sessionId);
      tick();
    }
  }

  /**
   * Default action (click, Open): the chat panel of this window. The panel only resumes conversations of the folder
   * open here, so another folder's session opens in a terminal tab of this window, in that folder's window, or moves into
   * this window's folder (setting otherFolderOpen); a terminal also takes one the panel failed on before, and every session
   * when the Claude Code extension is missing.
   */
  async open(s) {
    if (s.inPanel) {
      const tab = chatTabs().find((t) => t.label === s.name);
      if (tab) await focusTab(tab);
      return;
    }
    if (s.inOtherWindow) {
      await this.deps.inFolderWindow(s.cwd, { action: 'focus', name: s.name, sessionId: s.sessionId });
      return;
    }
    if (s.kind === 'background' && s.empty && !s.pid) {
      await this.refuseEmpty(s);
      return;
    }
    if (!hasClaudeExtension() || this.panelFailedBefore(s)) {
      await this.openInTerminal(s);
      return;
    }
    if (!model.canOpenInPanel(s, folders())) {
      await this.openOtherFolder(s);
      return;
    }
    if (s.kind === 'background') {
      await this.handToPanel(s);
      return;
    }
    if (!await this.panelOpen(s)) {
      status(`the chat panel could not open "${model.labelOf(s)}"; opened in a terminal instead`);
      await this.openInTerminal(s);
    }
  }

  /** A session of a folder that is not open here, opened as `familiar.otherFolderOpen` says. */
  async openOtherFolder(s) {
    const mode = cfg().get('otherFolderOpen');
    if (mode === 'folderWindow') await this.deps.inFolderWindow(s.cwd, { action: 'open', sessionId: s.sessionId });
    else if (mode === 'move') await this.deps.moveHere(s, { click: true });
    else {
      this.explainTerminal(s);
      await this.openInTerminal(s);
    }
  }

  /** Say why a session opens in a terminal (its folder is not open here) and offer to move it into this window's folder instead. */
  explainTerminal(s) {
    const message = `"${text.forNotice(model.labelOf(s))}" belongs to ${text.forNotice(s.cwd)}, which is not open in this window, so it opens in a terminal.`;
    notify.info(message, MOVE_HERE).then((choice) => {
      if (choice === MOVE_HERE) return this.deps.moveHere(s, {});
      return undefined;
    });
  }

  /**
   * Open for requests that did not come from a click on a row (another window, a "needs input" notice): a running
   * background process is attached in a terminal, never stopped; everything else opens as usual.
   */
  async openWithoutStopping(s) {
    if (s.kind === 'background' && s.pid) await this.openInTerminal(s);
    else await this.open(s);
  }

  /** Close a chat tab and continue its session in the background. */
  async sendToBackground(s) {
    if (!requireTrust('Send to Background')) return;
    const tab = chatTabs().find((t) => t.label === s.name);
    const wasBusy = s.status === 'busy';
    if (tab) await this.closeOwnTab(tab);
    if (!await host.waitForExit(s.pid, EXIT_TIMEOUT_MS)) {
      notify.warn(`Close the chat of "${model.labelOf(s)}" first (it is not in a tab).`);
      return;
    }
    await this.toBackground(s, s.name || (tab && tab.label), wasBusy);
  }
}

module.exports = { Handoff, backgroundArgs, EXIT_TIMEOUT_MS, UNRESOLVABLE_KEY };
