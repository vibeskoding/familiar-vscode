'use strict';
// The /mcp view (docs/command-views.md): the servers of user, local and project scope with transport, host or program, approval and on or off. A
// server opens its actions: turn on, turn off and reconnect are typed into the session as `/mcp enable|disable|reconnect <name>` (documented to act
// without the CLI's screen); a project server is approved or rejected in the local settings file; Remove runs `claude mcp remove`; Add HTTP server runs
// `claude mcp add --transport http`. Turning on, approving, removing and adding ask first. A name that is not plain is shown and never typed or passed.
const data = require('../../core/command-data');
const { addToList, removeFromList } = require('../../core/settings-edit');
const { copy } = require('../../core/panel-copy');
const { short } = require('../command-edits');
const { plainText, asciiHost } = require('../../core/plugin-list');

/** An MCP server name that is safe to type into the session and to pass as an argument: no space, no option, no control character. */
const NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;
/** `/mcp enable all` acts on every server (commands.md): a server of that name is never typed. */
const RESERVED = /^all$/i;
/** Whether `name` may be typed or passed as a server name. */
const actsOn = (name) => typeof name === 'string' && NAME.test(name) && !RESERVED.test(name);
const SCOPES = Object.freeze(['local', 'project', 'user']);
const APPROVAL_TONES = Object.freeze({ approved: 'ok', rejected: 'error', pending: 'warn' });
const MAX_URL = 8192;
const scopeChip = (scope) => ({ text: copy(`cmd.scope.short.${scope}`), tone: 'scope' });

/** A typed server address: an http or https URL on one line, with no hidden or look-alike character and an ASCII host, or undefined. */
function cleanUrl(text) {
  const value = String(text || '').replace(/^[ \t]+|[ \t]+$/g, '');
  if (!value || value.length > MAX_URL || /[\s\u0000-\u001f\u007f]/.test(value) || !plainText(value) || !asciiHost(value)) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? value : undefined;
  } catch {
    return undefined;
  }
}

/** An address as a confirmation shows it: scheme, host and path, never the user part, the query or the fragment, which can hold a secret. */
function shownUrl(value) {
  const url = new URL(value);
  return `${url.protocol}//${url.host}${url.pathname}`;
}

/** Whether an address has a part `shownUrl` leaves out (a user part, a query or a fragment). */
const hasHiddenPart = (value) => {
  const url = new URL(value);
  return Boolean(url.username || url.password || url.search || url.hash);
};

/** The first settings file other than the local one whose `disabledMcpjsonServers` names `name`, as the user reads it, or undefined. */
function rejectedElsewhere(edits, at, files, name) {
  const local = edits.pathOf(at, 'local');
  const found = files.find((f) => f.file !== local && f.json && Array.isArray(f.json.disabledMcpjsonServers) && f.json.disabledMcpjsonServers.includes(name));
  return found ? short(found.file) : undefined;
}

async function list(cv, entry, saved, tone) {
  const { edits } = cv;
  const at = await edits.place(entry);
  const files = await data.settingsFiles(at);
  const servers = await data.mcpServers({ ...at, files });
  const rows = servers.map((s) => ({
    label: s.name, hint: s.target, icon: s.transport === 'stdio' ? 'cv-server' : 'globe',
    chips: [{ text: s.transport }, ...(s.disabled ? [{ text: copy('cmd.off'), tone: 'muted' }] : []), ...(s.approval ? [{ text: copy(`cmd.mcp.${s.approval}`), tone: APPROVAL_TONES[s.approval] }] : []), scopeChip(s.scope)],
    ...(at.writable && actsOn(s.key) ? { go: () => detail(cv, entry, s, rejectedElsewhere(edits, at, files, s.key)) } : {}),
  }));
  return {
    note: saved || edits.readOnlyNote(at) || copy(rows.length ? 'mcp.note' : 'cmd.mcp.none'), ...(tone ? { tone } : {}),
    sections: [{ rows }],
    buttons: [...(at.writable ? [{ label: copy('mcp.add'), go: () => pickScope(cv, entry) }] : []), cv.commands.inTerminal(entry, 'mcp', 'cmd.mcp.open')],
  };
}

