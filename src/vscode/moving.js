'use strict';
// Moving sessions to a folder: Move to This Project, Move to Folder…, a drop on a folder, and the batch action on a folder
// group. One flow for all of them: refuse what cannot move, ask once, move with a small concurrency cap, refresh once.
// The move itself is Claude Code's own /cd command (documented: "Move this session to a new working directory, keeping the
// conversation"): `claude --resume <id> --bg -- "/cd <folder>"` run in the session's folder, with the session stopped
// first (a session whose process is alive would be forked under a new id). Familiar never rewrites a transcript.
// A session whose folder was renamed or deleted still moves: its folder is recreated empty for the /cd and removed again,
// and such moves run one at a time, so no move removes a stand-in folder another one still uses.
const path = require('path');
const vscode = require('vscode');
const notify = require('./notify');
const { grouping, host, ids, model, settings, sources, target: folderTarget, tasks, text, util } = require('../core');
const { RECENT_LIST_MS, cfg, cwdFor, folders, hasClaudeExtension, status } = require('./editor');
const { cliMessage, requireTrust } = require('./cli');

const CONFIRMED_KEY = 'familiar.moveConfirmed';
const MOVE_HERE = 'Move Here';
const MOVE = 'Move';
const STOP_AND_MOVE = 'Stop and Move';
const CONCURRENCY = 4;
const MAX_SOURCES_SHOWN = 3;
const MOVE_TIMEOUT_MS = 20000;
const POLL_MS = 500;
const GIT_TIMEOUT_MS = 5000;
const BROWSE = '$(folder-opened) Browse…';

/** Why `rows` (the live rows of one session) forbid a move, or undefined: it is open in a chat panel or runs in a terminal. */
function blockReason(rows, title) {
  if (rows.some((r) => r.inPanel)) return `"${title}" is open in a chat panel of this window. Close it there first, then move it.`;
  if (rows.some((r) => r.inOtherWindow)) return `"${title}" is open in a chat panel of another window. Close it there first, then move it.`;
  const terminal = rows.find((r) => r.pid && r.kind !== 'background');
  return terminal ? `"${title}" is running in a terminal (pid ${terminal.pid}). Close it first, then move it.` : undefined;
}

/**
 * True for a job that is the user's to answer: it waits for them (a prompt, a dialog), or it is busy. A job that is `working`
 * while its status is `idle` or missing is not: a local slash command such as the `/cd` never ends a model turn, so the idle job
 * Familiar's own `--resume --bg -- "/cd …"` starts is listed that way (the exception `tasks.canStopSafely` grants its `ownCdJob`).
 */
const needsTheUser = (row) => model.stateOf(row) === 'waiting' || row.status === 'busy';

