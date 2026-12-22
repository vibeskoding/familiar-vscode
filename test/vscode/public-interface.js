'use strict';
// The public interface of the extension (docs/stability.md) as data: read from a manifest, compared with the committed
// snapshot `test/fixtures/public-interface.json`, and merged into it. Run `node test/vscode/public-interface.js --write` to
// add new ids to the snapshot; it only ever adds (a removal or a narrowing is a major change and is edited by hand).
const fs = require('fs');
const path = require('path');

const SNAPSHOT_FILE = path.resolve(__dirname, '..', 'fixtures', 'public-interface.json');
// Where VS Code lets a value be set when a setting names no scope (https://code.visualstudio.com/api/references/contribution-points: "If no `scope` is declared, the default is `window`", read 2026-12-21).
const DEFAULT_SCOPE = 'window';
const LISTS = ['commands', 'views', 'viewContainers', 'colors', 'contextKeys'];
const OWN_KEY = /(?<![\w.])familiar\.[A-Za-z][\w.]*/g;
const sorted = (values) => [...new Set(values)].sort();

/** Every `when` clause of the manifest. */
function whenClauses(contributes) {
  const menus = Object.values(contributes.menus || {}).flat();
  const views = Object.values(contributes.views || {}).flat();
  return [...menus, ...(contributes.viewsWelcome || []), ...views].map((e) => e.when).filter((w) => typeof w === 'string');
}

/**
 * What a setting accepts: its type, the closed value set or range when the manifest gives one, and its scope when it is not the
 * default `window`. Narrowing a scope (to `application` or `machine`) makes VS Code ignore the values users set in a workspace.
 */
function settingShape(property) {
  const shape = { type: property.type };
  if (property.scope && property.scope !== DEFAULT_SCOPE) shape.scope = property.scope;
  if (Array.isArray(property.enum)) shape.enum = [...property.enum];
  if (typeof property.minimum === 'number') shape.minimum = property.minimum;
  if (typeof property.maximum === 'number') shape.maximum = property.maximum;
  return shape;
}

/**
 * The public interface of `manifest`: command ids, setting keys with what they accept, view ids, view container ids, colour ids
 * and the context keys its `when` clauses read (an own key that is not a view id). O(size of the manifest).
 */
