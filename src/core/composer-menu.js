'use strict';
// The command menu of the composer (no `vscode` import; FC-MNU-01 to 10, parity rows P2-088 to P2-098, P2-328, P2-330): which rows
// exist, in which section, and what each does. The host builds the rows (labels, hints, values and state included) and the page only
// draws them and posts the row id back; the host looks the id up here, so a page cannot ask for an action that is not in the table.
// A row has one action: `command` (a slash command of the session's own list, sent through the input channel; a command that opens a
// TUI dialog hands that step to the terminal, DV-3), `local` (the page does it: attach, mention, slash, pickers), `host` (the
// extension does it: terminal, settings, links) or `event` (a typed event for the epic that owns the feature; the row is disabled with
// "Coming soon" until that epic says it handles the event).
const { copy } = require('./panel-copy');

/**
 * The rows that draw a switch at the right (FC-MNU-04, FC-CMP-04). `facts.switches[id]` is true or false only when the state was read (the transcript's
 * confirmation line or the CLI's settings file); any other value means unknown, and the row says so (`on: null`) instead of showing Off. The Focus
 * view state belongs to the page, which draws it itself. A row that has an `unknownCommand` runs it, and the CLI shows the real state.
 */
const SWITCHES = new Set(['workflows', 'fast', 'fallback', 'focus']);

const SECTION_IDS = Object.freeze(['context', 'session', 'model', 'custom', 'settings', 'account', 'support']);

/** `[sectionId, rows]`: a row is `{ id, icon, label, hint?, action }`; `label` and `hint` are copy keys. Row counts: 2, 8, 5, 10, 3, 3, 3 (FC-MNU-02, 0.3); the Session section has one more, Decisions (the digest, 2026-12-22). */
const ROWS = Object.freeze({
  context: [
    { id: 'attach', icon: 'attach', label: 'menu.attach', action: { local: 'attach' } },
    { id: 'mention', icon: 'mention', label: 'menu.mention', action: { local: 'mention' } },
    { id: 'shell', icon: 'terminal', label: 'menu.shell', hint: 'menu.shell.hint', action: { local: 'shell' } },
  ],
  session: [
    { id: 'rewind', icon: 'discard', label: 'menu.rewind', hint: 'menu.rewind.hint', action: { command: 'rewind' } },
    { id: 'bookmarks', icon: 'bookmark', label: 'menu.bookmarks', hint: 'menu.bookmarks.hint', action: { local: 'bookmarks' } },
    { id: 'export', icon: 'export', label: 'menu.export', hint: 'menu.export.hint', action: { host: 'export' } },
    { id: 'clear', icon: 'trash', label: 'menu.clear', hint: 'menu.clear.hint', action: { host: 'clear' } },
    { id: 'compact', icon: 'fold', label: 'menu.compact', hint: 'menu.compact.hint', action: { command: 'compact' } },
    { id: 'agents', icon: 'hubot', label: 'menu.agents', hint: 'menu.agents.hint', action: { event: 'agents' } },
    { id: 'digest', icon: 'checklist', label: 'menu.digest', hint: 'menu.digest.hint', action: { event: 'digest' } },
    { id: 'btw', icon: 'comment', label: 'menu.btw', hint: 'menu.btw.hint', action: { event: 'sideQuestion' } },
  ],
  model: [
    { id: 'model', icon: 'robot', label: 'menu.model', action: { local: 'model' } },
    { id: 'effort', icon: 'dashboard', label: 'menu.effort', action: { local: 'effort' } },
    { id: 'workflows', icon: 'play', label: 'menu.workflows', hint: 'menu.workflows.hint', action: { host: 'ultracode' } },
    { id: 'fast', icon: 'rocket', label: 'menu.fast', action: { command: 'fast' } },
    { id: 'fallback', icon: 'shield', label: 'menu.fallback', action: { host: 'fallback' } },
  ],
  custom: [
    { id: 'mcp', icon: 'plug', label: 'menu.mcp', hint: 'menu.mcp.hint', action: { command: 'mcp' } },
    { id: 'plugins', icon: 'extensions', label: 'menu.plugins', action: { command: 'plugin' } },
    { id: 'slash', icon: 'terminal-cmd', label: 'menu.slash', action: { local: 'slash' } },
    { id: 'hooks', icon: 'symbol-event', label: 'menu.hooks', action: { command: 'hooks' } },
    { id: 'instr', icon: 'book', label: 'menu.instr', hint: 'menu.instr.hint', action: { command: 'memory' } },
    { id: 'memory', icon: 'database', label: 'menu.memory', hint: 'menu.memory.hint', action: { command: 'memory' } },
    { id: 'styles', icon: 'list-unordered', label: 'menu.styles', hint: 'menu.styles.hint', action: { command: 'output-style' } },
    { id: 'perms', icon: 'shield', label: 'menu.perms', action: { command: 'permissions' } },
    { id: 'sandbox', icon: 'shield', label: 'menu.sandbox', hint: 'menu.sandbox.hint', action: { command: 'sandbox' } },
    { id: 'terminal', icon: 'terminal', label: 'menu.terminal', action: { host: 'terminal' } },
  ],
  settings: [
    { id: 'extSettings', icon: 'gear', label: 'menu.extSettings', action: { host: 'settings' } },
    { id: 'focus', icon: 'list-unordered', label: 'menu.focus', hint: 'menu.focus.hint', action: { local: 'focus' } },
  ],
  account: [
    { id: 'usage', icon: 'graph', label: 'menu.usage', action: { command: 'usage' } },
    { id: 'signin', icon: 'info', label: 'menu.signin.note', action: { note: true } },
  ],
  support: [
    { id: 'status', icon: 'info', label: 'menu.status', hint: 'menu.status.hint', action: { command: 'status' } },
    { id: 'help', icon: 'question', label: 'menu.help', action: { host: 'help' } },
    { id: 'report', icon: 'issues', label: 'menu.report', action: { host: 'report' } },
  ],
});

