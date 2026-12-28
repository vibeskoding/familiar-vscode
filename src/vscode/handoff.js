'use strict';
// Opening a session and moving it between the chat panel, the background and a terminal.
const vscode = require('vscode');
const notify = require('./notify');
const { host, ids, model, sources, target: folderTarget, tasks, text, 'resume-copy': resumeCopy } = require('../core');
const { cfg, chatTabs, cwdFor, focusTab, folders, hasClaudeExtension, RECENT_LIST_MS, status } = require('./editor');
const { cliMessage, isTrusted, requireTrust } = require('./cli');
const { conversationOf, findTranscript } = require('../core/transcript-file');
const switches = require('./switches');
const agentView = require('./agent-view');

const EXIT_TIMEOUT_MS = 15000;
const REOPEN_GRACE_MS = 1500;
const SUPPRESS_MS = 15000;
const VERIFY_TIMEOUT_MS = 8000;
const VERIFY_POLL_MS = 500;
const TERMINAL_PID_WAIT_MS = 500;
const UNRESOLVABLE_KEY = 'familiar.unresolvable';
const OPEN_IN_PANEL = 'Open in Chat Panel';
const STOP_AND_OPEN = 'Stop and open in panel';
const MOVE_HERE = 'Move to This Project';
// What happened when the CLI started a copy instead of continuing a session: one sentence each.
const COPY_NOTE = Object.freeze({
  removed: (title) => `The CLI started an empty copy of "${title}" instead of continuing it, so Familiar removed the copy.`,
  kept: (title) => `The CLI started a copy of "${title}" instead of continuing it, and it is still in your sessions.`,
});
const MOVE_TO_FOLDER = 'Change Directory…';
const OPEN_ITS_PROJECT = 'Open Its Project';
const ATTACH_TO_TERMINAL = 'Open in Terminal';
// The panel took the URL but nothing showed that it opened the session: the caller keeps the row and says so.
const UNCONFIRMED = 'unconfirmed';
// Sent as the next prompt of a session whose chat tab closed while it was working (setting continueOnClose): it says
// who sent it and why, so neither the assistant nor the user reading the transcript mistakes it for the user's own words.
const CONTINUE_PROMPT = 'Familiar (VS Code extension): the chat tab closed while you were working, so this session now runs in the background. Continue where you left off.';
// Pre-filled (never sent) in the prompt box when a hand-off stopped a session while it was working, so one Enter resumes the interrupted step.
const RESUME_PROMPT = 'Familiar (VS Code extension): this session was stopped so it could open in the chat panel while it was working. Continue where you left off.';

/** True when the chat panel refused `s` (`unresolvable`: session id -> time of the refusal) after its last activity. */
function panelRefused(unresolvable, s) {
  return Boolean(s && s.sessionId) && ((unresolvable || {})[s.sessionId] || 0) > (s.lastActivity || 0);
}

/** argv that continues session `s` as a background session under its id; the name is cleaned (never cut), the prompt follows `--`. */
function backgroundArgs(s, name, prompt) {
  if (!ids.isSessionId(s.sessionId)) throw new Error('the session has no valid id');
  return model.moveToBackgroundArgs({ sessionId: s.sessionId, name: model.cleanName(name) }, prompt);
}

/**
 * The chat tabs titled like session `s`, and whether that names one tab for sure: exactly one carries the title and no other chat of this window's
 * panel (`rows`, a listing) has the same name. A title is all a tab tells about its session. O(tabs + rows).
 */
function tabsTitled(s, rows) {
  const tabs = s.name ? chatTabs().filter((t) => t.label === s.name) : [];
  return { tabs, sure: tabs.length === 1 && !model.panelChatWithLabel(rows.filter((r) => r.inPanel), s.name, s.sessionId) };
}

/** Where a tab is, for a choice between tabs of one title. */
function placeOf(tab) {
  const group = vscode.window.tabGroups.all.find((g) => g.tabs.includes(tab));
  return group ? `Editor group ${group.viewColumn}, tab ${group.tabs.indexOf(tab) + 1}` : '';
}

