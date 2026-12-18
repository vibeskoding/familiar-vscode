'use strict';
// Pure helpers of Familiar: no `vscode` import, so `node --test` covers them.
const path = require('path');

const MS_PER_MINUTE = 60000;
const MS_PER_DAY = 86400000;
const MINUTES_PER_HOUR = 60;
const HOURS_SHOWN_AS_HOURS = 48;
const HOURS_PER_DAY = 24;
const UNGROUPED = 'Ungrouped';

// Bullets (prompter 2026-12-19). Colour = state: blue = in a chat panel, yellow = needs input, spinning blue = working,
// green = completed, bright red = stopped or failed, white = saved conversation. A session outside this window's folders
// is purple when its folder contains one of them (they overlap) and bright orange when it is unrelated (prompter 2026-12-19). Shape = process: a full dot while it runs, a ring once it stopped or the supervisor retired it.
const STATES = {
  panel: { label: 'In chat panel', icon: 'circle-filled', color: 'charts.blue' },
  waiting: { label: 'Needs input', icon: 'circle-filled', color: 'terminal.ansiBrightYellow' },
  working: { label: 'Working', icon: 'loading~spin', color: 'charts.blue' },
  done: { label: 'Completed', icon: 'circle-filled', color: 'charts.green' },
  stopped: { label: 'Stopped or failed', icon: 'circle-filled', color: 'familiar.failed' },
  saved: { label: 'Saved conversation', icon: 'circle-filled', color: 'foreground' },
};
const RING = 'circle-outline';

const END_STATE = { done: 'done', failed: 'stopped', waiting: 'waiting' };
const QUESTION_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode']);

/** State key of a session: open in a chat panel, a background state, or how a saved conversation ended. */
function stateOf(s) {
  if (!s) return 'saved';
  if (s.inPanel || s.inOtherWindow) return 'panel';
  if (s.kind !== 'background') return END_STATE[s.endState] || 'saved';
  if (s.status === 'waiting' || s.waitingFor || s.state === 'blocked') return 'waiting';
  if (s.state === 'working' || s.status === 'busy') return 'working';
  if (s.state === 'failed' || s.state === 'stopped') return 'stopped';
  if (s.state === 'done') return 'done';
  return s.pid ? 'working' : 'stopped';
}

const OUTSIDE = { label: 'Folder not open in this window', icon: 'circle-filled', color: 'familiar.otherFolder' };
const OVERLAP = { label: 'Parent folder of this window\'s folder', icon: 'circle-filled', color: 'charts.purple' };

/** Where a session's folder lies: `inside` an open folder, `overlap` (it contains one), or `outside` (unrelated). */
function relationOf(s, folders) {
  if (!s || !s.cwd || !folders || !folders.length || isInside(s.cwd, folders)) return 'inside';
  return folders.some((f) => isInside(f, [s.cwd])) ? 'overlap' : 'outside';
}

/** Bullet of a session: its state colour inside this window's folders, purple when overlapping, bright orange when unrelated; a ring once its process is gone. */
function iconOf(s, folders) {
  const relation = relationOf(s, folders);
  const base = relation === 'overlap' ? OVERLAP : relation === 'outside' ? OUTSIDE : STATES[stateOf(s)];
  const noProcess = Boolean(s) && !s.pid && (s.kind === 'background' || Boolean(s.endState));
  const ring = noProcess && base.icon === 'circle-filled';
  return ring ? { ...base, icon: RING } : base;
}

/** The last real turn in a transcript chunk: a user or assistant message, not meta lines or slash-command echoes. */
function lastTurn(text) {
  const lines = String(text || '').split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    let o;
    try {
      o = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (!o || (o.type !== 'user' && o.type !== 'assistant') || o.isSidechain || o.isMeta) continue;
    const c = o.message && o.message.content;
    if (o.type === 'user' && typeof c === 'string' && /^<(command-|local-command)/.test(c)) continue;
    return o;
  }
  return undefined;
}

/**
 * How a saved conversation ended, from the tail of its transcript: `done` (Claude finished its turn), `waiting` (it
 * asked a question that was never answered) or `failed` (the turn never finished: an API error, a tool call without
 * its result, a prompt or tool result without a reply, or an interrupt). Undefined when no turn is found.
 */
function endStateOf(text) {
  const o = lastTurn(text);
  if (!o) return undefined;
  if (o.type === 'user') return 'failed';
  if (o.isApiErrorMessage) return 'failed';
  const content = o.message && Array.isArray(o.message.content) ? o.message.content : [];
  const tools = content.filter((b) => b && b.type === 'tool_use');
  if (!tools.length) return 'done';
  return tools.some((t) => QUESTION_TOOLS.has(t.name)) ? 'waiting' : 'failed';
}

