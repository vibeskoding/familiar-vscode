'use strict';
// The composer's status row on the host side: the git branch of the session's folder (live, from the repository's `HEAD` through the editor's
// file watcher), the pull request tied to that branch (asked of `gh`, asynchronously, for a trusted folder only), and the counts of running agents
// and background tasks (read once a second while the panel is seen, so the footer chip follows them). Nothing here blocks: every read is awaited
// off the message handlers, every failure leaves the last facts, and each post is made only when what the page shows changed. The page names an
// action ("copy", "pr"); the branch name and the URL stay here.
// Complexity: a tick is O(bytes added to the transcripts) plus O(agents); a branch read is O(depth of the folder).
const vscode = require('vscode');
const { copy } = require('../core/panel-copy');
const panelProtocol = require('../core/panel-protocol');
const panelTrust = require('../core/panel-trust');
const { NOOP } = require('./lifecycle');

const TICK_MS = 1000;
const MAX_AGE_MS = 500;

/** `{ agents, tasks }` running in `rows` (the Agents pane's rows). O(n). */
function countsOf(rows) {
  let agents = 0;
  let tasks = 0;
  for (const row of rows) {
    if (row.state !== 'running') continue;
    if (row.kind === 'agent') agents += 1;
    else if (row.kind === 'command') tasks += 1;
  }
  return { agents, tasks };
}

class PanelStatus {
  /**
   * `panels`: `{ post(entry, message) }`; `git`: a `GitInfo`; `agentRows(entry, maxAgeMs)` resolves the Agents pane's rows; `folders()` the open
   * folders; `onCounts(entry)` is called when the number of running agents or background tasks changed; `tickMs` the counts' refresh period.
   */
  constructor({ panels, git, agentRows, folders = () => [], onCounts = NOOP, tickMs = TICK_MS }) {
    this.panels = panels;
    this.git = git;
    this.agentRows = agentRows;
    this.folders = folders;
    this.onCounts = onCounts;
    this.tickMs = tickMs;
  }

  state(entry) {
    if (!entry.status) entry.status = { timer: undefined, watch: undefined, watchCwd: undefined, watching: false, branch: undefined, pr: null, gitSig: '', counts: { agents: 0, tasks: 0 }, busy: false };
    return entry.status;
  }

  /** Add the handler of the page's `composer.git` message to `router`. */
  register(router) {
    router.on('composer.git', (entry, msg) => this.act(entry, msg.action));
    return this;
  }

  // ---------- agents ----------

  /** `{ agents, tasks }` now; a read that fails gives the last counts. */
  async read(entry, maxAgeMs = MAX_AGE_MS) {
    const rows = await this.agentRows(entry, maxAgeMs).catch(() => undefined);
    if (!rows) return this.state(entry).counts;
    const counts = countsOf(rows);
    this.state(entry).counts = counts;
    return counts;
  }

  /** One tick: read, and ask for a full refresh when a count changed (the footer chip, the status row and the menu take them). */
  async tick(entry) {
    const st = this.state(entry);
    if (st.busy || entry.disposed) return;
    st.busy = true;
    try {
      const before = st.counts;
      const read = await this.read(entry);
      if (read.agents !== before.agents || read.tasks !== before.tasks) await this.onCounts(entry);
    } finally {
      st.busy = false;
    }
  }

  /** Run the once-a-second count read while the panel is seen. */
  start(entry) {
    const st = this.state(entry);
    this.stop(entry);
    if (entry.disposed) return;
    st.timer = setInterval(() => this.tick(entry).catch(NOOP), this.tickMs);
  }

  stop(entry) {
    const st = this.state(entry);
    if (st.timer !== undefined) clearInterval(st.timer);
    st.timer = undefined;
  }

  // ---------- git ----------

  /** The page is ready (or rebuilt): it has none of the facts, so forget what was posted, and read both. */
  async onReady(entry) {
    const st = this.state(entry);
    st.gitSig = '';
    await this.pushGit(entry);
    this.watch(entry).catch(NOOP);
  }

  /** Follow `HEAD` of the repository of the session's folder; one watcher per panel, replaced when the folder changes. */
  async watch(entry) {
    const st = this.state(entry);
    const cwd = entry.state.cwd;
    if (st.watchCwd === cwd && (st.watch || st.watching)) return;
    st.watchCwd = cwd;
    if (st.watch) st.watch.dispose();
    st.watch = undefined;
    if (!cwd) return;
    st.watching = true;
    const watch = await this.git.watch(cwd, () => this.pushGit(entry));
    st.watching = false;
    if (entry.disposed || st.watchCwd !== cwd) watch.dispose();
    else st.watch = watch;
  }

  /** Whether the pull request may be asked for: the folder is trusted by the window and so are the repository's own folders (its configuration can name commands). */
  async prAllowed(cwd) {
    const trust = panelTrust.folderTrust(cwd, { workspaceTrusted: vscode.workspace.isTrusted, folders: this.folders() });
    if (trust !== panelTrust.TRUSTED) return false;
    const repo = await this.git.repo(cwd);
    return Boolean(repo) && panelTrust.dirsTrusted([repo.root, repo.gitDir], this.folders());
  }

  /** Read the branch and post it with the pull request kept for it; ask for the pull request in the background and post again when it came. */
  async pushGit(entry) {
    const st = this.state(entry);
    const cwd = entry.state.cwd;
    if (entry.disposed) return;
    const branch = cwd ? await this.git.branch(cwd) : undefined;
    if (entry.disposed) return;
    const named = branch && !branch.detached ? branch.name : undefined;
    let pr = null;
    if (named) {
      const kept = this.git.cachedPr(cwd, named);
      if (kept !== undefined) pr = kept;
      else this.askPr(entry, cwd, named).catch(NOOP);
    }
    st.branch = branch;
    st.pr = pr;
    const sig = JSON.stringify([branch, pr && [pr.number, pr.state]]);
    if (sig === st.gitSig) return;
    st.gitSig = sig;
    this.panels.post(entry, panelProtocol.message('composer.git', { branch: branch || null, pr: pr ? { number: pr.number, state: pr.state } : null }));
  }

  async askPr(entry, cwd, branch) {
    if (!await this.prAllowed(cwd)) return;
    await this.git.pr(cwd, branch);
    const now = this.state(entry);
    if (!entry.disposed && entry.state.cwd === cwd && now.branch && now.branch.name === branch) await this.pushGit(entry);
  }

  /** A click on the branch (copy its name) or the pull request (open it in the browser). */
  async act(entry, action) {
    const st = this.state(entry);
    if (action === 'copy' && st.branch) {
      await vscode.env.clipboard.writeText(st.branch.name);
      this.panels.post(entry, panelProtocol.message('composer.notice', { text: copy('cmp.git.copied'), tone: 'info' }));
    } else if (action === 'pr' && st.pr) await vscode.env.openExternal(vscode.Uri.parse(st.pr.url));
  }

  drop(entry) {
    const st = this.state(entry);
    this.stop(entry);
    st.watchCwd = undefined;
    if (st.watch) st.watch.dispose();
    st.watch = undefined;
  }
}

module.exports = { PanelStatus, countsOf, TICK_MS };