/**
 * Where a session opens, and how it moves between the chat panel, the background and a terminal.
 * `deps`: life, agents (AgentsSource), data, globalState, terminals, runClaude(args, cwd), runJob(verb, id, cwd),
 * openInFamiliarPanel(session), inFolderWindow(folder, action), moveHere(session, options), moveToFolder(session), acquireLock(sessionId),
 * stopJob(row), tick(), askTimeoutMs, and optionally claim(session).
 * Open goes to the Familiar panel. Open in Terminal and everything that hands a session to the chat panel of the Claude Code
 * extension (or takes it back from there) run only while their setting is on (switches.js), checked on every use.
 */
class Handoff {
  constructor(deps) {
    this.deps = deps;
    this.handing = new Set();
    // Sessions Familiar itself handed over, by the time it finished: the poll that sees the result must not announce it as someone else's doing.
    this.handed = new Map();
    // Sessions the CLI copied instead of continuing while none of their jobs ran, with what became of the copy: nothing more is launched
    // for one in this window, so a second try never makes a second copy.
    this.copies = new Map();
    // Tabs this extension closes itself, by label: VS Code's close event does not hand back the same Tab object.
    this.suppressed = new Map();
  }

  /** Any use of a session cancels its waiting Dismiss (`deps.claim`), here, where the work starts, not per command. */
  claim(s) {
    return this.deps.claim ? this.deps.claim(s) : undefined;
  }

  async closeOwnTab(tab) {
    this.suppressed.set(tab.label, Date.now() + SUPPRESS_MS);
    await vscode.window.tabGroups.close(tab);
  }

  /** The Claude Code chat tab of `s`: `undefined` when none has its title, `null` when more than one chat could be meant and the user picked none. */
  async tabOf(s) {
    const { tabs, sure } = tabsTitled(s, (this.deps.data && this.deps.data.sessions) || []);
    if (sure || !tabs.length) return tabs[0];
    const items = tabs.map((tab) => ({ label: text.cleanDisplay(tab.label), description: placeOf(tab), tab }));
    const chosen = await vscode.window.showQuickPick(items, { placeHolder: 'More than one chat has this title: which tab is it?' });
    return chosen ? chosen.tab : null;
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

  panelPids() {
    return new Set(this.deps.data.sessions.filter((x) => x.inPanel && model.hasPid(x)).map((x) => x.pid));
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
      const fresh = now.filter((x) => x.inPanel && model.hasPid(x) && !beforePids.has(x.pid));
      if (fresh.some((x) => x.sessionId === s.sessionId || x.name === title)) return { ok: true };
      strangers = fresh;
    }
    const tab = chatTabs().find((t) => !beforeTabs.includes(t));
    return strangers.length ? { ok: false, tab } : { ok: true, unconfirmed: true };
  }

  /**
   * Open `sessionId` in the chat panel by its documented URL, with `prompt` pre-filled when given, and check the panel really
   * resumed it: true, UNCONFIRMED (nothing showed it) or false. The check reads tabs and processes, not the URL. With the hand-off
   * switch off nothing is opened, so no caller (nor a stale one) can pre-fill a prompt in the Claude Code panel.
   */
  async panelOpen(s, prompt) {
    if (!switches.isOfficialPanelOn() || !ids.isSessionId(s.sessionId)) return false;
    const beforePids = this.panelPids();
    const beforeTabs = chatTabs();
    const opened = await vscode.env.openExternal(vscode.Uri.parse(model.panelUri(vscode.env.uriScheme, s.sessionId, prompt)));
    if (!opened) return false;
    const check = await this.verifyPanel(s, beforePids, beforeTabs);
    if (check.ok) return check.unconfirmed ? UNCONFIRMED : true;
    if (check.tab) await this.closeOwnTab(check.tab);
    await this.markUnresolvable(s.sessionId);
    return false;
  }