/** Type `/mcp <verb> <name>` into the session, asking first when `ask`; then the list with what was typed. */
function typed(cv, entry, s, verb, ask, back) {
  const line = `mcp ${verb} ${s.key}`;
  const apply = async () => {
    const { note, tone } = await cv.edits.typed(entry, line);
    return list(cv, entry, note, tone);
  };
  if (!ask) return apply();
  return cv.edits.confirm({ change: copy(`mcp.${verb}.what`, { name: s.name }), where: { command: `/${line}` }, label: copy(`mcp.${verb}`), apply, back });
}

/** Approve or reject a project server in the local settings file, as the CLI's approval dialog does. */
async function approve(cv, entry, s, yes, back) {
  const { edits } = cv;
  const at = await edits.place(entry);
  const [into, out] = yes ? ['enabledMcpjsonServers', 'disabledMcpjsonServers'] : ['disabledMcpjsonServers', 'enabledMcpjsonServers'];
  const edit = (json) => {
    const added = addToList(json, [into], s.key);
    if (added && added.reason) return added;
    const removed = removeFromList(added || json, [out], s.key);
    if (removed && removed.reason) return removed;
    return removed || added;
  };
  const apply = () => edits.save(at, 'local', edit, (note, tone) => list(cv, entry, note, tone), back);
  // Rejecting narrows; approving lets the server's program run, and is offered only for an entry whose every value the question shows as written
  // (command-data.js `reviewOf`), so it always asks. At the click the entry is read again and approved only when its whole raw entry is the same.
  if (!yes) return apply();
  const checked = async () => {
    const now = (await data.mcpServers({ ...at, files: await data.settingsFiles(at) })).find((x) => x.scope === 'project' && x.key === s.key);
    return now && now.review && now.fingerprint === s.fingerprint ? apply() : edits.message(copy('mcp.approve.changed', { name: s.name }), back, 'error');
  };
  const { transport, rows } = s.review;
  const details = { heading: copy(transport === 'stdio' ? 'mcp.review.stdio' : 'mcp.review.remote'), rows: rows.map((r) => ({ label: r.text, hint: copy(`mcp.field.${r.field}`, r), mono: true, whole: true })) };
  return edits.confirm({ change: copy('mcp.approve.what', { name: s.name, transport }), where: { file: edits.fileOf(at, 'local') }, label: copy('mcp.approve'), apply: checked, back, details });
}

/** Remove a server with `claude mcp remove <name> --scope <scope>`, after the confirmation. */
async function remove(cv, entry, s, back) {
  const { edits } = cv;
  const at = await edits.place(entry);
  const args = ['mcp', 'remove', s.key, '--scope', s.scope];
  return edits.confirm({
    change: copy('mcp.remove.what', { name: s.name }), where: { command: `claude ${args.join(' ')}` }, label: copy('mcp.remove'), back,
    apply: async () => {
      const result = await edits.cli(at, args);
      // The CLI's output can repeat what it removed; the note is fixed text.
      return result.ok ? list(cv, entry, copy('mcp.removed', { name: s.key })) : edits.message(result.reason, back, 'error');
    },
  });
}

/** Whether Approve is offered: a pending or rejected project server that no other file rejects, whose whole entry the question can show. */
const approvable = (s, blocked) => Boolean(s.approval && s.approval !== 'approved' && !blocked && !s.ambiguous && s.review);

/** Why a project server that is not approved has no Approve here, or undefined. */
function approvalHint(s, blocked) {
  if (blocked) return copy('mcp.rejectedIn', { file: blocked });
  if (s.approval === 'approved') return undefined;
  if (s.ambiguous) return copy('mcp.ambiguous');
  return s.review ? undefined : copy('mcp.approveInTerminal');
}

/**
 * One server: on or off, reconnect, approval for a project server, Remove. `blocked` is a file other than the local one that rejects it: a reject in
 * any file wins (mcp.md), so Approve there would change nothing and is not offered.
 */
