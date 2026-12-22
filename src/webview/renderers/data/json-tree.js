'use strict';
// A JSON text as a tree that keeps what was written: every value is shown as its own source text, so a long integer keeps all its digits
// and a repeated key stays twice. `JSON.parse` checks the text; a token walk (no recursion) builds the tree. Pure. Time and space O(length).

const TOKEN = /"[^"\\]*(?:\\.[^"\\]*)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}[\]:]/g;
/** A document of at most this many values is shown fully open; a larger one shows the root's entries. */
const OPEN_ALL = 200;

/** True when `text` is JSON whose top value is an object or an array (the only ones worth a tree). */
function isTreeJson(text) {
  if (!/^\s*[{[]/.test(text)) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** The root node of `text`: `{ key, depth, type, value, children, position, size }` (`type`: object, array or scalar). Throws for bad JSON. */
function parseTree(text) {
  JSON.parse(text);
  const open = [];
  let root;
  let key;
  let total = 0;
  const add = (node) => {
    const parent = open[open.length - 1];
    node.key = key;
    node.depth = open.length;
    key = undefined;
    total += 1;
    if (!parent) root = node;
    else {
      node.position = parent.children.push(node);
      node.parent = parent;
    }
  };
  let last;
  for (const [token] of text.matchAll(TOKEN)) {
    if (token === '{' || token === '[') {
      const node = { type: token === '{' ? 'object' : 'array', children: [], open: false };
      add(node);
      open.push(node);
    } else if (token === '}' || token === ']') {
      open.pop();
    } else if (token === ':') {
      key = last;
    } else if (open.length && open[open.length - 1].type === 'object' && key === undefined) {
      last = token;
    } else {
      add({ type: 'scalar', value: token });
    }
  }
  return { root, total };
}

/** The visible lines below and including `node`, in order, without recursion. O(visible). */
function visibleFrom(node) {
  const out = [];
  const stack = [node];
  while (stack.length) {
    const next = stack.pop();
    out.push(next);
    if (next.open) for (let i = next.children.length - 1; i >= 0; i -= 1) stack.push(next.children[i]);
  }
  return out;
}

/** A tree model: `lines` (the visible nodes) and `toggle(index)`; a toggle is O(lines). */
function createTree(text) {
  const { root, total } = parseTree(text);
  if (total <= OPEN_ALL) for (const node of visibleAll(root)) node.open = Boolean(node.children);
  else if (root.children) root.open = true;
  const model = {
    lines: visibleFrom(root),
    toggle(index) {
      const node = model.lines[index];
      if (!node || !node.children) return false;
      let end = index + 1;
      while (end < model.lines.length && model.lines[end].depth > node.depth) end += 1;
      node.open = !node.open;
      const below = node.open ? visibleFrom(node).slice(1) : [];
      model.lines = model.lines.slice(0, index + 1).concat(below, model.lines.slice(end));
      return true;
    },
  };
  return model;
}

/** Every node of the tree under `root`, without recursion. */
function* visibleAll(root) {
  const stack = [root];
  while (stack.length) {
    const next = stack.pop();
    yield next;
    for (const child of next.children || []) stack.push(child);
  }
}

module.exports = { isTreeJson, parseTree, createTree, OPEN_ALL };