/** The row definition of `id` and its section, or undefined. O(rows). */
function find(id) {
  for (const section of SECTION_IDS) {
    const row = ROWS[section].find((r) => r.id === id);
    if (row) return { ...row, section };
  }
  return undefined;
}

/**
 * The menu as the page draws it: `[{ id, label, rows: [{ id, icon, label, hint, value, state, local }] }]`. `handled` is a Set of event names
 * whose epic exists; `facts` is `{ agents, runs, model, effort, live, working, readOnly, drift, planUsage }` (`planUsage`: the last known figure of the plan limits, or ''). Every command of the table is one the input
 * channel may send (input-commands.js), so a command row is always enabled except Compact, which follows the reasons of FC-CMP-14 and shows
 * the reason as its hint; an event row nobody handles is disabled with "Coming soon". O(rows).
 */
function build({ handled = new Set(), facts = {} }) {
  const sections = SECTION_IDS.map((section) => ({
    id: section,
    label: copy(`menu.sec.${section}`),
    rows: ROWS[section].map((r) => rowOf(r, { handled, facts })).filter(Boolean),
  }));
  const support = sections.find((s) => s.id === 'support');
  if (facts.drift) support.rows.unshift({ id: 'drift', icon: 'info', label: copy('menu.drift'), hint: '', value: '', state: 'enabled', local: 'drift' });
  return sections;
}

/**
 * What the CLI's snapshot says about the toggles (`facts.caps`, from cli-capabilities.js `togglesOf`) and the effort levels of the current model (`facts.efforts`): a row for
 * something the CLI or the account does not offer is hidden (Ultracode, the flagged-message switch, the effort slider of a model without effort) or disabled with its reason
 * (Fast mode). Without a snapshot every row shows as before.
 */
function gate(def, facts) {
  const caps = facts.caps;
  if (def.id === 'workflows' && caps && !caps.ultracode) return { hide: true };
  if (def.id === 'fallback' && caps && !caps.fallback) return { hide: true };
  if (def.id === 'effort' && ((caps && !caps.effort) || (Array.isArray(facts.efforts) && facts.efforts.length === 0))) return { hide: true };
  // Fast mode is our addition (the reference has no such row): shown only when the CLI offers it for the current model, disabled with the reason when the account cannot use it.
  if (def.id === 'fast' && (!caps || !caps.fast.listed)) return { hide: true };
  if (def.id === 'fast' && !caps.fast.available) return { reason: copy(caps.fast.reason ? 'menu.fast.account' : 'menu.fast.model') };
  return {};
}

function rowOf(def, { handled, facts }) {
  const gated = gate(def, facts);
  if (gated.hide) return undefined;
  if (gated.reason) return { id: def.id, icon: def.icon, label: copy(def.label), hint: gated.reason, value: '', state: 'disabled', local: '', switch: true, on: null };
  const row = { id: def.id, icon: def.icon, label: copy(def.label), hint: def.hint ? copy(def.hint) : '', value: '', state: 'enabled', local: '' };
  const known = SWITCHES.has(def.id) && facts.switches && typeof facts.switches[def.id] === 'boolean';
  if (SWITCHES.has(def.id)) Object.assign(row, { switch: true, on: known ? facts.switches[def.id] : null });
  if (def.unknownCommand && !known) return row;
  if (def.action.note) return { ...row, state: 'note' };
  if (def.action.local) row.local = def.action.local;
  if (def.id === 'model') row.value = facts.model || '';
  if (def.id === 'usage') row.value = facts.planUsage || '';
  if (def.id === 'effort') row.label = facts.effort ? copy('menu.effort', { level: copy(`cmp.effort.${facts.effort}`) }) : copy('cmp.effort');
  if (def.id === 'agents' && facts.agents > 0) row.value = String(facts.agents);
  if (def.id === 'digest' && facts.digest > 0) row.value = String(facts.digest);
  if (def.action.event && !handled.has(def.action.event)) return { ...row, state: 'disabled', hint: copy('menu.hint.soon') };
  return def.id === 'compact' ? compactRow(row, facts) : row;
}

/** Compact conversation is off for an ended or read-only session (FC-CMP-14); while the agent works it is queued, never blocked. */
function compactRow(row, facts) {
  if (!facts.live || facts.readOnly) return { ...row, state: 'disabled', hint: copy('cmp.ctx.off') };
  return facts.working ? { ...row, hint: copy('cmp.ctx.queued') } : row;
}

module.exports = { SECTION_IDS, ROWS, find, build };
