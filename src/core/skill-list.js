'use strict';
// The skills the /skills view lists (no `vscode` import): personal ones under the config folder and, in a trusted folder, the project's, each with
// the visibility the settings give it (skills.md, "Override skill visibility from settings", read 2026-12-25). Only the frontmatter at the top of
// each SKILL.md is read, through one handle that follows no link; nothing in a skill is run. Complexity: O(skills) folder reads, each bounded.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { filesWithin, realpathNoShare } = require('./safe-path');
const { showHiddenProse } = require('./text');

/**
 * The `skillOverrides` values in the order the CLI cycles them; a skill with no entry is `on` (skills.md and settings-reference.md, read 2026-12-25).
 * The CLI's menu labels `user-invocable-only` "user-only"; that label is not a value. A value the CLI does not know reads as `unknown`.
 */
const STATES = Object.freeze(['on', 'name-only', 'user-invocable-only', 'off']);
/** States in which Claude may load a skill by itself: moving into one of them from another asks first. */
const SEEN_BY_MODEL = new Set(['on', 'name-only']);
/** A skill name as a settings key: what the CLI accepts as a command name. */
const NAME = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
/** The frontmatter is at the top: this much of a SKILL.md is read, however long the file. */
const HEAD_BYTES = 64 * 1024;
const NOFOLLOW = fs.constants.O_NOFOLLOW || 0;

/** The first HEAD_BYTES of `file` as text, or undefined; a link is not followed. */
async function headOf(file, fsApi) {
  let handle;
  try {
    handle = await fsApi.promises.open(file, fs.constants.O_RDONLY | NOFOLLOW | (fs.constants.O_NONBLOCK || 0));
    if (!(await handle.stat()).isFile()) return undefined;
    const buffer = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0);
    return buffer.toString('utf8', 0, bytesRead);
  } catch {
    return undefined;
  } finally {
    if (handle) await handle.close().catch(() => undefined);
  }
}

const unquote = (value) => {
  const v = value.trim();
  return /^(["']).*\1$/.test(v) ? v.slice(1, -1) : v;
};

/**
 * The top-level `key: value` pairs of a YAML frontmatter block, enough for `name`, `description` and the switches: a folded (`>`) or literal (`|`)
 * value, or one left empty, takes the indented lines under it. Anything else YAML can say is not needed here. O(text).
 */
function frontmatter(text) {
  const found = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text || ''));
  if (!found) return {};
  const out = {};
  const lines = found[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const pair = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/.exec(lines[i]);
    if (!pair) continue;
    let value = pair[2];
    if (/^[>|][-+]?$/.test(value.trim()) || !value.trim()) {
      const parts = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) parts.push(lines[(i += 1)].trim());
      value = parts.join(' ');
    }
    out[pair[1]] = unquote(value);
  }
  return out;
}

/**
 * The skills of one folder: `[{ name, description, source, fixed }]`. The folder is followed link by link before it is listed (a `skills` folder can
 * be a link to a share, and on Windows listing it sends the user's credentials there), and the folder it really is gets listed.
 */
async function skillsIn(folder, source, roots, { fsApi, p }) {
  const dir = await realpathNoShare(folder, roots, { fsApi, p }).catch(() => undefined);
  if (!dir) return [];
  const entries = await fsApi.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => p.join(dir, e.name, 'SKILL.md'));
  const reachable = await filesWithin(files, roots, { fsApi, p });
  const read = await Promise.all(reachable.map(async (file) => ({ file, head: await headOf(file, fsApi) })));
  return read.filter((r) => r.head !== undefined).map(({ file, head }) => {
    const meta = frontmatter(head);
    const folder = p.basename(p.dirname(file));
    const name = NAME.test(meta.name || '') ? meta.name : folder;
    return { name, description: showHiddenProse(meta.description || ''), source, fixed: meta['disable-model-invocation'] === 'true' };
  }).filter((s) => NAME.test(s.name));
}

/** The visibility each settings file gives, later files over earlier ones (user, project, local). `(name) => state`. O(entries). */
function overridesOf(files) {
  const merged = new Map();
  for (const { json } of files) {
    const table = json && json.skillOverrides;
    if (table === null || typeof table !== 'object' || Array.isArray(table)) continue;
    for (const [name, state] of Object.entries(table)) merged.set(name, STATES.includes(state) ? state : 'unknown');
  }
  return (name) => merged.get(name) || 'on';
}

/**
 * Personal skills, then the project's (trusted folders only), each `{ name, description, source: 'personal'|'project', fixed, state }` in name order.
 * `files` are the settings files (command-data.js `settingsFiles`). A personal skill wins over a project one of the same name, as the CLI orders them.
 */
async function skillsOf({ configDir, cwd, trusted = false, files = [], fsApi = fs, p = path, home = os.homedir() }) {
  const personal = await skillsIn(p.join(configDir, 'skills'), 'personal', [configDir, home], { fsApi, p });
  const project = cwd && trusted === true ? await skillsIn(p.join(cwd, '.claude', 'skills'), 'project', [cwd, home], { fsApi, p }) : [];
  const state = overridesOf(files);
  const seen = new Set();
  return [...personal, ...project].filter((s) => !seen.has(s.name) && seen.add(s.name))
    .map((s) => ({ ...s, state: state(s.name) })).sort((a, b) => a.name.localeCompare(b.name));
}

/** Whether moving a skill from `from` to `to` lets Claude load it when it could not before. */
const widens = (from, to) => SEEN_BY_MODEL.has(to) && !SEEN_BY_MODEL.has(from);

module.exports = { STATES, SEEN_BY_MODEL, NAME, frontmatter, skillsOf, overridesOf, widens };
