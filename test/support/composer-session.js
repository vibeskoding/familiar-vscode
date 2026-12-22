'use strict';
// The one builder of a `composer.session` payload for tests (page, stand-in and unit tests): every field of the schema with a neutral value, so a
// field added to the schema is added here once and no unrelated test breaks. A test names only what it cares about in `extra`.
const DEFAULTS = Object.freeze({
  live: true, working: false, readOnly: false, holder: null, mode: 'default', modes: ['default', 'plan'], modePending: false, modeNext: 'plan', modeNeedsConfirm: false,
  model: 'Opus 5.6', modelKey: 'claude-opus-5-6', modelRaw: 'claude-opus-5-6', ultracode: null, efforts: ['low', 'medium', 'high', 'xhigh', 'max'], effort: 'high', tokens: null, compacting: false, ownCompactions: [], agents: 0, tasks: 0, ctx: null, ctxWords: null, ringAt: 50, clock: { visible: false, state: 'hidden', minutes: null, ttl: null }, ttlSetting: null, ttlSupported: true, ttlLocked: false,
  drift: false, version: '2.0.0', agentVersion: '2.1.353', testedVersion: '2.1.353',
});

/** The payload (no `type`, no `v`) with `extra` over the defaults. O(1). */
const composerSession = (extra = {}) => ({ ...DEFAULTS, ...extra });

module.exports = { composerSession, DEFAULTS };
