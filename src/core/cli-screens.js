'use strict';
// The screens a slash command opens in the CLI that Esc only closes (no `vscode` import). Each was read on CLI 2.1.348 (2026-12-23): a
// rule of ▔ or ─, the screen's own title on the next line, and at the bottom a footer that names Esc. Anything else is not one of them:
// a permission prompt, the trust dialog and a question carry none of these titles, and the caller also needs the session's row to say
// "dialog open", never a prompt that waits for an answer. A screen that is not read here is left to the terminal.

const { startsAgentTree } = require('./agent-tree');

const TITLES = Object.freeze([
  ['rewind', /^Rewind$/],
  ['settings', /^Settings\s+Status\s+Config\s+Usage\s+Stats$/],
  ['help', /^Help\s+General\s+Commands\b/],
  ['model', /^Select model$/],
  ['effort', /^Effort$/],
  ['autocompact', /^Auto-compact window$/],
  ['memory', /^Memory$/],
  ['mcp', /^MCP servers$/],
  ['hooks', /^Hooks$/],
  ['permissions', /^Permissions\s+.*\bAllow\s+Ask\s+Deny\b/],
  ['tasks', /^Background$/],
  ['resume', /^Resume session$/],
  ['skills', /^Skills$/],
  ['theme', /^Theme$/],
  ['fast', /^↯ Fast mode$/],
  ['sandbox', /^Sandbox\s+Mode\b/],
  ['plugins', /^Plugins\s+Discover\b/],
  ['export', /^Export conversation$/],
  ['goal', /^Goal$/],
]);
const FOOTER = /\besc to (?:cancel|close|go back)\b/i;
const RULE = /^\s*[▔─]{10,}/;
/** A question to the user, whatever else is on the screen: Esc would answer it. */
const ASKS = /\bDo you (?:want|trust)\b/i;
/** A footer can wrap on a narrow terminal. */
const FOOTER_ROWS = 3;

/** The name of the closable screen on `rows` (`[{ text }]`), or undefined; a tree of running agents below it is left out. O(rows x titles). */
function closableScreen(rows) {
  const drawn = rows.map((r) => r.text.trimEnd()).filter((l) => l.trim());
  // The tree stands right below the footer. The same words elsewhere are the conversation's own: a reply that says "main".
  const tree = drawn.findLastIndex(startsAgentTree);
  const below = tree > 0 && drawn.slice(Math.max(0, tree - FOOTER_ROWS), tree).some((line) => FOOTER.test(line));
  const lines = below ? drawn.slice(0, tree) : drawn;
  let footer = -1;
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - FOOTER_ROWS); i -= 1) {
    if (FOOTER.test(lines[i])) {
      footer = i;
      break;
    }
  }
  for (let i = footer - 1; i > 0; i -= 1) {
    if (!RULE.test(lines[i - 1])) continue;
    const title = lines[i].trim();
    const found = TITLES.find(([, pattern]) => pattern.test(title));
    // All that is drawn below the title counts, also what was taken for the agent tree: a reply can hold words that look like one.
    if (found) return drawn.slice(i + 1).some((l) => ASKS.test(l)) ? undefined : found[0];
  }
  return undefined;
}

module.exports = { closableScreen };
