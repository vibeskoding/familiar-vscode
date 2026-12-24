'use strict';
// The messages of the Agents pane, the inline transcript of an Agent row and the background command output (no `vscode` import),
// added to the tables of panel-protocol.js with one spread each. The page never sends a path or a session id: a pane row is named by its
// opaque `ref`, and an Agent row of the transcript by the id of its tool call (an id the transcript already shows). An unknown ref or id
// is ignored. No inbound schema holds a nested object (open item O-1 of the E2 decisions).
const REF = { string: 24 };
const CALL_ID = { string: 80 };
const REV = { int: [0, 2147483647] };
const COUNT = { int: [0, 2147483647] };
/** Transport bounds only (a message array needs one); each is far above anything a real session reaches. */
const MAX_ROWS = 100000;
const MAX_CALLS = 1000;
const MAX_SUB_ITEMS = 2000;
/** The host-to-page ceiling of one string: a prompt or a report is sent whole. */
const MAX_TEXT = 67108864;
/** The most bytes of one command output the host reads and sends (a sanity bound against a runaway file; the file stays whole on disk). */
const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;
const STATE = { enum: ['running', 'done', 'failed', 'stopped', 'unknown', 'working', 'idle', 'input'] };
const KIND = { enum: ['main', 'agent', 'command'] };

/** Webview to host. */
const AGENTS_INBOUND = Object.freeze({
  'agents.open': { open: 'boolean' },
  'agents.detail': { ref: REF },
  'agents.transcript': { ref: CALL_ID },
  'agents.output': { ref: REF, bytes: { optional: { int: [1, MAX_OUTPUT_BYTES] } } },
  'agents.sub': { id: CALL_ID, before: { optional: COUNT } },
  'agents.trace': { ref: REF, before: { optional: COUNT } },
});

const ROW = {
  ref: REF, kind: KIND, depth: { int: [0, 64] }, label: { string: 300 }, task: { string: 600 }, state: STATE,
  tokens: { optional: COUNT }, tools: { optional: COUNT }, ms: { optional: { int: [0, 9007199254740991] } },
  last: { optional: { string: 600 } }, exit: { optional: { int: [0, 999] } }, bg: { optional: 'boolean' }, model: { optional: { string: 80 } }, ctx: { optional: COUNT },
};

/** Host to webview. */
const AGENTS_OUTBOUND = Object.freeze({
  /** `section: 'tasks'`: open scrolled to the Background tasks section (the footer's tasks chip). */
  'agents.show': { section: { optional: { enum: ['tasks'] } } },
  'agents.rows': { rev: REV, rows: { array: { shape: ROW }, max: MAX_ROWS }, running: COUNT },
  'agents.detail': {
    ref: REF, prompt: { nullable: { string: MAX_TEXT } }, report: { nullable: { string: MAX_TEXT } }, reportAt: { optional: { int: [0, 9007199254740991] } },
    agentType: { string: 300 }, model: { optional: { string: 80 } }, mode: { optional: { enum: ['background'] } }, total: COUNT, canOpen: 'boolean', canStop: 'boolean',
  },
  'agents.traceRows': { ref: REF, state: { enum: ['ok', 'none'] }, total: COUNT, from: COUNT, rows: { array: 'object', max: MAX_CALLS } },
  'agents.outputText': { ref: REF, state: { enum: ['ok', 'none', 'gone'] }, text: { string: MAX_OUTPUT_BYTES }, bytes: COUNT, size: COUNT, more: 'boolean' },
  'agents.subItems': {
    id: CALL_ID, state: { enum: ['ok', 'none'] }, total: COUNT, from: COUNT,
    items: { array: { shape: { k: { enum: ['user', 'text', 'call'] }, text: { string: MAX_TEXT }, kind: { optional: { string: 24 } }, state: { optional: { enum: ['pending', 'done', 'failed'] } }, cut: { optional: 'boolean' } } }, max: MAX_SUB_ITEMS },
  },
});

module.exports = { AGENTS_INBOUND, AGENTS_OUTBOUND, MAX_ROWS, MAX_CALLS, MAX_SUB_ITEMS, MAX_TEXT, MAX_OUTPUT_BYTES };