  /**
   * True when `s` runs as an interactive process whose window Familiar cannot identify (a `claude` in a terminal, or a chat of
   * a window without Familiar): opening it again would start a second process on one conversation (a fork), so nothing is
   * opened. Every listed row of the session counts, not only the first (the listing puts a stopped job row before a live
   * terminal row), and the rows are read as the latest listing shows them (a click from the bell can be old). The process is
   * probed once, so a chat that ended meanwhile opens as usual. When the process runs in a terminal of this window (Familiar's
   * own terminal, or the shell a user ran `claude` in), that terminal is shown and no notice is made; otherwise a notice
   * (not awaited, no button: the way on is in the window or terminal that runs it) says why nothing opened. O(sessions +
   * terminals), one signal-0 probe, at most TERMINAL_PID_WAIT_MS of waiting.
   */
  async refuseUnidentified(s) {
    const listed = this.rowsOf(s);
    const row = (listed.length ? listed : [s]).find((x) => model.runsInUnknownPlace(x) && host.alive(x.pid));
    if (!row) return false;
    if (await this.showTerminalOf(row)) return true;
    notify.info(`"${model.labelOf(row)}" already runs (pid ${row.pid}) in a terminal or in a window Familiar cannot identify, so it is not opened a second time: two processes on one conversation would fork it. Focus the window or terminal that runs it, or stop it there first and then open it again.`);
    return true;
  }

  /**
   * Show the terminal of this window that runs `row`: its shell process is the row's process (Familiar's own terminals start
   * `claude` as the shell) or the row's parent (a `claude` a user started in their shell). The match on a pid is trusted only
   * after `host.sameProcess` proves the pid still runs the process the listing saw (start key), so a reused pid never shows
   * the wrong terminal. True when one was shown. Each `processId` is awaited in parallel, so the wait for them is bounded by
   * TERMINAL_PID_WAIT_MS; then one fresh process-table read per candidate. O(terminals).
   */
  async showTerminalOf(row) {
    const terminals = [...(vscode.window.terminals || [])];
    const pids = await Promise.all(terminals.map((t) => this.processIdOf(t)));
    for (const [pid, startKey] of [[row.pid, row.startKey], [row.ppid, row.pstartKey]]) {
      const found = Number.isSafeInteger(pid) ? pids.indexOf(pid) : -1;
      if (found === -1 || !await host.sameProcess(pid, startKey)) continue;
      terminals[found].show();
      status(`focused the terminal that runs "${text.forNotice(model.labelOf(row))}"`);
      return true;
    }
    return false;
  }

  /** The process id of `terminal` (it can take a moment, or never come), waiting at most TERMINAL_PID_WAIT_MS; undefined otherwise. */
  async processIdOf(terminal) {
    const { life } = this.deps;
    let entry;
    const timeout = new Promise((resolve) => {
      entry = life.setTimeout(resolve, TERMINAL_PID_WAIT_MS);
      if (entry) entry.wake = resolve;
      else resolve();
    });
    try {
      return await Promise.race([Promise.resolve(terminal.processId).catch(() => undefined), timeout]);
    } finally {
      life.clearTimeout(entry);
    }
  }

  /**
   * True, after offering a move, when opening `s` would start it in its own folder and that folder no longer exists (it was
   * renamed or deleted, or its drive is not mounted): a conversation continues only in its own folder, so moving it is the
   * way on. A background job that is running is attached by its id and is not affected. One `stat`. The offer is a
   * notification (it hides by itself after a few seconds and stays under the bell); nothing waits for it.
   */
  async folderGone(s) {
    if (!ids.isAbsolutePath(s.cwd) || model.isRunningJob(s) || await host.isDirectory(s.cwd)) return false;
    const title = model.labelOf(s);
    const problem = folderTarget.cannotRecreate(s.cwd);
    if (problem) {
      // A move would have to recreate the folder for a moment, which cannot be done here: no move is offered.
      notify.warn(`"${title}" cannot open: its folder ${s.cwd} is not available (${problem}). Make it available again, for example by mounting its drive.`);
      return true;
    }
    this.offerMove(s, `"${title}" cannot open: its folder ${s.cwd} no longer exists. Move it to continue it; the move recreates that folder empty for a moment.`, { goneExplained: true });
    return true;
  }

  /**
   * `s` as the latest listing knows it, after a click on a question that may have waited under the bell: undefined (after
   * telling the user) when it moved to another folder meanwhile, since the question named the old one. O(sessions).
   */
  stillInFolder(s) {
    const now = this.currentOf(s);
    const sameCwd = now.cwd === s.cwd || (ids.isAbsolutePath(now.cwd) && ids.isAbsolutePath(s.cwd) && model.sameFolder(now.cwd, s.cwd));
    if (sameCwd) return now;
    notify.info(`"${model.labelOf(now)}" is in ${now.cwd} now; open it again from the list.`);
    return undefined;
  }

