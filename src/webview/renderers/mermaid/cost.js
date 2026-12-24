'use strict';
// Whether drawing a Mermaid source would hold the page: the library parses and lays out in one synchronous task. Such a source is not drawn by
// itself; it is shown with a button that draws it (renderers/shell.js `onDemand`), and nothing is refused. The estimate is from timings of
// every type in headless Chrome (2026-12-24): 100 statements of a class diagram take 1.4 s, of a flowchart 0.6 s, of a sequence diagram
// 0.15 s; one line that joins two groups of 30 with `&` takes 4.7 s; one class label of 3000 characters 3.5 s. Pure. O(length).

/** Types whose layout grows about linearly and slowly: they take many more statements. */
const LIGHT = /^(?:gantt|pie|journey|timeline|gitGraph|quadrantChart|sankey|xychart|packet|radar|treemap)(?![A-Za-z])/;
const HEAVY_LIMITS = Object.freeze({ statements: 40, links: 80, chars: 3000 });
const LIGHT_LIMITS = Object.freeze({ statements: 150, links: 150, chars: 10000 });
/** A sequence diagram widens with every participant: 149 messages between 298 of them take 1 s, 299 between 598 take 17 s. */
const SEQUENCE_LIMITS = Object.freeze({ statements: 100, links: 100, chars: 10000 });
/** A gantt chart with excluded days walks every day of every task (10 tasks of 3000 days take 0.7 s), and one with a tick interval draws a tick for each. */
const GANTT_DAYS = Object.freeze({ excludes: 10000, tickInterval: 3000 });
/** A packet diagram draws a row for every 32 bits: 200,000 bits take 1.4 s. */
const PACKET_BITS = 10000;
const DURATION = /(\d+(?:\.\d+)?)[ \t]*([dwMy])(?![A-Za-z])/g;
const UNIT_DAYS = Object.freeze({ d: 1, w: 7, M: 31, y: 366 });
const DATE = /\d{4}-\d{2}-\d{2}/g;
const DAY_MS = 86400000;
/** A line longer than this is costly in every type that wraps its labels. */
const LINE_CHARS = 800;
/** A link between two things, in any of the types' spellings. */
const LINK = /--+>?|==+>?|-\.+->?|->+|\.\.+|~~~/;

/** A directive whose end is sure: `wrap`, or a word with an object for a value. */
const PLAIN_DIRECTIVE = /^%%\{\s*(?:\w+\s*:\s*\{|wrap\s*\}%%)/;
/** Settings of a directive or of front matter that change what a source costs. */
const COSTLY_SETTINGS = /bitsPerRow|tickInterval["']?\s*:/i;

/** `source` without its directives, as the library takes them out; undefined when where one ends is not sure. O(length). */
function withoutDirectives(source) {
  let out = '';
  let at = 0;
  for (let open = source.indexOf('%%{'); open >= 0; open = source.indexOf('%%{', at)) {
    const close = source.indexOf('}%%', open + 3);
    if (close < 0 || !PLAIN_DIRECTIVE.test(source.slice(open, close + 3))) return undefined;
    out += source.slice(at, open);
    at = close + 3;
  }
  return out + source.slice(at);
}

/** The lines that are drawn: no comment or blank line, and no front matter at the start. O(length). */
function drawnLines(source) {
  const lines = source.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('%%'));
  if (lines[0] !== '---') return lines;
  const end = lines.indexOf('---', 1);
  return end < 0 ? lines : lines.slice(end + 1);
}

/** The links one statement makes: a chain has one per step, and `a & b --> c & d` one per pair. O(length). */
function linksOf(statement) {
  const groups = statement.split(LINK).map((part) => part.split('&').length);
  let links = 0;
  for (let i = 1; i < groups.length; i += 1) links += groups[i - 1] * groups[i];
  return links;
}

/** The days the tasks of a gantt chart cover: their durations and, where a line holds two dates, the days between them. O(length). */
function ganttDays(lines) {
  let days = 0;
  for (const line of lines) {
    for (const [, n, unit] of line.matchAll(DURATION)) days += Number(n) * UNIT_DAYS[unit];
    const dates = (line.match(DATE) || []).map(Date.parse).filter(Number.isFinite);
    if (dates.length > 1) days += Math.abs(dates[dates.length - 1] - dates[0]) / DAY_MS;
  }
  return days;
}

/** True when the dates of a gantt chart make it costly, whatever its number of lines. The library reads its words in any case. O(length). */
function costlyGantt(lines) {
  const has = (word) => lines.some((line) => word.test(line));
  const limit = Math.min(has(/\bexcludes\b/i) ? GANTT_DAYS.excludes : Infinity, has(/\btickinterval\b/i) ? GANTT_DAYS.tickInterval : Infinity);
  if (limit === Infinity) return false;
  // Dates in another format than the one read here cannot be bounded.
  const otherFormat = lines.some((line) => /\bdateformat\b/i.test(line) && !/^dateformat[ \t]+YYYY-MM-DD$/i.test(line));
  return otherFormat || ganttDays(lines) > limit;
}

/** True when the fields of a packet diagram cover more bits than are drawn at once: `+N` adds to what came before. O(length). */
function costlyPacket(lines) {
  let appended = 0;
  let highest = 0;
  for (const [, plus, n] of lines.slice(1).join('\n').replace(/"[^"]*"|'[^']*'/g, '').matchAll(/(\+[ \t]*)?(\d+)/g)) {
    if (plus) appended += Number(n);
    else highest = Math.max(highest, Number(n));
  }
  return appended + highest > PACKET_BITS;
}

function limitsOf(type) {
  if (type.startsWith('sequenceDiagram')) return SEQUENCE_LIMITS;
  return LIGHT.test(type) ? LIGHT_LIMITS : HEAVY_LIMITS;
}

/** True when `source` is to wait for the reader's button; in doubt, it is. O(length). */
function drawsOnDemand(source) {
  const text = String(source);
  const plain = withoutDirectives(text);
  if (plain === undefined || COSTLY_SETTINGS.test(text)) return true;
  const lines = drawnLines(plain);
  const type = lines[0] || '';
  if (/^gantt/i.test(type) && costlyGantt(lines)) return true;
  if (/^packet/i.test(type) && costlyPacket(lines)) return true;
  const limits = limitsOf(type);
  let statements = 0;
  let links = 0;
  let chars = 0;
  for (const line of lines) {
    chars += line.length;
    if (line.length > LINE_CHARS || chars > limits.chars) return true;
    // `&amp;` is counted as the `&` it stands for: its `;` would otherwise cut a product into pieces.
    for (const statement of line.replace(/&amp;/g, '&').split(';')) {
      if (!statement.trim()) continue;
      statements += 1;
      links += linksOf(statement);
    }
    if (statements > limits.statements || links > limits.links) return true;
  }
  return false;
}

module.exports = { drawsOnDemand, HEAVY_LIMITS, LIGHT_LIMITS, LINE_CHARS };
