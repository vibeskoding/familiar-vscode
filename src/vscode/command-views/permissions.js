'use strict';
// The /permissions view (docs/command-views.md): the mode, the default modes, the directories, and the allow, ask and deny rules of each settings
// file. A rule opens its Remove; Add rule takes the list, the file and the rule in three steps. Adding an allow rule and removing an ask or deny rule
// widen what runs without a question, so they ask first, naming the rule and the file.
const protocol = require('../../core/panel-protocol');
const data = require('../../core/command-data');
const { addToList, removeAt } = require('../../core/settings-edit');
const { copy, COPY } = require('../../core/panel-copy');
const { hasHidden, showHidden } = require('../../core/text');

const KINDS = Object.freeze(['allow', 'ask', 'deny']);
const SCOPES = Object.freeze(['local', 'project', 'user']);
const TONES = Object.freeze({ allow: 'ok', ask: 'warn', deny: 'error' });
const SHOWN_CHARS = 2000;
/** A permission rule: a tool name, optionally with its content in parentheses (permissions.md); one line, no control character. */
const RULE = /^[A-Za-z_][A-Za-z0-9_-]*(\(.*\))?$/;
const MAX_RULE = 4096;
const cut = (text) => String(text).slice(0, SHOWN_CHARS);
const modeName = (mode) => (Object.prototype.hasOwnProperty.call(COPY, `mode.${mode}`) ? copy(`mode.${mode}`) : mode);
const scopeChip = (scope) => ({ text: copy(`cmd.scope.short.${scope}`), tone: 'scope' });

/** A typed rule, trimmed, or undefined when it is not one. */
function cleanRule(text) {
  const rule = String(text || '').trim();
  // No hidden character and nothing the marks would change (a look-alike, an odd space): what is shown is what is written.
  return rule.length <= MAX_RULE && !hasHidden(rule) && showHidden(rule) === rule && RULE.test(rule) ? rule : undefined;
}

/** Whether a change widens what runs without a question. */
const widens = (change, kind) => (change === 'add' ? kind === 'allow' : kind !== 'allow');

async function list(cv, entry, saved, tone) {
  const { commands, edits } = cv;
  const at = await edits.place(entry);
  const files = await data.settingsFiles(at);
  const { rules, modes } = data.permissionsOf(files);
  const { mode } = commands.facts(entry);
  const now = [
    { label: copy('cmd.mode'), value: mode ? copy(`mode.${mode}`) : copy('cmd.unknown'), icon: 'shield-check' },
    ...modes.map((m) => ({ label: copy('cmd.permissions.default', { scope: copy(`cmd.scope.${m.scope}`) }), value: modeName(m.mode) })),
  ];
  const sections = KINDS.map((kind) => ({
    heading: copy(`cmd.permissions.${kind}`), tone: TONES[kind],
    rows: rules.filter((r) => r.kind === kind).map((r) => ({ label: cut(r.rule), mono: true, chips: [scopeChip(r.scope)], ...(at.writable ? { go: () => rule(cv, entry, r, edits.writes(at, r.scope, r.file)) } : {}) })),
  }));
  const started = !commands.starting(entry);
  return {
    note: saved || edits.readOnlyNote(at) || copy(rules.length ? 'perm.note' : 'cmd.permissions.none'), ...(tone ? { tone } : {}),
    sections: [{ rows: now }, await commands.dirsSection(entry, at.cwd), ...sections],
    buttons: [
      at.writable ? { label: copy('perm.add'), primary: true, go: () => pickKind(cv, entry) } : undefined,
      started ? { label: copy('cmd.permissions.mode'), primary: !at.writable, run: () => commands.post(entry, protocol.message('command.open', { target: 'mode' })) } : undefined,
      started && commands.canPickFolder(entry) ? { label: copy('cmd.permissions.addDir'), run: () => commands.pickFolder(entry) } : undefined,
      ...commands.openButtons(entry, at, files),
    ],
  };
}