/** Stable key of a conversation across renames, moves and restarts. */
function keyOf(s) {
  return String(s.sessionId || s.id || `pid:${s.pid}`);
}

/** Label: the session name, else its title, else its id, else its folder. */
function labelOf(s) {
  return s.name || s.title || s.id || path.basename(s.cwd || '') || 'session';
}

/** First non-empty line of `text`, without markdown emphasis, whitespace collapsed. */
function firstLine(text) {
  if (typeof text !== 'string') return '';
  const line = text.split('\n').map((l) => l.trim()).find(Boolean) || '';
  return line.replace(/\*\*|__|`/g, '').replace(/^[#>*-]+\s*/, '').replace(/\s+/g, ' ').trim();
}

/** One-line summary from a background job's state file: the open question, the result once done, else the detail. */
function summaryOf(job) {
  if (!job || typeof job !== 'object') return '';
  const result = firstLine(job.output && job.output.result);
  if (job.state === 'blocked' && job.needs) return firstLine(job.needs);
  if (job.state === 'done' && result) return result;
  return firstLine(job.detail) || result || firstLine(job.needs);
}

/** Last-activity time in epoch ms: the transcript's last write, else the job's last update, else the start. */
function recency(s) {
  for (const v of [s.lastActivity, s.updatedAt, s.startedAt]) if (Number.isFinite(v)) return v;
  return 0;
}

/** Last activity shown to the user: now while Claude is working, else `recency`. */
function lastActive(s, now = Date.now()) {
  return s.status === 'busy' || s.state === 'working' ? now : recency(s);
}

/** Short age such as `5m`, `13h` or `3d`. */
function age(ms, now = Date.now()) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const minutes = Math.max(0, Math.round((now - ms) / MS_PER_MINUTE));
  if (minutes < MINUTES_PER_HOUR) return `${minutes}m`;
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  if (hours < HOURS_SHOWN_AS_HOURS) return `${hours}h`;
  return `${Math.floor(hours / HOURS_PER_DAY)}d`;
}

/** Local time with its UTC offset, e.g. `2026-12-19 02:10 +07:00`. */
function localStamp(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  const offset = -d.getTimezoneOffset();
  const abs = Math.abs(offset);
  const sign = offset >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())} `
    + `${sign}${pad(Math.floor(abs / MINUTES_PER_HOUR))}:${pad(abs % MINUTES_PER_HOUR)}`;
}

/** Parse ccrew's `YYYY-MM-DD HH:MM +HH:MM` into epoch ms. */
function parseStamp(text) {
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) ([+-]\d{2}:\d{2})$/.exec(String(text || '').trim());
  return m ? Date.parse(`${m[1]}T${m[2]}:00${m[3]}`) : NaN;
}

/** Row description, shown after the title: `· <how long ago it was last active>` (`· 1m`, `· 12h`, `· 7d`). */
function describe(s, now = Date.now()) {
  const ago = age(lastActive(s, now), now);
  return ago ? `· ${ago}` : '';
}

/** Plain-text tooltip with every known field. */
function tooltip(s, now = Date.now()) {
  const last = lastActive(s, now);
  const rows = [
    ['name', labelOf(s)], ['state', STATES[stateOf(s)].label], ['summary', s.summary], ['first prompt', firstLine(s.firstPrompt)],
    ['folder', s.cwd], ['session', s.sessionId], ['background id', s.kind === 'background' ? s.id : ''],
    ['process', s.pid ? `pid ${s.pid}${s.inOtherWindow ? ' (another VS Code window)' : ''}` : (s.kind === 'background' ? 'not running (restarts when opened)' : '')],
    ['last activity', last ? `${localStamp(last)} (${age(last, now)} ago)` : ''],
  ];
  return rows.filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}: ${v}`).join('\n');
}

/** True when `cwd` lies inside one of `folders` (absolute paths). */
function isInside(cwd, folders) {
  if (!cwd) return false;
  return folders.some((f) => {
    const rel = path.relative(f, cwd);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  });
}

/** True when the official chat panel can resume `s` here: only sessions of a folder open in this window. */
function canOpenInPanel(s, folders) {
  if (!s || !s.sessionId || !s.cwd) return false;
  const cwd = path.resolve(s.cwd);
  return folders.some((f) => path.resolve(f) === cwd);
}

/** Documented URL that opens the chat panel, on session `sessionId` when given. */
function panelUri(scheme, sessionId) {
  const base = `${scheme}://anthropic.claude-code/open`;
  return sessionId ? `${base}?session=${encodeURIComponent(sessionId)}` : base;
}

/** Running background session that a chat tab labelled `label` was opened for, if exactly one matches. */
function backgroundForTab(sessions, label, folders) {
  const hits = sessions.filter((s) => s.kind === 'background' && s.pid && s.name === label && canOpenInPanel(s, folders));
  return hits.length === 1 ? hits[0] : undefined;
}