  /**
   * The notification that offers to move `s` (Move to This Project, when this window has a folder, and Change Directory…).
   * It is not awaited: it hides after a few seconds (VS Code's own timeout) and its buttons still work from the bell.
   * `options` go to the move (e.g. `goneExplained`). A move offered here only moves; it never opens the session.
   */
  offerMove(s, message, options = {}) {
    const buttons = [...(folders().length ? [MOVE_HERE] : []), MOVE_TO_FOLDER];
    notify.info(message, ...buttons).then((choice) => {
      if (this.deps.life.disposed || !buttons.includes(choice)) return undefined;
      // The click may come from the bell long after the offer: act on the session as it is listed now.
      const now = this.stillInFolder(s);
      if (!now) return undefined;
      return choice === MOVE_HERE ? this.deps.moveHere(now, options) : this.deps.moveToFolder(now, options);
    }).catch((e) => notify.error(`Could not move "${model.labelOf(s)}": ${cliMessage(e)}`));
  }

  /** Every row of the session in the latest listing (agent view first, then the saved conversations); empty when it is not listed. O(sessions). */
  rowsOf(s) {
    const { data } = this.deps;
    const all = [...((data && data.sessions) || []), ...((data && data.projects) || [])];
    return all.filter((x) => x.sessionId && x.sessionId === s.sessionId);
  }

  /** `s` as the latest listing knows it (its first listed row), else `s` itself. O(sessions). */
  currentOf(s) {
    return this.rowsOf(s)[0] || s;
  }

  /**
   * When the session is open in a chat panel, here or in another window, per the latest listing (not per the clicked row, which can be a
   * search hit or a row built before it was opened): show that chat and return true; nothing is started. The row's own marks count only
   * when the session is not listed at all. O(sessions).
   */
  async focusIfOpen(s) {
    const listed = this.rowsOf(s);
    const rows = listed.length ? listed : [s];
    const here = rows.find((r) => r.inPanel);
    if (here) {
      const tab = await this.tabOf(here);
      if (tab) await focusTab(tab);
      return true;
    }
    const other = rows.find((r) => r.inOtherWindow);
    if (other) {
      await this.deps.inFolderWindow(other.cwd, { action: 'focus', name: other.name, sessionId: other.sessionId });
      return true;
    }
    return false;
  }

  /**
   * The one question for a session of a folder that is not open in this window (the chat panel resumes only this window's
   * sessions), with three ways forward, the preferred one first (VS Code shows the first button as primary): Open Its Project
   * (its folder's window opens and shows the session), Move to This Project (when this window has a folder: /cd, then the chat
   * panel) and Open in Terminal. No decision, whether the notification is closed or the 60 s (`deps.askTimeoutMs`) pass,
   * changes nothing. Not awaited by the click handler: it hides after a few seconds and its buttons still work from the bell.
   * Resolves once the question is settled and the chosen action ended, never rejecting.
   */
  offerOtherFolder(s) {
    const attach = switches.isAttachOn();
    const question = `"${model.labelOf(s)}" belongs to ${s.cwd}, which is not open in this window: open its project, move it here${attach ? ', or attach it to a terminal' : ''}?`;
    const buttons = [OPEN_ITS_PROJECT, ...(folders().length ? [MOVE_HERE] : []), ...(attach ? [ATTACH_TO_TERMINAL] : [])];
    return notify.choose(question, buttons, { severity: 'info', timeoutMs: this.deps.askTimeoutMs, life: this.deps.life }).then((choice) => {
      if (this.deps.life.disposed || !buttons.includes(choice)) return undefined;
      const now = this.stillInFolder(s);
      if (!now) return undefined;
      if (choice === OPEN_ITS_PROJECT) return this.deps.inFolderWindow(now.cwd, { action: 'open', sessionId: now.sessionId });
      if (choice === MOVE_HERE) return this.deps.moveHere(now, { open: true });
      return this.openInTerminal(now);
    }).catch((e) => notify.error(`Could not open "${model.labelOf(s)}": ${cliMessage(e)}`));
  }

