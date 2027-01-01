'use strict';
// The tree of running agents that the CLI draws below its input box and status line (no `vscode` import; seen on 2.1.357 with two agents):
// an empty row, `● main`, then one row per agent. A screen reader that looks at the foot of the screen must stop above it: an agent's row
// holds the words the model gave it.

/** The header row of the tree. The dot is filled for the row the cursor is on. */
const TREE_HEAD = /^\s*[●◯⏺]\s+main\s*$/;

/** True for the row that starts the tree. O(line). */
const startsAgentTree = (line) => TREE_HEAD.test(line);

module.exports = { startsAgentTree };