/** One row per conversation: an entry with a live process hides entries of the same session without one. */
function dedupeBySession(sessions) {
  const live = new Set(sessions.filter((s) => s.pid && s.sessionId).map((s) => s.sessionId));
  return sessions.filter((s) => s.pid || !s.sessionId || !live.has(s.sessionId));
}

/** argv for a new `claude --bg`; `--` keeps a prompt that starts with `-` from being read as a flag. */
function newSessionArgs(prompt, name) {
  const args = ['--bg'];
  if (name && name.trim()) args.push('--name', name.trim());
  args.push('--', prompt);
  return args;
}

/** argv that continues a saved conversation as a background session under the same id. */
function moveToBackgroundArgs(s, prompt) {
  const args = ['--resume', s.sessionId, '--bg'];
  if (s.name) args.push('--name', s.name);
  if (prompt) args.push('--', prompt);
  return args;
}

/** argv that renames a background session in place: it wakes under the same id and runs `/rename`. */
function renameArgs(sessionId, name) {
  return ['--resume', sessionId, '--bg', '--', `/rename ${cleanName(name)}`];
}

/** Short id from `claude --bg` output (`claude attach <id>`), else undefined. */
function attachIdFrom(text) {
  const m = /claude attach ([0-9a-f]{6,64})\b/.exec(String(text || ''));
  return m ? m[1] : undefined;
}

/** A session or group name on one line, trimmed. */
function cleanName(name) {
  return String(name || '').replace(/\s+/g, ' ').trim();
}

/** Parent pid from the text of `/proc/<pid>/stat` (the command name may hold spaces and parentheses). */
function parsePpid(statText) {
  if (typeof statText !== 'string') return undefined;
  const fields = statText.slice(statText.lastIndexOf(')') + 2).split(' ');
  const ppid = Number(fields[1]);
  return Number.isInteger(ppid) && ppid > 0 ? ppid : undefined;
}

/** True for a VS Code extension host command line (NUL- or space-separated). */
function isExtensionHost(cmdline) {
  return /(^|[\s\0])--type=extensionHost([\s\0]|$)/.test(String(cmdline || ''));
}

/** Claude Code's project folder name for a working directory. */
function encodeProjectDir(dir) {
  return String(dir).replace(/[^A-Za-z0-9]/g, '-');
}

/** Project folder names that can hold sessions of `root` or its subfolders. */
function projectDirsUnder(names, root) {
  const prefix = encodeProjectDir(root);
  return names.filter((n) => n === prefix || n.startsWith(`${prefix}-`));
}

/** Every distinct `"cwd":"..."` value in a transcript chunk, in order of appearance. */
function extractCwds(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/"cwd":"((?:[^"\\]|\\.)*)"/g)) {
    try {
      const cwd = JSON.parse(`"${m[1]}"`);
      if (!out.includes(cwd)) out.push(cwd);
    } catch {
      // a cut-off or malformed value at the end of the chunk is skipped
    }
  }
  return out;
}

/** The working directory a project folder named `dirName` belongs to, among `cwds` (its encoding must match). */
function cwdForProjectDir(dirName, cwds) {
  return cwds.find((c) => encodeProjectDir(c) === dirName);
}

/** Parse `claude agents --json` output; anything but an array is an error. */
function parseAgents(stdout) {
  const data = JSON.parse(stdout);
  if (!Array.isArray(data)) throw new Error('claude agents --json did not return an array');
  return data.filter((s) => s && typeof s === 'object');
}

/** Sessions of `ccrew sessions list --json` as rows with `sessionId`, `title`, `firstPrompt`, `lastActivity`. */
function parseCcrewList(stdout, cwd) {
  const data = JSON.parse(stdout);
  const rows = Array.isArray(data) ? data : (data && Array.isArray(data.sessions) ? data.sessions : []);
  return rows.filter((r) => r && r.id).map((r) => ({
    sessionId: r.id, title: r.title || '', firstPrompt: r.first_prompt || '', lastActivity: parseStamp(r.last_activity), cwd,
  }));
}

/** By name (natural order, case-insensitive), then most recent first. */
function byName(a, b) {
  return labelOf(a).localeCompare(labelOf(b), undefined, { numeric: true, sensitivity: 'base' }) || (recency(b) - recency(a));
}

/** Most recently active first, then by name. */
function byLastActive(a, b) {
  return (lastActive(b) - lastActive(a)) || byName(a, b);
}

// Status order: what needs you first. Same status: by name.
const STATUS_ORDER = ['waiting', 'stopped', 'working', 'panel', 'done', 'saved'];

