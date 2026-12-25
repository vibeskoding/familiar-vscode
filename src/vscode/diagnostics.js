'use strict';
// The CLI version probe: `claude --version` once per activation (and again when `familiar.claudePath` changes), kept in
// memory, with one notice per version outside the tested list. A failing probe is silent: the agents listing already reports a missing or broken CLI. And the command
// "Copy Diagnostics": what a bug report needs, put on the clipboard (no file, no network; docs/privacy.md lists it).
const os = require('os');
const vscode = require('vscode');
const notify = require('./notify');
const { cfg, configuredClaude, hasClaudeExtension } = require('./editor');
const { isTrusted } = require('./cli');
const { cliversion, diagnostics } = require('../core');
const { versionNotice } = require('../core/cli-features');

/** Global-state key of the versions the notice was shown for (a list, newest last); one notice per version, never repeated. */
const NOTICED_KEY = 'familiar.cliVersionNoticed';
/** Versions remembered: a user who switches between CLIs by `familiar.claudePath` is not told twice, and the list stays small. */
const MAX_NOTICED_VERSIONS = 20;

class CliProbe {
  /** `run()` resolves the output of `claude --version`; `memento` is the global state; `life` is the Lifecycle. */
  constructor({ life, memento, run }) {
    this.life = life;
    this.memento = memento;
    this.run = run;
    /** `{ ok, version, tested }` or `{ ok: false, code }`; undefined until the probe has finished. */
    this.result = undefined;
  }

  /**
   * Run the probe and show the notice when its version is untested and was not noticed before. Called at activation and when
   * the CLI path changes: a call while a probe runs asks for one more run after it (at most one probe in flight, and one
   * waiting however many changes came). Never rejects.
   */
  async start() {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.again = false;
        await this.probeOnce();
      } while (this.again && !this.life.disposed);
    } finally {
      this.running = false;
    }
  }

  /** One probe: keep its result and say once, per version, what an unverified one turns off. */
  async probeOnce() {
    const result = await cliversion.probeVersion(this.run);
    if (this.life.disposed) return;
    this.result = result;
    const notice = result.ok ? versionNotice(result.version) : undefined;
    if (!notice) return;
    const noticed = this.noticed();
    if (noticed.includes(result.version)) return;
    try {
      await this.memento.update(NOTICED_KEY, [...noticed, result.version].slice(-MAX_NOTICED_VERSIONS));
    } catch {
      return;
    }
    notify.info(notice);
  }

  /** The versions already announced; anything else stored under the key counts as none. */
  noticed() {
    const stored = this.memento.get(NOTICED_KEY);
    return Array.isArray(stored) ? stored.filter((v) => typeof v === 'string') : [];
  }
}

const COPIED = 'Familiar diagnostics copied to the clipboard.';
const COPY_FAILED = 'Could not copy the diagnostics to the clipboard.';

/** Every listed session: the agent rows, then the saved conversations that are not among them (by session id). O(n + m). */
function listedSessions(data) {
  const listed = new Set(data.sessions.map((s) => s.sessionId));
  return [...data.sessions, ...data.projects.filter((p) => !listed.has(p.sessionId))];
}

/** The facts of the report, read now. Of the sessions only their state is counted; nothing else of them is read. */
function gather({ context, probe, health, heartbeat, data }) {
  const properties = context.extension.packageJSON.contributes.configuration.properties;
  const claudePath = configuredClaude();
  return {
    familiar: context.extension.packageJSON.version,
    vscode: vscode.version,
    appName: vscode.env.appName,
    platform: os.platform(),
    arch: os.arch(),
    osRelease: os.release(),
    remote: vscode.env.remoteName,
    trusted: isTrusted(),
    officialExtension: hasClaudeExtension(),
    probe: probe.result,
    settings: diagnostics.settingValues(properties, (key) => cfg().get(key.slice('familiar.'.length))),
    claudePathSet: typeof claudePath === 'string' && claudePath.trim() !== '',
    counts: diagnostics.countByState(listedSessions(data)),
    lastErrorClass: health.lastErrorClass,
    heartbeat,
  };
}

/** Copy the report to the clipboard and say so in one notice. Never rejects. */
async function copyDiagnostics(deps) {
  try {
    await vscode.env.clipboard.writeText(diagnostics.buildReport(gather(deps)));
  } catch {
    notify.error(COPY_FAILED);
    return;
  }
  notify.info(COPIED);
}

module.exports = { CliProbe, NOTICED_KEY, copyDiagnostics, COPIED, COPY_FAILED };
