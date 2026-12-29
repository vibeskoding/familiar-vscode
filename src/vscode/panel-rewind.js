'use strict';
// Rewind from a sent message (rewind-screen.js): the page asks, confirms in its own dialog, and the confirmed choice is driven through the
// CLI's dialog. Afterwards the message and what followed leave the list (the CLI writes nothing until the next prompt; panel-rewound.js keeps the cut)
// and the message's text and files go back into the composer. A reason is always given.
const protocol = require('../core/panel-protocol');
const { firstLine, sameLine } = require('../core/rewind-screen');
const { splitImageMentions } = require('../core/message-images');

const same = (raw, other) => sameLine(firstLine(other || ''), firstLine(raw));

class PanelRewind {
  /** `transcripts` (PanelTranscripts), `rewound` (RewoundWatch), `input` (PanelInput), `composer` (PanelComposer), `post(entry, message)`. */
  constructor({ transcripts, rewound, input, composer, post }) {
    Object.assign(this, { transcripts, rewound, input, composer, post });
  }

  register(router) {
    router.on('transcript.rewind', (entry, msg) => this.ask(entry, msg).catch(() => this.result(entry, msg, 'failed')))
      .on('transcript.rewindRun', (entry, msg) => this.run(entry, msg).catch(() => this.result(entry, msg, 'failed')));
    return this;
  }

  result(entry, { epoch, item }, result) {
    if (!entry.disposed) this.post(entry, protocol.message('transcript.rewindResult', { epoch, item, result }));
  }

  /** Why a rewind cannot start now, or undefined. */
  refusal(entry) {
    if (!entry.state.sessionId || !entry.live) return 'noLive';
    if (!this.input || typeof this.input.rewindSupported !== 'function' || !this.input.rewindSupported()) return 'unsupported';
    return entry.working ? 'busy' : undefined;
  }

  async ask(entry, msg) {
    const tx = this.transcripts.current(entry, msg);
    const facts = tx && await tx.session.rewindFacts(msg.item, same);
    if (!facts || entry.disposed) return;
    const reason = this.refusal(entry);
    this.post(entry, protocol.message('transcript.rewindAsk', {
      epoch: msg.epoch, item: msg.item, text: splitImageMentions(facts.raw).text || firstLine(facts.raw), later: facts.later, edits: facts.edits, ready: !reason, ...(reason ? { reason } : {}),
    }));
  }

  /** One rewind of a tab at a time; the watch of the terminal leaves the dialog it drives alone. */
  async run(entry, msg) {
    if (entry.rewinding) return this.result(entry, msg, 'busy');
    entry.rewinding = true;
    try {
      return await this.drive(entry, msg);
    } finally {
      entry.rewinding = false;
    }
  }

  async drive(entry, msg) {
    const tx = this.transcripts.current(entry, msg);
    const facts = tx && await tx.session.rewindFacts(msg.item, same);
    if (!facts) return this.result(entry, msg, 'changed');
    const refused = this.refusal(entry);
    if (refused) return this.result(entry, msg, refused);
    const outcome = await this.input.rewind(entry.state.sessionId, { first: firstLine(facts.raw), skip: facts.sameLater, choice: msg.choice });
    if (outcome !== 'done') return this.result(entry, msg, outcome);
    if (msg.choice !== 'code') {
      // The files are read from the entry before it leaves the list.
      await this.composer.restore(entry, msg.item);
      await this.rewound.apply(entry, facts);
    }
    return this.result(entry, msg, 'done');
  }
}

module.exports = { PanelRewind };
