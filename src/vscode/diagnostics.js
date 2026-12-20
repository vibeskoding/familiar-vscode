'use strict';
// The CLI version probe: `claude --version` once per activation, kept in memory, with one notice per version outside the
// tested list. A failing probe is silent: the agents listing already reports a missing or broken CLI.
const notify = require('./notify');
const { cliversion } = require('../core');

/** Global-state key of the last version the notice was shown for; one notice per version, never repeated. */
const NOTICED_KEY = 'familiar.cliVersionNoticed';

class CliProbe {
  /** `run()` resolves the output of `claude --version`; `memento` is the global state; `life` is the Lifecycle. */
  constructor({ life, memento, run }) {
    this.life = life;
    this.memento = memento;
    this.run = run;
    /** `{ ok, version, tested }` or `{ ok: false, code }`; undefined until the probe has finished. */
    this.result = undefined;
  }

  /** Run the probe once and show the notice when its version is untested and was not noticed before. Never rejects. */
  async start() {
    const result = await cliversion.probeVersion(this.run);
    if (this.life.disposed) return;
    this.result = result;
    if (!result.ok || result.tested || this.memento.get(NOTICED_KEY) === result.version) return;
    try {
      await this.memento.update(NOTICED_KEY, result.version);
    } catch {
      return;
    }
    notify.info(cliversion.untestedNotice(result.version));
  }
}

module.exports = { CliProbe, NOTICED_KEY };