  /**
   * Retry in Chat Panel: forget that the panel refused `s` and try the panel again. A session of another folder is opened as
   * `familiar.otherFolderOpen` says (the panel resumes only sessions of this window's folder). Only while the Claude Code panel switch is on.
   */
  async openInChatPanel(s) {
    if (switches.refuseIfOff(switches.OFFICIAL_PANEL)) return;
    await this.claim(s);
    if (await this.focusIfOpen(s)) return;
    if (await this.refuseUnidentified(s)) return;
    if (await this.folderGone(s)) return;
    await this.markUnresolvable(s.sessionId, 0);
    if (!model.canOpenInPanel(s, folders())) {
      await this.openOtherFolder(s);
      return;
    }
    if (s.kind === 'background') await this.handToPanel(s);
    else if (!await this.panelOpen(s)) {
      notify.warn(`The Claude Code chat panel refused "${model.labelOf(s)}". Check whether it is under Archived sessions in Claude Code's own Sessions list.`);
      await this.openInTerminal(s);
    }
  }

  /**
   * A session without a transcript (closed before its first message) cannot be opened: offer to remove its row. `claude rm` also deletes a
   * worktree of the job's own, so only a job known to have none is removed. The question can wait under the bell for hours, so the session is looked at
   * again when it is answered.
   */
  async refuseEmpty(s) {
    const choice = await notify.info(
      `"${model.labelOf(s)}" is an empty chat: no message was sent, so there is nothing to open.`, 'Remove');
    if (choice === 'Remove') {
      const stillEmpty = await findTranscript(s.sessionId, { hint: s.cwd }).then((file) => !file, () => false);
      const why = !stillEmpty ? 'it may hold a conversation by now'
        : await sources.jobSharesFolder(host.configDir(), s.id) ? undefined
          : 'its background job has a worktree of its own (or a state Familiar cannot read), and removing the job could delete that worktree';
      if (why) notify.info(`"${text.forNotice(model.labelOf(s))}" was not removed: ${why}.`);
      else await this.deps.runJob('rm', s.id, cwdFor(s)).catch(() => undefined);
    }
    this.deps.tick();
  }

  /**
   * The session in a terminal tab of this window that survives closing it: a background session is attached; a
   * saved one is first continued in the background under its id (waiting for input), then attached. Only while the Attach to
   * Terminal switch is on: every caller, including the fallbacks of the chat panel hand-off, is refused with a note otherwise.
   */
  async openInTerminal(s) {
    if (switches.refuseIfOff(switches.ATTACH)) return;
    if (!requireTrust('Opening a session in a terminal')) return;
    await this.claim(s);
    if (s.kind === 'background' && s.empty && !model.hasPid(s)) {
      await this.refuseEmpty(s);
      return;
    }
    if (s.inPanel || s.inOtherWindow) {
      notify.info(`"${model.labelOf(s)}" is open in a chat panel; send it to Background first.`);
      return;
    }
    if (await this.refuseUnidentified(s)) return;
    if (await this.folderGone(s)) return;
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
        const rows = await this.deps.agents.list().catch(() => []);
        // A job of the session that runs is attached: resuming next to it would start a copy.
        id = s.sessionId ? rows.find((x) => x.sessionId === s.sessionId && model.isRunningJob(x))?.id : undefined;
        if (!id) {
          const started = await this.resumeInBackground(s, s.name || s.title, undefined, rows);
          if (started.copy) {
            this.sayCopy(model.labelOf(s), started.copy);
            return;
          }
          id = started.id || String(s.sessionId).slice(0, 8);
        }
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
    return notify.confirm(message, detail, OPEN_IN_PANEL, { life: this.deps.life });
  }

  /** True only when the user explicitly chose to stop a session that is working, has background tasks running or whose tasks cannot be read (`guard`); closing the dialog keeps it. */
  async confirmStopBusy(s, guard) {
    const message = `"${model.labelOf(s)}" is running in the background: ${guard.reason}.`;
    const detail = 'Stopping it kills its background agents and commands and interrupts the step in progress; they are not restored. Without it, the session stays alive and opens in a terminal.';
    return notify.confirm(message, detail, STOP_AND_OPEN, { life: this.deps.life });
  }