/** Save `change` to `scope` (to the file `from` when it edits an entry read there), asking first when `ask`; then the list. */
async function change(cv, entry, { scope, edit, what, ask, label, back, from, removal }) {
  const { edits } = cv;
  const at = await edits.place(entry);
  const apply = () => edits.save(at, scope, edit, (note, tone) => list(cv, entry, note, tone), back, { from, removal });
  return ask ? edits.confirm({ change: what, where: { file: edits.fileOf(at, scope) }, label, apply, back }) : apply();
}

/**
 * One rule: where it is, and Remove when its file is one a change writes. The entry is found in that file by its place and checked against the text
 * shown. A removal that widens what runs asks, naming the rule, so it is offered only for a rule shown exactly as written (`exact`): one the redaction
 * masks or the marks change is removed in its settings file.
 */
function rule(cv, entry, r, removable) {
  const back = () => list(cv, entry);
  const edit = (json) => removeAt(json, ['permissions', r.kind], r.index, (value) => typeof value === 'string' && data.fingerprint(value) === r.fingerprint);
  const what = copy('perm.remove.what', { rule: r.rule, kind: copy(`cmd.permissions.${r.kind}`) });
  const hidden = removable && widens('remove', r.kind) && !r.exact;
  return {
    note: copy(hidden ? 'perm.remove.inFile' : `perm.kind.${r.kind}`),
    sections: [{ rows: [{ label: cut(r.rule), mono: true, chips: [scopeChip(r.scope)] }] }],
    buttons: [{ label: copy('ce.back'), go: back }, ...(removable && !hidden ? [{
      label: copy('perm.remove'), go: () => change(cv, entry, { scope: r.scope, edit, what, ask: widens('remove', r.kind), label: copy('perm.remove'), back: () => rule(cv, entry, r, removable), from: r.file, removal: true }),
    }] : [])],
  };
}

function pickKind(cv, entry) {
  return {
    note: copy('perm.add.kind'), sections: [{ rows: KINDS.map((kind) => ({ label: copy(`cmd.permissions.${kind}`), hint: copy(`perm.kind.${kind}`), go: () => pickScope(cv, entry, kind) })) }],
    buttons: [{ label: copy('ce.back'), go: () => list(cv, entry) }],
  };
}

function pickScope(cv, entry, kind) {
  return {
    note: copy('ce.scope.pick'), sections: [{ rows: SCOPES.map((scope) => ({ label: copy(`ce.scope.${scope}`), go: () => typeRule(cv, entry, kind, scope) })) }],
    buttons: [{ label: copy('ce.back'), go: () => pickKind(cv, entry) }],
  };
}

function typeRule(cv, entry, kind, scope, value = '', refused) {
  return {
    note: refused || copy('perm.add.rule', { kind: copy(`cmd.permissions.${kind}`), scope: copy(`cmd.scope.${scope}`) }), ...(refused ? { tone: 'error' } : {}),
    input: { label: copy('perm.rule'), placeholder: 'Bash(npm run test *)', value },
    sections: [],
    buttons: [{ label: copy('ce.back'), go: () => pickScope(cv, entry, kind) }, {
      label: copy('perm.add.go'), primary: true,
      go: (text) => {
        const clean = cleanRule(text);
        if (!clean) return typeRule(cv, entry, kind, scope, text, copy('perm.add.bad'));
        // A rule that widens is added here only when its question shows it exactly (printable ASCII, nothing masked): else in its settings file.
        if (widens('add', kind) && !data.shownExactly(clean)) return typeRule(cv, entry, kind, scope, text, copy('perm.add.notExact'));
        const what = copy('perm.add.what', { rule: clean, kind: copy(`cmd.permissions.${kind}`) });
        return change(cv, entry, { scope, edit: (json) => addToList(json, ['permissions', kind], clean), what, ask: widens('add', kind), label: copy('perm.add.go'), back: () => typeRule(cv, entry, kind, scope, text) });
      },
    }],
  };
}

module.exports = { permissionsView: (cv, entry) => list(cv, entry), cleanRule, widens };
