'use strict';
// Whether drawing a Mermaid source would hold the page: the library parses and lays out in one synchronous task. Such a source is not drawn by
// itself; it is shown with a button that draws it (renderers/shell.js `onDemand`), and nothing is refused. The estimate is from timings of
// every type in headless Chrome (2026-12-24): 100 statements of a class diagram take 1.4 s, of a flowchart 0.6 s, of a sequence diagram
// 0.15 s; one line that joins two groups of 30 with `&` takes 4.7 s; one class label of 3000 characters 3.5 s. Pure. O(length).

/** Types whose layout grows about linearly and slowly: they take many more statements. */
const LIGHT = /^(?:sequenceDiagram|gantt|pie|journey|timeline|gitGraph|quadrantChart|sankey|xychart|packet|radar|treemap)(?![A-Za-z])/;
const HEAVY_LIMITS = Object.freeze({ statements: 40, links: 80, chars: 3000 });
const LIGHT_LIMITS = Object.freeze({ statements: 150, links: 150, chars: 10000 });
/** A line longer than this is costly in every type that wraps its labels. */
const LINE_CHARS = 800;
/** A link between two things, in any of the types' spellings. */
const LINK = /--+>?|==+>?|-\.+->?|->+|\.\.+|~~~/;

/** The lines that are drawn: no comment or blank line, and no front matter at the start. O(length). */
function drawnLines(source) {
  const lines = String(source).split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('%%'));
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

/** True when `source` is to wait for the reader's button. O(length). */
function drawsOnDemand(source) {
  const lines = drawnLines(source);
  const limits = lines.length && LIGHT.test(lines[0]) ? LIGHT_LIMITS : HEAVY_LIMITS;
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
