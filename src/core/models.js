'use strict';
// The SEED catalogue of the composer's model picker (no `vscode` import): families, versions, the CLI argument that selects each one, the one-line
// description, the prices and the context window. The truth is the installed CLI, asked at run time (cli-capabilities.js: models, versions, effort levels, switches,
// commands; owner order 2026-12-22): this table only fills in the price of a version the CLI did not describe, and is the whole picker when the CLI cannot be asked.
// One data table; a version added here needs one line in ROWS and nothing else.
//
// Sources (read 2026-12-22):
//  - https://platform.claude.com/docs/en/about-claude/models/overview (families, API ids, descriptions, context window, "Latest" and "Legacy")
//  - https://platform.claude.com/docs/en/models/<version>/overview (release dates, e.g. opus-5-6: December 21, 2026)
//  - https://platform.claude.com/docs/en/about-claude/pricing (price per million tokens; Haiku 5.5 is priced by prompt length)
//  - https://code.claude.com/docs/en/model-config (aliases default, opus, sonnet, fable, haiku, best, opusplan; the `[1m]` suffix; effort levels of
//    Fable, Opus 4.7+, Sonnet 5+ and Haiku 5.5: low, medium, high, xhigh, max; the default model of Pro, Max, Ultra, Team and API accounts is Opus 5.6)
//  - Spike on CLI 2.1.348 in a temporary HOME (`claude -p "/model <arg>"`, no model turn): `default`, `opus`, `fable`, `sonnet`, `haiku`, `best`,
//    `opusplan`, the `[1m]` forms and a full id are accepted; an id this CLI does not know (claude-opus-5-6) is accepted with a note that it assumes a
//    1M window; an unknown word is answered "Model '<x>' not found".
// The default model is account and CLI dependent (this CLI's own `default` is Opus 5.5); DEFAULT_ID is the documented one, shown in the Default row.

/**
 * A model id or alias read tolerantly: `claude-sonnet-5-6` and `claude-opus-4-1-20250805` give the family and the version (`5.6`, `4.1`), `claude-3-5-sonnet`
 * the old order, `sonnet[1m]` an alias with its window, `default`, `opusplan` and any other single word an alias with no version. Anything else is null
 * (the caller shows it as its own row, never hides it). O(length).
 */
function parseModelId(raw) {
  if (typeof raw !== 'string') return null;
  let text = raw.trim().toLowerCase().slice(0, 120);
  if (!text) return null;
  let window = null;
  const mark = /\[(\d+m)\]$/.exec(text);
  if (mark) {
    window = mark[1];
    text = text.slice(0, mark.index);
  }
  text = text.replace(/^claude-/, '').replace(/-\d{8}$/, '');
  let found = /^([a-z][a-z0-9]*)-(\d{1,2})(?:-(\d{1,2}))?$/.exec(text);
  if (found) return { family: found[1], version: found[3] === undefined ? found[2] : `${found[2]}.${found[3]}`, window, alias: false };
  found = /^(\d{1,2})(?:-(\d{1,2}))?-([a-z][a-z0-9]*)$/.exec(text);
  if (found) return { family: found[3], version: found[2] === undefined ? found[1] : `${found[1]}.${found[2]}`, window, alias: false };
  found = /^[a-z][a-z0-9]*$/.exec(text);
  return found ? { family: text, version: null, window, alias: true } : null;
}

/** Numeric order of two version strings (`5.10` after `5.9`); a missing version sorts lowest. */
function compareVersions(a, b) {
  const pa = String(a || '').split('.').map(Number);
  const pb = String(b || '').split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

const idOf = (family, version) => `claude-${family}-${version.replace('.', '-')}`;

/** `sonnet` to `Sonnet`. */
const titleCase = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

const FAMILY_ORDER = Object.freeze(['opus', 'fable', 'sonnet', 'haiku']);
const FAMILY_NAME = Object.freeze({ opus: 'Opus', fable: 'Fable', sonnet: 'Sonnet', haiku: 'Haiku' });
const FAMILY_DESCRIPTION = Object.freeze({
  opus: 'For long-running agentic coding and knowledge work',
  fable: 'For demanding reasoning and long-horizon agentic work',
  sonnet: 'The best combination of speed and intelligence',
  haiku: 'For high-volume, latency-sensitive tasks',
});
/** The effort levels of the CLI's `/effort`, lowest first (the slider's five steps). */
const EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);
const WINDOW_1M = 1000000;
const DEFAULT_ARG = 'default';
const DEFAULT_ID = 'claude-opus-5-6';

/** `[family, version, since, input, output, long?]`: `long` is `{ above, input, output }` for a price that applies to prompts over `above` tokens. */
const ROWS = [
  ['opus', '5.6', '2026-12-21', 4, 20],
  ['opus', '5.5', '2026-09-22', 4, 20],
  ['opus', '5', '2026-07-24', 5, 25],
  ['fable', '5.2', '2026-11-09', 8, 40],
  ['fable', '5.1', '2026-09-01', 10, 50],
  ['fable', '5', '2026-06-09', 10, 50],
  ['sonnet', '5.6', '2026-12-21', 2, 10],
  ['sonnet', '5.5', '2026-09-28', 2, 10],
  ['sonnet', '5', '2026-06-30', 2, 10],
  ['haiku', '5.5', '2026-10-07', 0.1, 0.5, { above: 100000, input: 0.5, output: 2.5 }],
];

/**
 * The catalogue API over `rows` (`[family, version, since, input, output, long?]`). The module's own exports use ROWS; a test or a CLI update that adds a
 * version adds one row. O(rows) to build.
 */
