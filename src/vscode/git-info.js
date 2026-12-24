'use strict';
// The git branch and pull request of a session's folder for the composer's status row. The branch is read from the repository's files
// (`core/git-head.js`, no `git` process) and re-read when the editor's file watcher reports a change of that repository's `HEAD`, so a checkout
// shows at once and nothing polls. The pull request comes from `gh` (`core/pr-lookup.js`) only for a trusted folder and only when asked. Every
// watcher is disposed with its subscription. Complexity: O(depth) per branch read; one watcher per subscription.
const vscode = require('vscode');
const gitHead = require('../core/git-head');
const host = require('../core/host');
const { PrLookup } = require('../core/pr-lookup');
const { NOOP } = require('./lifecycle');

/** Changes of `HEAD` come in bursts (git writes a lock file, then renames it): one re-read per burst. */
const DEBOUNCE_MS = 150;

class GitInfo {
  /** `lookup` is a `PrLookup` (a seam for tests); `debounceMs` the burst window. */
  constructor({ lookup, debounceMs = DEBOUNCE_MS, ghPath = () => undefined } = {}) {
    this.lookup = lookup || new PrLookup({ run: host.run, program: () => host.resolveProgram(ghPath(), 'gh') });
    this.debounceMs = debounceMs;
  }

  /** `{ branch: { name, detached }, linked }` of the repository that holds `cwd`, or undefined (not a repository). */
  state(cwd) {
    return gitHead.readState(cwd).catch(() => undefined);
  }

  /** `{ root, gitDir }` of the repository that holds `cwd`, or undefined. */
  repo(cwd) {
    return gitHead.findRepo(cwd).catch(() => undefined);
  }

  /** The kept pull request of the branch: a value, null (none), or undefined (not asked or expired). */
  cachedPr(cwd, branch) {
    return this.lookup.cached(cwd, branch);
  }

  /** Ask for the pull request of the branch (a caller that checked trust only); never rejects. */
  pr(cwd, branch) {
    return this.lookup.lookup(cwd, branch);
  }

  /**
   * Call `onChange` after `HEAD` of the repository that holds `cwd` changes. Resolves a disposable; when `cwd` is not in a repository it
   * resolves one that does nothing. A repository created later is not noticed until the next subscription.
   */
  async watch(cwd, onChange) {
    const repo = await gitHead.findRepo(cwd).catch(() => undefined);
    if (!repo) return { dispose: NOOP };
    const dir = repo.gitDir;
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(dir), 'HEAD'));
    let timer;
    const fire = () => {
      clearTimeout(timer);
      timer = setTimeout(() => Promise.resolve(onChange()).catch(NOOP), this.debounceMs);
    };
    const subscriptions = [watcher.onDidChange(fire), watcher.onDidCreate(fire), watcher.onDidDelete(fire)];
    return {
      dispose() {
        clearTimeout(timer);
        for (const s of subscriptions) s.dispose();
        watcher.dispose();
      },
    };
  }
}

module.exports = { GitInfo, DEBOUNCE_MS };