/** By status (needs input, failed, working, in chat panel, completed, saved), then by name. */
function byStatus(a, b) {
  return (STATUS_ORDER.indexOf(stateOf(a)) - STATUS_ORDER.indexOf(stateOf(b))) || byName(a, b);
}

// Sort modes of setting `sortBy`; `name` and `lastActive` are the values of versions before 2.0.
const SORTS = {
  nameAsc: { label: 'Name A → Z', compare: byName },
  nameDesc: { label: 'Name Z → A', compare: (a, b) => byName(b, a) },
  timeDesc: { label: 'Last active, newest first', compare: byLastActive },
  timeAsc: { label: 'Last active, oldest first', compare: (a, b) => byLastActive(b, a) },
  statusAsc: { label: 'Status: needs input → failed → working → in panel → completed → saved', compare: byStatus },
  statusDesc: { label: 'Status: saved → completed → in panel → working → failed → needs input', compare: (a, b) => byStatus(b, a) },
};
const SORT_ALIASES = { name: 'nameAsc', lastActive: 'timeDesc' };

/** Sort mode key for a setting value (unknown values fall back to `nameAsc`). */
function sortKey(sortBy) {
  const key = SORT_ALIASES[sortBy] || sortBy;
  return SORTS[key] ? key : 'nameAsc';
}

/** Session comparator for setting `sortBy`. */
function comparator(sortBy) {
  return SORTS[sortKey(sortBy)].compare;
}

/**
 * True when a background session belongs in Archived: archived by hand, or idle (no process) longer than `days`
 * and not unarchived within that window. `days` 0 turns the automatic part off.
 */
function isArchived(s, store, days, now = Date.now()) {
  const key = keyOf(s);
  if (store.archived && store.archived[key]) return true;
  if (!days || s.pid) return false;
  const limit = now - days * MS_PER_DAY;
  const unarchived = (store.unarchivedAt && store.unarchivedAt[key]) || 0;
  return recency(s) > 0 && recency(s) < limit && unarchived < limit;
}

/** Background sessions by user group, in the stored group order, `Ungrouped` last; empty groups kept. */
function groupBackground(sessions, store, compare = byName) {
  const order = [...(store.groups || [])];
  const by = new Map(order.map((g) => [g, []]));
  const loose = [];
  for (const s of sessions) {
    const g = store.assign && store.assign[keyOf(s)];
    if (g && by.has(g)) by.get(g).push(s);
    else loose.push(s);
  }
  const out = order.map((g) => ({ name: g, sessions: by.get(g).sort(compare) }));
  if (loose.length) out.push({ name: UNGROUPED, sessions: loose.sort(compare) });
  return out;
}

/**
 * Explorer-like folder tree of sessions under `root`: a node per folder that holds sessions or leads to one; chains
 * of folders without sessions are compacted into one `a/b/c` node, as Explorer's compact folders do.
 */
function buildProjectTree(root, sessions, compare = byName) {
  const top = { name: path.basename(root), path: root, folders: new Map(), sessions: [] };
  for (const s of sessions) {
    const rel = path.relative(root, s.cwd || root);
    if (rel.startsWith('..') || path.isAbsolute(rel)) continue;
    let node = top;
    for (const part of rel.split(path.sep).filter(Boolean)) {
      if (!node.folders.has(part)) node.folders.set(part, { name: part, path: path.join(node.path, part), folders: new Map(), sessions: [] });
      node = node.folders.get(part);
    }
    node.sessions.push(s);
  }
  const finish = (node) => {
    let folders = [...node.folders.values()].map(finish);
    folders = folders.map((f) => {
      let cur = f;
      while (!cur.sessions.length && cur.folders.length === 1) {
        const only = cur.folders[0];
        cur = { ...only, name: `${cur.name}/${only.name}` };
      }
      return cur;
    });
    folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    return { name: node.name, path: node.path, folders, sessions: node.sessions.sort(compare) };
  };
  return finish(top);
}

/** Total sessions inside a project tree node. */
function countSessions(node) {
  return node.sessions.length + node.folders.reduce((n, f) => n + countSessions(f), 0);
}

module.exports = {
  STATES, UNGROUPED, stateOf, iconOf, relationOf, lastTurn, endStateOf, keyOf, labelOf, firstLine, summaryOf, recency, lastActive, age, localStamp, parseStamp, describe,
  tooltip, isInside, canOpenInPanel, panelUri, backgroundForTab, dedupeBySession, newSessionArgs, moveToBackgroundArgs,
  renameArgs, attachIdFrom, cleanName, parsePpid, isExtensionHost, encodeProjectDir, projectDirsUnder, extractCwds, cwdForProjectDir, parseAgents,
  parseCcrewList, byName, byLastActive, SORTS, sortKey, comparator, isArchived, groupBackground, buildProjectTree, countSessions,
};