function make(rows) {
  const idOf = (family, version) => `claude-${family}-${version.replace('.', '-')}`;

  /** The catalogue, newest first within a family. */
    const ENTRIES = Object.freeze(rows.map(([family, version, since, input, output, long]) => Object.freeze({
    family,
    version,
    name: `${FAMILY_NAME[family]} ${version}`,
    id: idOf(family, version),
    arg: idOf(family, version),
    description: FAMILY_DESCRIPTION[family],
    input,
    output,
    long: long ? Object.freeze(long) : undefined,
    window: WINDOW_1M,
    efforts: EFFORTS,
    since,
  })).sort((a, b) => (a.family === b.family ? b.since.localeCompare(a.since) : 0)));

  const byId = new Map(ENTRIES.map((e) => [e.id, e]));
  const byName = new Map(ENTRIES.map((e) => [e.name.toLowerCase(), e]));
  const MAX_ID_CHARS = 120;

  /** The entries of `family`, newest first. */
  const versionsOf = (family) => ENTRIES.filter((e) => e.family === family).sort((a, b) => b.since.localeCompare(a.since));

  /** The newest entry of `family` (the one tagged Latest), or undefined. */
  const latestOf = (family) => versionsOf(family)[0];

  /** `4` or `0.10`: whole dollars bare, anything else with two decimals. */
  const dollars = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

  /** `$4/$20 per Mtok`; a model priced by prompt length adds `, over 100k tokens $0.50/$2.50`. O(1). */
  function priceText(entry) {
    const base = `$${dollars(entry.input)}/$${dollars(entry.output)} per Mtok`;
    return entry.long ? `${base}, over ${entry.long.above / 1000}k tokens $${dollars(entry.long.input)}/$${dollars(entry.long.output)}` : base;
  }

  /**
   * The catalogue entry a model id or name names, or undefined. Accepts `claude-opus-5-6`, `opus-5-6`, the same with a `[1m]` mark or a date suffix, and
   * the CLI's display name (`Opus 5.6`, `Opus 5.5 (default)`). Case-insensitive. O(1).
   */
  function resolve(raw) {
    if (typeof raw !== 'string') return undefined;
    const text = raw.trim().slice(0, MAX_ID_CHARS).toLowerCase().replace(/\s*\((default|1m[^)]*)\)\s*$/, '').replace(/\[1m\]$/, '');
    if (!text) return undefined;
    const named = byName.get(text);
    if (named) return named;
    const id = text.replace(/^claude-/, '').replace(/-\d{8}$/, '');
    return byId.get(`claude-${id}`);
  }

  /** Which entry a page may select by `key` (an id or the default argument), as the argument to type after `/model `; undefined for anything not in the catalogue. */
  function argFor(key) {
    if (key === DEFAULT_ARG) return DEFAULT_ARG;
    const entry = typeof key === 'string' ? byId.get(key) : undefined;
    return entry ? entry.arg : undefined;
  }

  /**
   * What the footer chip says for a raw model id: `Sonnet 5.6` from the catalogue, else from the id itself when it parses (`claude-opus-6-0` gives
   * `Opus 6.0`, so a new model needs no code), else the raw id without its `claude-` prefix; null for none.
   */
  function chipName(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const entry = resolve(raw);
    if (entry) return entry.name;
    const parsed = parseModelId(raw);
    if (parsed && parsed.version && !parsed.alias) return `${titleCase(parsed.family)} ${parsed.version}`;
    return raw.trim().replace(/^claude-/, '').slice(0, MAX_ID_CHARS);
  }

  /** The model the CLI's `default` means in the picker's Default row. */
  const defaultEntry = () => byId.get(DEFAULT_ID);

  /**
   * The picker's data for the page: the Default row, the families in order with their versions, and the current model. `raw` is the current model id
   * as the session shows it. An unknown model keeps its raw id as `current.raw` with no family (the page draws it as the checked item). O(entries).
   */
  function picker(raw) {
    const current = resolve(raw);
    const fallback = defaultEntry();
    const family = (id) => {
      const versions = versionsOf(id);
      const first = versions[0];
      return {
        id, name: FAMILY_NAME[id], description: FAMILY_DESCRIPTION[id], price: priceText(first),
        versions: versions.map((e) => ({ key: e.id, name: e.name, description: e.description, price: priceText(e), latest: e === first, since: e.since, window: e.window })),
      };
    };
    return {
      default: { key: DEFAULT_ARG, name: fallback.name, description: `Use the default model (currently ${fallback.name})`, price: priceText(fallback) },
      families: FAMILY_ORDER.map(family),
      current: { family: current ? current.family : null, key: current ? current.id : null, raw: typeof raw === 'string' ? raw.slice(0, MAX_ID_CHARS) : null },
    };
  }

  /** The catalogue part of the picker, without the current model (it never changes while a session runs). */
  const catalogue = () => { const { current, ...rest } = picker(null); return rest; };

  /** The effort levels `raw` supports (the five steps for an unknown model: the CLI clamps a level the model lacks). */
  const effortsOf = (raw) => (resolve(raw) || { efforts: EFFORTS }).efforts;


  return { ENTRIES, versionsOf, latestOf, priceText, resolve, argFor, chipName, picker, catalogue, effortsOf, defaultEntry };
}

module.exports = { ...make(ROWS), make, ROWS, parseModelId, compareVersions, titleCase, EFFORTS, FAMILY_ORDER, FAMILY_NAME, DEFAULT_ARG, DEFAULT_ID };
