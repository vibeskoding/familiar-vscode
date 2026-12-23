'use strict';
// The header's folder and git tags, and the composer's counts, on the host side: the session's folder (home-relative, with its absolute path for the tooltip),
// the git branch of that folder (live, from the repository's `HEAD` through the editor's
// file watcher), the pull request tied to that branch (asked of `gh`, asynchronously, for a trusted folder only), and the counts of running agents
// and background tasks (read once a second while the panel is seen, so the footer chip follows them). Nothing here blocks: every read is awaited
// off the message handlers, every failure leaves the last facts, and each post is made only when what the page shows changed. The page names an
// action ("copy", "pr"); the branch name and the URL stay here.
// Complexity: a tick is O(bytes added to the transcripts) plus O(agents); a branch read is O(depth of the folder).
const os = require('os');
const vscode = require('vscode');
const { folderOf } = require('../core/current-folder');
const { dirParts } = require('../core/header-dir');
const { copy } = require('../core/panel-copy');
const panelProtocol = require('../core/panel-protocol');
const panelTrust = require('../core/panel-trust');
const { NOOP } = require('./lifecycle');

const TICK_MS = 1000;
const MAX_AGE_MS = 500;
/** The footer waits this long for the counts; a longer read (the first one of a session with many agents) posts them when it ends. */
const READ_WAIT_MS = 150;

/** Whether `promise` settles within `ms`. */
async function settlesWithin(promise, ms) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, ms, false); });
  const done = await Promise.race([promise.then(() => true), late]);
  clearTimeout(timer);
  return done;
}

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
   * folders; `onCounts(entry)` is called when the number of running agents or background tasks changed; `tickMs` the counts' refresh period;
   * `readWaitMs` how long `read` waits for the counts before it gives the last ones.
   */
  constructor({ panels, git, agentRows, folders = () => [], onCounts = NOOP, tickMs = TICK_MS, readWaitMs = READ_WAIT_MS }) {
    this.panels = panels;
    this.git = git;
    this.agentRows = agentRows;
    this.folders = folders;
    this.onCounts = onCounts;
    this.tickMs = tickMs;
    this.readWaitMs = readWaitMs;
  }

  state(entry) {
    if (!entry.status) entry.status = { timer: undefined, watch: undefined, watchCwd: undefined, watching: false, branch: undefined, pr: null, gitSig: '', counts: { agents: 0, tasks: 0 }, late: false, busy: false, dirSig: '', prKey: undefined };
    return entry.status;
  }

  /** Add the handler of the page's `header.act` message (a click on the folder or a git tag) to `router`. */
  register(router) {
    router.on('header.act', (entry, msg) => this.act(entry, msg.action));
    return this;
  }

  // ---------- agents ----------

  /**
   * `{ agents, tasks }` now; a read that fails gives the last counts. A read that takes long (every file of a session, once) never holds the
   * footer: the last counts are given at once and `onCounts` is called when the new ones differ.
   */
  async read(entry, maxAgeMs = MAX_AGE_MS) {
    const st = this.state(entry);
    const reading = this.agentRows(entry, maxAgeMs).then((rows) => {
      if (rows) st.counts = countsOf(rows);
    }, NOOP);
    if (await settlesWithin(reading, this.readWaitMs)) return st.counts;
    const given = st.counts;
    if (!st.late) {
      st.late = true;
      reading.then(() => {
        st.late = false;
        if (!entry.disposed && (st.counts.agents !== given.agents || st.counts.tasks !== given.tasks)) return this.onCounts(entry);
        return undefined;
      }).catch(NOOP);
    }
    return given;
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
    st.dirSig = '';
    this.pushDir(entry);
    await this.pushGit(entry);
    this.watch(entry).catch(NOOP);
  }

  /** The folder changed (the session's rows named it after the panel opened): show it and its git tags at once, and follow its `HEAD`. */
  async onFolder(entry) {
    this.pushDir(entry);
    await this.pushGit(entry);
    this.watch(entry).catch(NOOP);
  }

  /** The tab came to the front: read the branch again, and the pull request when the kept answer is older than its time to live. */
  onShown(entry) {
    this.pushGit(entry).catch(NOOP);
  }

  /** Post the session's folder as the header shows it, when it changed. */
  pushDir(entry) {
    const st = this.state(entry);
    if (entry.disposed) return;
    const dir = dirParts(folderOf(entry), { home: os.homedir() });
    const sig = JSON.stringify(dir);
    if (sig === st.dirSig) return;
    st.dirSig = sig;
    this.panels.post(entry, panelProtocol.message('header.dir', { dir }));
  }

  /** Follow `HEAD` of the repository of the session's folder; one watcher per panel, replaced when the folder changes. */
  async watch(entry) {
    const st = this.state(entry);
    const cwd = folderOf(entry);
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
    const cwd = folderOf(entry);
    if (entry.disposed) return;
    const state = cwd ? await this.git.state(cwd) : undefined;
    // The session moved while this folder was read: the read for the new folder posts, this one must not overwrite it.
    if (entry.disposed || folderOf(entry) !== cwd) return;
    const branch = state ? state.branch : undefined;
    const named = branch && !branch.detached ? branch.name : undefined;
    let pr = null;
    if (named) {
      const kept = this.git.cachedPr(cwd, named);
      // While the kept answer is being renewed the tag stays as it was (never a flicker), as long as it is the same folder and branch.
      if (kept !== undefined) pr = kept;
      else {
        if (st.prKey === `${cwd}\0${named}`) pr = st.pr;
        this.askPr(entry, cwd, named).catch(NOOP);
      }
    }
    st.branch = branch;
    st.pr = pr;
    st.prKey = named ? `${cwd}\0${named}` : undefined;
    const tree = state && state.tree;
    const sig = JSON.stringify([branch, tree, pr && [pr.number, pr.status]]);
    if (sig === st.gitSig) return;
    st.gitSig = sig;
    this.panels.post(entry, panelProtocol.message('header.git', { branch: branch || null, tree: tree || null, pr: pr ? { number: pr.number, state: pr.status } : null }));
  }

  async askPr(entry, cwd, branch) {
    if (!await this.prAllowed(cwd)) return;
    await this.git.pr(cwd, branch);
    const now = this.state(entry);
    if (!entry.disposed && folderOf(entry) === cwd && now.branch && now.branch.name === branch) await this.pushGit(entry);
  }

  /** A click on the folder (show it in the file manager: only the session's own folder, never a path from the page), the branch (copy its name) or the pull request (open it in the browser). */
  async act(entry, action) {
    const st = this.state(entry);
    if (action === 'reveal') {
      const dir = dirParts(folderOf(entry), { home: os.homedir() });
      if (dir) await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(dir.full));
    } else if (action === 'copy' && st.branch) {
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