function describe(manifest) {
  const c = manifest.contributes;
  const views = Object.values(c.views || {}).flat().map((v) => v.id);
  const containers = Object.values(c.viewsContainers || {}).flat().map((v) => v.id);
  const own = new Set([...views, ...containers]);
  // A quoted string is a value (the webview type in `activeWebviewPanelId == 'familiar.panel'`), not a key.
  const keys = whenClauses(c).flatMap((w) => w.replace(/'[^']*'/g, "''").match(OWN_KEY) || []).filter((k) => !own.has(k));
  return {
    commands: sorted(c.commands.map((x) => x.command)),
    settings: Object.fromEntries(Object.keys(c.configuration.properties).sort().map((k) => [k, settingShape(c.configuration.properties[k])])),
    views: sorted(views),
    viewContainers: sorted(containers),
    colors: sorted((c.colors || []).map((x) => x.id)),
    contextKeys: sorted(keys),
  };
}

const show = (type) => (typeof type === 'string' ? type : JSON.stringify(type));

/** Problems with one setting: its type or scope changed, a value was dropped, or its accepted range got smaller. */
function settingProblems(key, was, now) {
  const out = [];
  // A type may be an array (`["string", "null"]`): compare by content, not by reference.
  if (JSON.stringify(was.type) !== JSON.stringify(now.type)) out.push(`setting ${key}: type ${show(was.type)} -> ${show(now.type)}`);
  const [wasScope, nowScope] = [was.scope || DEFAULT_SCOPE, now.scope || DEFAULT_SCOPE];
  if (wasScope !== nowScope) out.push(`setting ${key}: scope ${wasScope} -> ${nowScope}`);
  if (now.enum) for (const v of was.enum || []) if (!now.enum.includes(v)) out.push(`setting ${key}: value ${JSON.stringify(v)} removed`);
  if (!was.enum && now.enum) out.push(`setting ${key}: now accepts only ${JSON.stringify(now.enum)}`);
  if (was.minimum === undefined && now.minimum !== undefined) out.push(`setting ${key}: a minimum of ${now.minimum} was added`);
  else if (was.minimum !== undefined && now.minimum !== undefined && now.minimum > was.minimum) out.push(`setting ${key}: minimum ${was.minimum} -> ${now.minimum}`);
  if (was.maximum === undefined && now.maximum !== undefined) out.push(`setting ${key}: a maximum of ${now.maximum} was added`);
  else if (was.maximum !== undefined && now.maximum !== undefined && now.maximum < was.maximum) out.push(`setting ${key}: maximum ${was.maximum} -> ${now.maximum}`);
  return out;
}

/** `{ removed, added }` as readable lines: what `snapshot` lists that `now` lacks or narrows, and what `now` has beyond `snapshot`. */
function compare(snapshot, now) {
  const removed = [];
  const added = [];
  for (const list of LISTS) {
    const label = list.replace(/s$/, '');
    for (const id of snapshot[list]) if (!now[list].includes(id)) removed.push(`${label} ${id}`);
    for (const id of now[list]) if (!snapshot[list].includes(id)) added.push(`${label} ${id}`);
  }
  for (const [key, was] of Object.entries(snapshot.settings)) {
    if (!now.settings[key]) removed.push(`setting ${key}`);
    else removed.push(...settingProblems(key, was, now.settings[key]));
  }
  for (const [key, shape] of Object.entries(now.settings)) {
    if (!snapshot.settings[key]) added.push(`setting ${key}`);
    else for (const v of (shape.enum || []).filter((x) => !(snapshot.settings[key].enum || []).includes(x))) added.push(`setting ${key} value ${JSON.stringify(v)}`);
  }
  return { removed, added };
}

/** `snapshot` plus what `now` adds: ids and enum values are unioned, a range keeps its wider bound; nothing is ever dropped. */
function merge(snapshot, now) {
  const out = { commands: [], views: [], viewContainers: [], colors: [], contextKeys: [], settings: {} };
  for (const list of LISTS) out[list] = sorted([...snapshot[list], ...now[list]]);
  for (const key of sorted([...Object.keys(snapshot.settings), ...Object.keys(now.settings)])) {
    const was = snapshot.settings[key];
    const next = now.settings[key];
    if (!was) out.settings[key] = next;
    else if (!next) out.settings[key] = was;
    else {
      const shape = { type: was.type };
      if (was.scope) shape.scope = was.scope;
      if (was.enum && next.enum) shape.enum = [...was.enum, ...next.enum.filter((v) => !was.enum.includes(v))];
      if (was.minimum !== undefined && next.minimum !== undefined) shape.minimum = Math.min(was.minimum, next.minimum);
      if (was.maximum !== undefined && next.maximum !== undefined) shape.maximum = Math.max(was.maximum, next.maximum);
      out.settings[key] = shape;
    }
  }
  return out;
}

const readSnapshot = () => JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8'));
const writeSnapshot = (value) => fs.writeFileSync(SNAPSHOT_FILE, `${JSON.stringify(value, null, 2)}\n`);

if (require.main === module) {
  const now = describe(require(path.resolve(__dirname, '..', '..', 'package.json')));
  const base = fs.existsSync(SNAPSHOT_FILE) ? readSnapshot() : { commands: [], views: [], viewContainers: [], colors: [], contextKeys: [], settings: {} };
  const { added } = compare(base, now);
  if (process.argv.includes('--write')) {
    writeSnapshot(merge(base, now));
    process.stdout.write(added.length ? `Added to the snapshot:\n${added.map((a) => `  ${a}`).join('\n')}\nList them in docs/stability.md too.\n` : 'Nothing to add.\n');
  } else {
    process.stdout.write(added.length ? `Not in the snapshot yet (run with --write):\n${added.map((a) => `  ${a}`).join('\n')}\n` : 'The snapshot lists every id.\n');
  }
}

module.exports = { SNAPSHOT_FILE, describe, compare, merge, readSnapshot };