function detail(cv, entry, s, blocked) {
  const back = () => list(cv, entry);
  const here = () => detail(cv, entry, s, blocked);
  const started = !cv.commands.starting(entry);
  const rows = [
    { label: copy('mcp.transport'), value: s.transport },
    ...(s.target ? [{ label: copy('mcp.target'), value: s.target, monoValue: true }] : []),
    { label: copy('plugin.scope'), value: copy(`cmd.scope.${s.scope}`) },
    ...(s.approval ? [{ label: copy('mcp.approval'), value: copy(`cmd.mcp.${s.approval}`), ...(approvalHint(s, blocked) ? { hint: approvalHint(s, blocked) } : {}) }] : []),
  ];
  const go = (label, fn) => ({ label: copy(label), go: fn });
  return {
    note: copy(started ? 'mcp.detail' : 'mcp.detail.starting'),
    sections: [{ heading: s.name, rows }],
    buttons: [
      go('ce.back', back),
      ...(s.disabled ? [go('mcp.enable', () => typed(cv, entry, s, 'enable', true, here))] : [go('mcp.disable', () => typed(cv, entry, s, 'disable', false, here)), go('mcp.reconnect', () => typed(cv, entry, s, 'reconnect', false, here))]),
      ...(approvable(s, blocked) ? [go('mcp.approve', () => approve(cv, entry, s, true, here))] : []),
      ...(s.approval && s.approval !== 'rejected' ? [go('mcp.reject', () => approve(cv, entry, s, false, here))] : []),
      go('mcp.remove', () => remove(cv, entry, s, here)),
    ],
  };
}

function pickScope(cv, entry) {
  return {
    note: copy('mcp.add.scope'), sections: [{ rows: SCOPES.map((scope) => ({ label: copy(`mcp.scope.${scope}`), go: () => typeName(cv, entry, scope) })) }],
    buttons: [{ label: copy('ce.back'), go: () => list(cv, entry) }],
  };
}

function typeName(cv, entry, scope, value = '', refused) {
  return {
    note: refused || copy('mcp.add.name'), ...(refused ? { tone: 'error' } : {}), input: { label: copy('mcp.name'), placeholder: 'docs', value }, sections: [],
    buttons: [{ label: copy('ce.back'), go: () => pickScope(cv, entry) }, {
      label: copy('mcp.next'), primary: true, go: (text) => (actsOn(text.trim()) ? typeUrl(cv, entry, scope, text.trim()) : typeName(cv, entry, scope, text, copy('mcp.add.badName'))),
    }],
  };
}

function typeUrl(cv, entry, scope, name, value = '', refused) {
  const back = () => typeUrl(cv, entry, scope, name, value);
  return {
    note: refused || copy('mcp.add.url'), ...(refused ? { tone: 'error' } : {}), input: { label: copy('mcp.url'), placeholder: 'https://mcp.example.com/mcp', value }, sections: [],
    buttons: [{ label: copy('ce.back'), go: () => typeName(cv, entry, scope, name) }, {
      label: copy('mcp.add.go'), primary: true,
      go: async (text) => {
        const url = cleanUrl(text);
        if (!url) return typeUrl(cv, entry, scope, name, text, copy('mcp.add.badUrl'));
        // .mcp.json is shared with the repository: an address with a part that can hold a secret is not written there.
        if (scope === 'project' && hasHiddenPart(url)) return typeUrl(cv, entry, scope, name, text, copy('mcp.add.secretInProject'));
        const { edits } = cv;
        const at = await edits.place(entry);
        const args = ['mcp', 'add', '--transport', 'http', '--scope', scope, name, url];
        return edits.confirm({
          change: copy(hasHiddenPart(url) ? 'mcp.add.whatHidden' : 'mcp.add.what', { name, url: shownUrl(url) }), where: { command: `claude mcp add --transport http --scope ${scope} ${name} ${shownUrl(url)}` }, label: copy('mcp.add.go'), back,
          apply: async () => {
            const result = await edits.cli(at, args);
            return result.ok ? list(cv, entry, copy('mcp.added', { name })) : edits.message(result.reason, back, 'error');
          },
        });
      },
    }],
  };
}

module.exports = { mcpView: (cv, entry) => list(cv, entry), cleanUrl, shownUrl, actsOn };