  /** Leave the running session alone: attach it in a terminal and say why it is not in the chat panel. */
  async keepRunning(s, guard) {
    if (!switches.isAttachOn()) {
      notify.info(`"${text.forNotice(model.labelOf(s))}" was left running in the background: ${guard.reason}. ${switches.refusal(switches.ATTACH)}`);
      return;
    }
    notify.info(tasks.keptNotice(model.labelOf(s), guard.pendingCount, guard));
    await this.openInTerminal(s);
  }

  /**
   * Background -> chat panel: stop the background process (the panel refuses a running one), reopen, drop the agent-view
   * row. A session that is working, or whose transcript shows background agents or commands still running, is never
   * stopped unless the user picks "Stop and open in panel": it is kept alive and attached in a terminal. So is an idle one
   * whose background tasks cannot be read (an unknown count, fail closed). `options.confirm` asks first even for an idle session (the
   * trigger was a tab event, not a click). `options.ownCdJob`: the id of the job Familiar's own /cd just created, which the
   * guard treats as idle (see `tasks.canStopSafely`).
   */
  async handToPanel(s, failedTab, { confirm = false, ownCdJob } = {}) {
    const { runJob, tick } = this.deps;
    if (!switches.isOfficialPanelOn()) return;
    await this.claim(s);
    if (this.handing.has(s.sessionId)) return;
    this.handing.add(s.sessionId);
    // True once this hand-off stopped a session that was working or had background tasks: the stop interrupted a step.
    let interrupted = false;
    try {
      // The listing the click or tab event was based on can be a second old: look again before anything is stopped or closed.
      const listing = await this.deps.agents.list().catch(() => undefined);
      // Every row of the session counts: a panel row anywhere in the listing means it is already open.
      const rows = listing ? listing.filter((x) => x.sessionId === s.sessionId) : [];
      if (rows.some((x) => x.inPanel || x.inOtherWindow)) return;
      // A listing that is missing (`claude agents` failed) or whose process query failed (a timeout) proves nothing: no row says "in a panel".
      // Nothing is stopped or closed on that (a tab of another chat with the same title would be closed); the user opens it again once the
      // next listing can tell (security review L-1, L-5).
      if (!listing || model.panelStateUnknown(listing)) {
        notify.info(`"${text.forNotice(model.labelOf(s))}" was left as it is: Familiar could not ${listing ? 'read the process list' : 'list the sessions'} just now, so it cannot tell whether a chat of that name is open in a panel. Open it again in a moment.`);
        return;
      }
      // The job this hand-off is about, not the first one of the session: a second job (another window resumed it) must not lend its state or process.
      const current = rows.find((x) => x.kind === 'background' && x.id === s.id);
      if (rows.length && !current) return;
      // A second running job of the same conversation (another window resumed it): the panel would resume the conversation next to it, a
      // fork, and only this job is stopped here. Nothing is stopped or opened; the user stops the other job first (security review L-7).
      if (current && rows.some((x) => x !== current && x.kind === 'background' && x.id !== current.id && model.isRunningJob(x))) {
        notify.info(`"${text.forNotice(model.labelOf(s))}" also runs as another background job, so it was left as it is: opening it in the chat panel next to that job would fork the conversation. Stop the other job first, then open it again.`);
        return;
      }
      if (current) s = { ...s, pid: current.pid, startKey: current.startKey, startedAt: current.startedAt, state: current.state, status: current.status, waitingFor: current.waitingFor };
      if (model.isRunningJob(s)) {
        const guard = await tasks.checkStop(s, { ownCdJob });
        if (!guard.ok) {
          if (!await this.confirmStopBusy(s, guard)) {
            await this.keepRunning(s, guard);
            return;
          }
        } else if (!await this.confirmStop(s, confirm)) {
          return;
        }
        if (!await this.deps.stopJob(s)) {
          notify.warn(`"${model.labelOf(s)}" did not stop, so it stays in the background.`);
          return;
        }
        // A guard that is not ok means working or pending tasks, and only the user's "Stop and open in panel" got here; the
        // own /cd job (idle for the guard) and an idle session pass with ok and are never interrupted.
        interrupted = !guard.ok;
      }
      // A tab with this title may be another conversation's: only a tab no other chat of the panel carries is ours to close.
      const owned = listing && model.panelChatWithLabel(listing, s.name, s.sessionId) ? [] : chatTabs().filter((x) => x.label === s.name);
      for (const t of failedTab ? [failedTab] : owned) await this.closeOwnTab(t);
      const opened = await this.panelOpen(s, interrupted ? RESUME_PROMPT : undefined);
      if (opened === UNCONFIRMED) {
        notify.info(`The chat panel did not show "${text.forNotice(model.labelOf(s))}" yet, so it stays in Background. Open it from there if the chat does not appear.`);
      } else if (opened) {
        // The panel has the conversation: drop its Background row, unless `claude rm` would also delete a worktree of its own.
        if (await sources.jobSharesFolder(host.configDir(), s.id)) await runJob('rm', s.id, cwdFor(s)).catch(() => undefined);
        else notify.info(`"${model.labelOf(s)}" is in the chat panel. Its background job has a worktree of its own (or a state Familiar cannot read), so it stays in Background and no worktree was deleted; use Dismiss Background when you no longer need it.`);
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
   * `claude --resume <id> --bg` for `s`, meant to continue it under its own id; `rows` is a fresh listing. Its name is passed only while the
   * CLI keeps no job record of it (resume-copy.js). Resolves `{ id }`, the job the output names, or `{ copy: 'removed' | 'kept' }` when the
   * CLI started a copy all the same (its `note:` line says so on stderr, which is not read, so the job record and the listing decide):
   * an empty copy this call made is removed. O(rows + project folders).
   */
  async resumeInBackground(s, name, prompt, rows) {
    const earlier = this.copies.get(s.sessionId);
    if (earlier) return { copy: earlier };
    const { agents, runClaude, runJob } = this.deps;
    const configDir = host.configDir();
    const recorded = await resumeCopy.hasJobRecord(rows, s.sessionId, configDir);
    const known = new Set(rows.map((r) => r.id));
    const since = Date.now();
    const id = model.attachIdFrom(await runClaude(backgroundArgs(s, recorded ? '' : name, prompt), s.cwd));
    const after = await agents.list().catch(() => []);
    const made = await resumeCopy.copyOf(id, s.sessionId, { rows: after, known, since, configDir });
    if (!made) return { id };
    const copy = made.empty ? await runJob('rm', id, s.cwd).then(() => 'removed', () => 'kept') : 'kept';
    if (!after.some((r) => r.sessionId === s.sessionId && model.isRunningJob(r))) this.copies.set(s.sessionId, copy);
    return { copy };
  }

  sayCopy(label, copy) {
    notify.warn(COPY_NOTE[copy](text.forNotice(label)));
  }

  /**
   * Chat panel -> background, after its process ended: same id, the interrupted step continues when it was working.
   * The session's cross-process lock is taken first and held until the launch settles: a second extension host that
   * reacted to the same close finds it held and does nothing, and one that comes later finds the job in a fresh listing.
   * `explicit` (the user's Continue here) runs with the hand-off switch off and never sends a continuation prompt.
   * Resolves why it did not simply continue: `tab` (a chat tab of that name is open and no process says whose), `copy` or `copyKept` (the
   * CLI started a copy under a new id instead of continuing in place; the copy was removed, or is still there), else undefined.
   */
  async toBackground(s, label, wasBusy, { explicit = false } = {}) {
    const { life, tick } = this.deps;
    if (!switches.isOfficialPanelOn() && !explicit) return;
    if (!isTrusted() || this.handing.has(s.sessionId)) return;
    this.handing.add(s.sessionId);
    let release;
    try {
      // With agent view off (here or in the session's folder) nothing can run in the background: a closed chat simply ends, as it does without Familiar.
      if (await agentView.isOffAt(s.cwd)) return;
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
      if (now.some((x) => x.sessionId === s.sessionId && model.runsElsewhere(x, s.pid))) return;
      if (reopened) return 'tab';
      // A conversation continues only in the folder it is kept under, which is not the listed one after a `/cd` or in a worktree.
      const { conversation, cwd } = await conversationOf(s.sessionId, s.cwd);
      if (!conversation) return;
      const prompt = !explicit && wasBusy && cfg().get('continueOnClose') ? CONTINUE_PROMPT : undefined;
      const { copy } = await this.resumeInBackground({ ...s, cwd }, s.name || label, prompt, now);
      if (copy) {
        // The panel says it under its box for the user's own Send or Continue here.
        if (!explicit) this.sayCopy(s.name || label, copy);
        return copy === 'removed' ? 'copy' : 'copyKept';
      }
      status(`"${s.name || label}" ${prompt ? 'keeps working' : 'waits'} in Background`);
    } catch (e) {
      if (!agentView.refusedBy(s.cwd, e, `Keeping "${s.name || label}" in Background`)) notify.error(`Could not keep "${s.name || label}" in Background: ${cliMessage(e)}`);
    } finally {
      if (release) await release();
      this.finish(s.sessionId);
      tick();
    }
  }

  /**
   * Default action (click on a row, Open, a notification button, `familiar.open`): the Familiar panel of this window, whatever the
   * session's folder (this project, a folder below it, or one outside every open folder: no window is opened and no question asked).
   * An empty chat has nothing to open. A session held by the Claude Code panel (this window or another), or running where Familiar
   * cannot identify it (a terminal, a window without Familiar), opens too: its tab is read-only
   * while the process holds it (FC-SES-06, FC-OPN-04, Q-11), so nothing is typed into it. Never stops, starts or attaches anything itself.
   */
  async open(s) {
    await this.claim(s);
    if (s.kind === 'background' && s.empty && !model.hasPid(s)) {
      await this.refuseEmpty(s);
      return;
    }
    await this.deps.openInFamiliarPanel(s);
  }

  /**
   * A session of a folder that is not open here, opened by Retry in Chat Panel as `familiar.otherFolderOpen` says: `ask` (the default,
   * and any unknown value) starts nothing and asks in one notification (Open Its Project, Move to This Project, and Open in Terminal
   * while that is on); `currentWindow` opens it in a terminal of this window and offers the move too (it asks instead while Attach to
   * Terminal is off); `folderWindow` opens it in its folder's window; `move` moves it here at once and opens it in the chat panel.
   */
  async openOtherFolder(s) {
    const mode = cfg().get('otherFolderOpen');
    if (mode === 'folderWindow') await this.deps.inFolderWindow(s.cwd, { action: 'open', sessionId: s.sessionId });
    else if (mode === 'move') await this.deps.moveHere(s, { click: true, open: true });
    else if (mode === 'currentWindow' && switches.isAttachOn()) {
      this.offerMove(s, `"${model.labelOf(s)}" belongs to ${s.cwd}, which is not open in this window, so it opens in a terminal.`);
      await this.openInTerminal(s);
    } else {
      this.offerOtherFolder(s);
    }
  }

  /**
   * Open for requests that did not come from a click on a row (another window, a "needs input" notice): a running
   * background process is attached in a terminal, never stopped; everything else opens as usual.
   */
  async openWithoutStopping(s) {
    if (s.kind === 'background' && model.hasPid(s)) await this.openInTerminal(s);
    else await this.open(s);
  }

  /** Close a chat tab and continue its session in the background. */
  async sendToBackground(s) {
    if (switches.refuseIfOff(switches.OFFICIAL_PANEL)) return;
    if (!requireTrust('Send to Background')) return;
    const tab = await this.tabOf(s);
    if (tab === null) return;
    const wasBusy = s.status === 'busy';
    if (tab) await this.closeOwnTab(tab);
    if (!await host.waitForExit(s.pid, EXIT_TIMEOUT_MS)) {
      notify.warn(`Close the chat of "${model.labelOf(s)}" first (it is not in a tab).`);
      return;
    }
    await this.toBackground(s, s.name || (tab && tab.label), wasBusy);
  }
}

module.exports = { Handoff, tabsTitled, backgroundArgs, panelRefused, RESUME_PROMPT, EXIT_TIMEOUT_MS, UNRESOLVABLE_KEY };