/** Why a failed move leaves the job it started (`needsTheUser`): it is theirs to finish, never stopped. */
function leftJobNote(row) {
  const waiting = model.stateOf(row) === 'waiting';
  return `its new job is ${waiting ? 'waiting for you' : 'still working'} and Familiar left it as it is: attach to it (Attach to Terminal) to ${waiting ? 'see what it needs' : 'follow it'}.`;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Why some background jobs of moved sessions are still listed: `claude rm` would have deleted their own worktree. `kept`:
 * `{ old, started }` counts (old jobs of the sessions; jobs the move started, stopped, which leave the session in Background).
 */
function keptJobsNote({ old = 0, started = 0 }) {
  const why = 'with a worktree of its own (or a state Familiar cannot read)';
  const notes = [];
  if (old) notes.push(`${plural(old, 'old background job')} ${why.replace('its', old === 1 ? 'its' : 'their')} ${old === 1 ? 'stays' : 'stay'} in Background, so no worktree was deleted.`);
  if (started) notes.push(`${started === 1 ? 'The background job the move started' : `${started} background jobs the move started`} ${why.replace('its', started === 1 ? 'its' : 'their')} ${started === 1 ? 'stays' : 'stay'} stopped in Background instead of going back to saved.`);
  return notes.length ? `${notes.join(' ')} Use Remove from Background when you no longer need ${old + started === 1 ? 'it' : 'them'}.` : '';
}
/** A path in a dialog or notice: clean, and unable to form a Markdown link. */
const shown = (p) => text.forNotice(p);
/** A session's title in a dialog or notice, with the same treatment. */
const titleOf = (s) => text.forNotice(model.labelOf(s));

/** The source folders of `sessions` for a dialog: the first few, then "and N more". */
function sourcesText(sessions) {
  const unique = [...new Set(sessions.map((s) => s.cwd))];
  const head = unique.slice(0, MAX_SOURCES_SHOWN).map(shown).join(', ');
  return unique.length > MAX_SOURCES_SHOWN ? `${head} and ${unique.length - MAX_SOURCES_SHOWN} more` : head;
}

/**
 * The move flow. `deps`: life, agents (AgentsSource), runClaude(args, cwd), runJob(verb, id, cwd), stopJob(row), handoff
 * (Handoff), globalState, knownFolders() (folders of the sessions listed), refresh().
 */
class Moving {
  constructor(deps) {
    this.deps = deps;
  }

  /** The folder to move into: the only open folder, else the one picked; undefined when none is open or the pick is cancelled. */
  async targetFolder() {
    const open = folders();
    if (!open.length) {
      notify.info('Open a folder first: a session moves into the folder of this window.');
      return undefined;
    }
    if (open.length === 1) return open[0];
    const items = open.map((folder) => ({ label: text.cleanDisplay(path.basename(folder)), description: text.cleanDisplay(folder), folder }));
    const chosen = await vscode.window.showQuickPick(items, { placeHolder: 'Move the session into which folder?' });
    return chosen && chosen.folder;
  }

  /**
   * Move to Folder…: this window's folders, the other folders of the listed sessions, and Browse…; undefined when cancelled.
   * `current`: the folder the sessions are in now (left out of the list), or undefined.
   */
  async pickFolder(current) {
    const items = [];
    const seen = new Set();
    const add = (folder, description) => {
      if (!ids.isAbsolutePath(folder)) return;
      const key = grouping.rootKey(folder);
      if (seen.has(key) || (current && key === grouping.rootKey(current))) return;
      seen.add(key);
      items.push({ label: text.cleanDisplay(path.basename(folder) || folder), description: text.cleanDisplay(folder), detail: description, folder });
    };
    for (const f of folders()) add(f, 'Folder of this window');
    for (const f of this.deps.knownFolders()) add(f, undefined);
    items.push({ label: BROWSE, folder: undefined, browse: true });
    const chosen = await vscode.window.showQuickPick(items, { placeHolder: 'Move the session into which folder?', matchOnDescription: true });
    if (!chosen) return undefined;
    if (!chosen.browse) return chosen.folder;
    const picked = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: 'Move here' });
    return picked && picked[0] && picked[0].fsPath;
  }

  /** Live rows by session id from one fresh agents listing; undefined (after telling the user) when it cannot be read. */
  async liveRows(sessions, { maxAgeMs = 0 } = {}) {
    try {
      const wanted = new Set(sessions.map((s) => s.sessionId));
      const byId = new Map();
      for (const r of await this.deps.agents.list({ maxAgeMs })) {
        if (wanted.has(r.sessionId)) byId.set(r.sessionId, [...(byId.get(r.sessionId) || []), r]);
      }
      return byId;
    } catch (e) {
      notify.error(`Cannot check whether the sessions are running: ${cliMessage(e)}`);
      return undefined;
    }
  }

  /**
   * True while a process of the session is alive or its job shows as working, right before /cd (which would fork a live
   * session). A listing that was already in flight when a stop finished can still show the old state, so a "running" answer is
   * checked once more after a moment.
   */
  async isRunning(sessionId) {
    const { agents, life } = this.deps;
    const running = async () => (await agents.list()).some((r) => r.sessionId === sessionId && ((r.pid && host.alive(r.pid)) || model.isLiveJob(r)));
    if (!await running()) return false;
    await life.sleep(POLL_MS);
    return running();
  }

  /** Sort `sessions` into those that can move to `target` and those that are skipped with a reason (`{ session, reason, kind }`). */
  classify(sessions, target, byId) {
    const { handoff } = this.deps;
    const movable = [];
    const skipped = [];
    for (const s of sessions) {
      const title = titleOf(s);
      const rows = byId.get(s.sessionId) || [];
      const blocked = blockReason(rows, title);
      if (!ids.isSessionId(s.sessionId) || !ids.isAbsolutePath(s.cwd)) skipped.push({ session: s, kind: 'invalid', reason: `"${title}" has no valid session id or folder, so it cannot be moved.` });
      else if (model.sameFolder(s.cwd, target)) skipped.push({ session: s, kind: 'same', reason: `"${title}" is already in that folder.` });
      else if (handoff.handing.has(s.sessionId)) skipped.push({ session: s, kind: 'busy', reason: `"${title}" is being opened or moved already.` });
      else if (blocked) skipped.push({ session: s, kind: 'open', reason: blocked });
      else movable.push({ session: s, rows, running: rows.filter((r) => model.isRunningJob(r) && ids.isJobId(r.id)), gone: !host.isDirectorySync(s.cwd) });
    }
    return { movable, skipped };
  }

  /**
   * Move the sessions that are working or still have background tasks running from `movable` to `skipped` (kind `working`), and
   * those whose background tasks cannot be read (kind `unknown`: waiting does not help, they need a Stop first): a move would stop them and end that work. One transcript read per running row (a session has one or two), at most four sessions at a time; every running row is checked, because the move stops them all.
   */
  async holdBusy({ movable, skipped }) {
    const checks = await util.mapLimit(movable, CONCURRENCY, (m) => (m.running.length ? tasks.checkStopAll(m.running) : undefined));
    const free = [];
    const held = [];
    movable.forEach((m, i) => {
      const guard = checks[i];
      if (!guard) free.push(m);
      else if (guard.unknown) held.push({ session: m.session, kind: 'unknown', reason: `"${titleOf(m.session)}": ${guard.reason}, so it was not moved. Stop it first (Stop), then move it.` });
      else held.push({ session: m.session, kind: 'working', reason: `"${titleOf(m.session)}" is still busy (${guard.reason}), so it was not moved. Move it once it is idle.` });
    });
    return { movable: free, skipped: [...skipped, ...held] };
  }

  /**
   * The one question before a move (a notification), or true at once when nothing needs asking. `ask`: `always` (a drop or a batch), `click`
   * (the first click only; the answer is remembered once given) or `running` (only when a background process is stopped).
   */
  async confirm(movable, target, { ask, here, goneExplained = false }) {
    const { globalState } = this.deps;
    const running = movable.filter((m) => m.running.length);
    const gone = goneExplained ? [] : movable.filter((m) => m.gone);
    const first = ask === 'click' && !globalState.get(CONFIRMED_KEY);
    if (ask !== 'always' && !running.length && !gone.length && !first) return true;
    const sessions = movable.map((m) => m.session);
    const where = here ? 'this project' : `"${shown(path.basename(target) || target)}"`;
    const single = sessions.length === 1 ? titleOf(sessions[0]) : undefined;
    const lines = [`From: ${sourcesText(sessions)}`, `To: ${shown(target)}`];
    if (running.length) lines.push('', `${running.length === 1 ? 'Its process is' : `${running.length} running processes are`} stopped first (a step in progress is interrupted).`);
    if (gone.length) lines.push('', `${gone.length === 1 && single ? 'Its folder no longer exists' : `The folder of ${plural(gone.length, 'session')} no longer exists`} (renamed or deleted). It is recreated empty for the move and removed again afterwards.`);
    lines.push('', 'Claude Code\'s /cd moves each conversation to the folder and keeps its session id.');
    if (first) lines.push('This is asked once.');
    let message = single ? `Move "${single}" to ${where}?` : `Move ${plural(sessions.length, 'session')} to ${where}?`;
    if (single && running.length && ask !== 'always') message = `"${single}" is running in the background. Move it to ${where}?`;
    const button = running.length ? STOP_AND_MOVE : (first && here ? MOVE_HERE : MOVE);
    if (!await notify.confirm(message, lines.join('\n'), button, { life: this.deps.life })) return false;
    if (first) await globalState.update(CONFIRMED_KEY, true);
    return true;
  }

  /** Stop the running background rows of `item` (through the shared stopJob) and wait for them to end; false when one does not. */
  async stopRunning(item) {
    for (const r of item.running) if (!await this.deps.stopJob(r)) return false;
    return true;
  }

  /** The listing row of `sessionId` once Claude Code shows it in folder `target` (checked at once, then every POLL_MS up to MOVE_TIMEOUT_MS), else undefined. */
  async waitForTarget(sessionId, target) {
    const { life, agents } = this.deps;
    const end = Date.now() + MOVE_TIMEOUT_MS;
    for (;;) {
      const row = (await agents.list()).find((r) => r.sessionId === sessionId && ids.isAbsolutePath(r.cwd) && model.sameFolder(r.cwd, target));
      if (row || life.disposed || Date.now() >= end) return row;
      await life.sleep(POLL_MS);
    }
  }

  /**
   * Move one session with /cd and resolve `{ session, status, ... }`, never throwing. The process is stopped first (the caller
   * confirmed) and checked once more, because `--resume` on a live session forks a new id. A session that was not a
   * background job before goes back to a saved conversation (`claude rm` of the job /cd created); a session whose folder
   * waits for trust approval is left for the user to approve in a terminal.
   */
  async moveOne(item, target, { keepJob = false } = {}) {
    const { session: s } = item;
    const title = titleOf(s);
    const fail = (kind, reason) => ({ session: s, status: kind === 'failed' ? 'failed' : 'skipped', kind, reason });
    try {
      if (!await this.stopRunning(item)) return fail('stuck', `"${title}" did not stop, so it was not moved.`);
      if (await this.isRunning(s.sessionId)) return fail('stuck', `"${title}" is running again, so it was not moved.`);
      // The conversation resumes only in its own folder; a missing one stands in, empty, until /cd has moved the session out
      // and the jobs it leaves behind are stopped and removed (a process still in the folder could keep it from going away).
      const { result, left } = await folderTarget.withFolder(cwdFor(s), () => this.cdAndTidy(item, target, { keepJob }));
      if (result.fail) return fail(...result.fail);
      return { session: s, status: 'moved', row: result.row, left: left ? s.cwd : undefined, kept: result.kept };
    } catch (e) {
      return fail('failed', cliMessage(e));
    }
  }

  /**
   * Run /cd for `item` and wait until Claude Code lists the session in `target`; then tidy up. Resolves `{ row }` or
   * `{ fail: [kind, reason] }`. A saved session goes back to saved: the job /cd started is stopped (and waited for), then
   * removed; a /cd that fails or never completes takes the same way back (`dropStartedJobs`), except a job that waits for the user or is busy, which is left. When the caller opens the session in the panel (`keepJob`), it keeps the job: the hand-off stops it through the
   * same stopJob and removes it. A job is given to `claude rm` only when its state says it has no worktree of its own
   * (`claude rm` deletes that worktree); any other job stays listed, and `kept` counts it: `old` jobs of the session, and
   * the job the move `started` (then stopped), which leaves a saved session as a stopped Background row.
   */
  async cdAndTidy(item, target, { keepJob }) {
    const { session: s } = item;
    const title = titleOf(s);
    const wasBackground = item.rows.some((r) => r.kind === 'background');
    try {
      await this.deps.runClaude(['--resume', s.sessionId, '--bg', '--', `/cd ${target}`], cwdFor(s));
    } catch (err) {
      const left = await this.dropStartedJobs(item);
      if (!left) throw err;
      return { fail: ['failed', `${cliMessage(err)}; ${leftJobNote(left)}`] };
    }
    const row = await this.waitForTarget(s.sessionId, target);
    if (!row) {
      const left = await this.dropStartedJobs(item);
      const timedOut = `Claude Code did not move "${title}" within ${MOVE_TIMEOUT_MS / 1000} s`;
      return { fail: ['failed', left ? `${timedOut}; ${leftJobNote(left)}` : `${timedOut}.`] };
    }
    // A waiting job (`blocked`, status `waiting`, or `waitingFor` set: `model.stateOf`) needs something from the user, and `waitingFor`
    // is set only while a live process waits (https://code.claude.com/docs/en/agent-view, read 2026-12-21). So whatever it says, or does not say, the job is the user's to
    // answer (the folder dialog is the known case) and is never stopped and removed as a finished /cd job.
    if (model.stateOf(row) === 'waiting') {
      const why = /dialog/i.test(String(row.waitingFor))
        ? `"${title}" is waiting for you to approve the folder: attach to it (Attach to Terminal) and approve.`
        : 'its new job is blocked and Familiar left it as it is: attach to it (Attach to Terminal) to see what it needs.';
      return { fail: ['failed', why] };
    }
    const stale = wasBackground ? item.rows.filter((r) => r.id !== row.id) : keepJob ? [] : [row];
    const kept = { old: 0, started: 0 };
    for (const r of stale.filter((x) => x.kind === 'background' && ids.isJobId(x.id))) {
      if (r === row && model.isRunningJob(r) && !await this.deps.stopJob(r)) continue;
      if (!await sources.jobSharesFolder(host.configDir(), r.id)) {
        kept[r === row ? 'started' : 'old'] += 1;
        continue;
      }
      await this.deps.runJob('rm', r.id, cwdFor(r)).catch(() => undefined);
    }
    return { row, kept };
  }

  /**
   * After a /cd that failed or never showed the session in the target: stop (and wait for) and remove the jobs `--resume --bg`
   * started, so a saved session stays saved. Only for a session that was not a background job before the move, and never for
   * a job with a worktree of its own (`claude rm` would delete it). A job that waits for the user or is busy is the
   * user's (B-1, `needsTheUser`, like a waiting job in `cdAndTidy`): it is left as it is and the first such row is returned, so the failure
   * says so. Best effort: a problem here never hides the failure being reported. O(listed rows).
   */
  async dropStartedJobs(item) {
    const { session: s } = item;
    if (item.rows.some((r) => r.kind === 'background')) return undefined;
    const known = new Set(item.rows.map((r) => r.id));
    let left;
    try {
      const started = (await this.deps.agents.list()).filter((r) => r.sessionId === s.sessionId && r.kind === 'background' && ids.isJobId(r.id) && !known.has(r.id));
      for (const r of started) {
        if (needsTheUser(r)) {
          left = left || r;
          continue;
        }
        if (model.isRunningJob(r) && !await this.deps.stopJob(r)) continue;
        if (await sources.jobSharesFolder(host.configDir(), r.id)) await this.deps.runJob('rm', r.id, cwdFor(r));
      }
    } catch {
      // The move already failed and says why; a job that stays is listed in Background and can be removed there.
    }
    return left;
  }

  /**
   * Move `sessions` into folder `target` (absolute). Skips what cannot move (open in a chat panel here or in another window,
   * running in a terminal, already there, being handled) and says how many; asks once as `options.ask` says; moves with at
   * most four at a time; refreshes once at the end, after every move has settled (both lists: the listing is read afresh and
   * the Projects scan runs again). One session reports in its own words, several in one summary. A move only moves: it never
   * opens the session, unless the caller asks for it.
   * `options.here`: the target is this window's folder (wording); `options.open`: open a single moved session in the chat panel
   * (only the Open question's Move to This Project and `familiar.otherFolderOpen` = `move` ask for it);
   * `options.goneExplained`: the caller's own dialog already said the folder is gone, so that alone does not ask again.
   * Sessions whose folder is gone move one at a time (they may share the stand-in folder), the others up to four at a time.
   * `requested` is checked first (an existing real folder, no control or bidi characters) and its real path is what /cd gets:
   * every entry point (this window's folder, Move to Folder…, a drop, Move All) comes through here.
   */
  async moveMany(sessions, requested, { ask = 'running', here = false, open = false, goneExplained = false } = {}) {
    const { handoff } = this.deps;
    if (!requireTrust('Moving a session')) return;
    const checked = await folderTarget.resolveTarget(requested);
    if (!checked.ok) {
      notify.error(`Cannot move to that folder: ${checked.reason}.`);
      return;
    }
    const target = checked.folder;
    const single = sessions.length === 1;
    const byId = await this.liveRows(sessions, { maxAgeMs: single ? 0 : RECENT_LIST_MS });
    if (!byId) return;
    const { movable, skipped } = await this.holdBusy(this.classify(sessions, target, byId));
    if (!movable.length) {
      this.report([], skipped, target);
      return;
    }
    if (!await this.confirm(movable, target, { ask, here, goneExplained })) return;
    // The move is the work: a removal of these sessions that is still waiting is cancelled, whoever asked for the move.
    if (this.deps.claim) for (const m of movable) await this.deps.claim(m.session);
    const mine = movable.filter((m) => !handoff.handing.has(m.session.sessionId));
    for (const m of mine) handoff.handing.add(m.session.sessionId);
    let results;
    try {
      const one = (m) => this.moveOne(m, target, { keepJob: single && open });
      results = [
        ...await util.mapLimit(mine.filter((m) => !m.gone), CONCURRENCY, one),
        ...await util.mapLimit(mine.filter((m) => m.gone), 1, one),
      ];
    } finally {
      for (const m of mine) handoff.finish(m.session.sessionId);
      this.deps.refresh();
    }
    this.report(results, skipped, target);
    await this.keepPreviousFolders(results, target);
    const first = results[0];
    if (single && open && first && first.status === 'moved') await this.openHere({ ...first.row, name: first.session.name || (first.session.title ? undefined : first.row.name), title: first.session.title, cwd: target });
  }

  /**
   * Setting `familiar.move.addPreviousFolder` (user settings only, since it writes a project file): after a move, the
   * previous folders that still exist go to `permissions.additionalDirectories` of the target's `.claude/settings.local.json`,
   * so the sessions keep access to their files (core skips folders inside the target, folders that contain it, the home
   * folder and file-system roots). One write per move command; the user is told which folders were added, and when the
   * file is new and git does not ignore it. O(moved).
   */
  async keepPreviousFolders(results, target) {
    const setting = cfg().inspect('move.addPreviousFolder');
    if (!setting || setting.globalValue !== true) return;
    const previous = [...new Set(results.filter((r) => r.status === 'moved').map((r) => r.session.cwd))].filter((dir) => host.isDirectorySync(dir));
    if (!previous.length) return;
    try {
      const { file, added, created } = await settings.addAdditionalDirectories(target, previous);
      if (!added.length) return;
      const tracked = created && await this.gitWouldTrack(file, target);
      notify.info([
        `Added ${added.map(shown).join(', ')} to the working folders of this project in ${shown(file)}.`,
        ...(tracked ? ['That file is new and git does not ignore it: add it to .gitignore if it should not be committed.'] : []),
      ].join(' '));
    } catch (e) {
      notify.warn(`The previous folder was not added to the project's Claude Code settings: ${cliMessage(e)}`);
    }
  }

  /** True when `file` is in a git work tree and git would not ignore it (`git check-ignore` exits 1); false otherwise or when git is missing. */
  async gitWouldTrack(file, cwd) {
    try {
      // No fsmonitor hook and no index read: the target can be any folder, and its .git/config is not ours to run.
      await host.run(host.resolveProgram(undefined, 'git'), ['-c', 'core.fsmonitor=false', 'check-ignore', '-q', '--no-index', '--', file], { cwd, timeoutMs: GIT_TIMEOUT_MS });
      return false;
    } catch (e) {
      return e.code === 1;
    }
  }

  /** Tell the user the outcome: one session in its own words, several as one summary with the skipped and failed counts. */
  report(results, skipped, target) {
    const all = [...results, ...skipped.map((k) => ({ ...k, status: 'skipped' }))];
    const keptJobs = all.reduce((sum, r) => ({ old: sum.old + ((r.kept && r.kept.old) || 0), started: sum.started + ((r.kept && r.kept.started) || 0) }), { old: 0, started: 0 });
    const anyKept = keptJobs.old + keptJobs.started > 0;
    if (all.length === 1) {
      const [only] = all;
      const title = titleOf(only.session);
      const notes = [
        ...(only.left ? [`Its old folder, recreated for the move, could not be removed again (it is not empty or still in use): ${shown(only.left)}`] : []),
        ...(anyKept ? [keptJobsNote(keptJobs)] : []),
      ];
      if (only.status === 'moved' && notes.length) notify.info(`Moved "${title}" to ${shown(path.basename(target))}. ${notes.join(' ')}`);
      else if (only.status === 'moved') status(`moved "${title}" to ${shown(path.basename(target))}`);
      else if (only.status === 'failed') notify.error(`Could not move "${title}": ${only.reason}`);
      else if (only.kind === 'same') notify.info(only.reason);
      else notify.warn(only.reason);
      return;
    }
    const moved = all.filter((r) => r.status === 'moved').length;
    const failed = all.filter((r) => r.status === 'failed');
    const left = all.filter((r) => r.status === 'skipped');
    const parts = [`Moved ${moved} of ${plural(all.length, 'session')} to "${shown(path.basename(target) || target)}".`];
    if (left.length) parts.push(`Skipped ${left.length}: ${this.countByKind(left)}.`);
    if (failed.length) parts.push(`${failed.length} failed: ${failed[0].reason}`);
    const keptFolders = [...new Set(all.map((r) => r.left).filter(Boolean))];
    if (keptFolders.length) parts.push(`${plural(keptFolders.length, 'old folder')} recreated for the move could not be removed again (not empty or still in use): ${shown(keptFolders[0])}${keptFolders.length > 1 ? ' and more' : ''}.`);
    if (anyKept) parts.push(keptJobsNote(keptJobs));
    const message = parts.join(' ');
    if (failed.length) notify.warn(message);
    else notify.info(message);
  }

  /** `2 open in a chat panel or a terminal, 1 already there` for skipped results. */
  countByKind(left) {
    const label = { open: 'open in a chat panel or a terminal', same: 'already there', busy: 'being handled', invalid: 'without a valid id or folder', stuck: 'still running or did not stop', working: 'working or still running background tasks', unknown: 'with background tasks Familiar cannot read' };
    const counts = new Map();
    for (const r of left) counts.set(r.kind, (counts.get(r.kind) || 0) + 1);
    return [...counts].map(([kind, n]) => `${n} ${label[kind]}`).join(', ');
  }

  /**
   * Move to This Project: `s` into an open folder of this window. It only moves, and `options.open` also opens the session in the
   * chat panel afterwards (the Open question and `familiar.otherFolderOpen` = `move`). `options.click`: the trigger was a click on a
   * row (setting otherFolderOpen = move), so the first time asks to confirm.
   */
  async run(s, { click = false, goneExplained = false, open = false } = {}) {
    const title = model.labelOf(s);
    if (!ids.isSessionId(s.sessionId) || !ids.isAbsolutePath(s.cwd)) {
      notify.error(`"${text.forNotice(title)}" has no valid session id or folder, so it cannot be moved.`);
      return;
    }
    if (model.canOpenInPanel(s, folders())) {
      notify.info(`"${text.forNotice(title)}" already belongs to a folder of this window; open it from the list.`);
      return;
    }
    const target = await this.targetFolder();
    if (target) await this.moveMany([s], target, { ask: click ? 'click' : 'running', here: true, open, goneExplained });
  }

  /** Move to Folder…: ask for a folder and move `s` there; it is not opened afterwards, whatever the folder. */
  async runToFolder(s, { goneExplained = false } = {}) {
    const target = await this.pickFolder(s.cwd);
    if (!target) return;
    const here = folders().some((f) => model.sameFolder(f, target));
    await this.moveMany([s], target, { ask: 'running', here, goneExplained });
  }

  /**
   * Open the moved session, whose job (the row `/cd` listed in the new folder) may be alive: in the chat panel through the
   * hand-off, which stops that job first and removes it afterwards, or attached in a terminal when the Claude Code extension is missing.
   */
  async openHere(row) {
    const { handoff } = this.deps;
    if (hasClaudeExtension()) await handoff.handToPanel(row, undefined, { ownCdJob: row.id });
    else await handoff.openInTerminal(row);
  }
}

module.exports = { Moving, blockReason, CONFIRMED_KEY };
