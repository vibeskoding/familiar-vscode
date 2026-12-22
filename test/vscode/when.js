'use strict';
// A small evaluator of the `when` clauses this manifest uses in its tree-item menus (`viewItem =~ /re/`, `viewItem == v`,
// `view == v`, context keys, `!`, `&&`, `||`, parentheses), so a test can ask which menu entries show for a tree item.
const { MANIFEST } = require('./fake-vscode');

/** The context keys of the two feature switches: off in the manifest, on here so the menus of the older suites are the full ones. */
const SWITCHES = Object.freeze({ 'config.familiar.attachInTerminal.enabled': true, 'config.familiar.officialPanel.enabled': true });

/** Whether `when` holds for a tree item of `view` (default Background) with `viewItem`; `flags` are the context keys that are on. */
function holds(when, viewItem, flags = {}, view = 'familiar.background') {
  const parts = [];
  let expr = when.replace(/viewItem =~ \/((?:[^/\\]|\\.)*)\//g, (_, re) => `#${parts.push(() => new RegExp(re).test(viewItem)) - 1}#`);
  expr = expr.replace(/viewItem == ([\w.]+)/g, (_, v) => `#${parts.push(() => viewItem === v) - 1}#`);
  expr = expr.replace(/view == ([\w.]+)/g, (_, v) => `#${parts.push(() => v === view) - 1}#`);
  expr = expr.replace(/![A-Za-z][\w.]*/g, (m) => `#${parts.push(() => !flags[m.slice(1)]) - 1}#`);
  expr = expr.replace(/\b[A-Za-z][\w.]*\b/g, (m) => `#${parts.push(() => Boolean(flags[m])) - 1}#`);
  return Function('__p', `return Boolean(${expr.replace(/#(\d+)#/g, (_, i) => `__p[${i}]()`)});`)(parts);
}

const isInline = (entry) => /^inline/.test(entry.group || '');
const orderOf = (entry) => Number((/@(\d+)/.exec(entry.group) || [])[1] || 0);

/** The commands of the menu entries of `menus` (default: the tree items' menu of `manifest`) that show for `viewItem`: `{ inline` (in button order)`, context` (sorted) `}`. */
function menuFor(viewItem, { view = 'familiar.background', flags = { isWorkspaceTrusted: true, ...SWITCHES }, manifest = MANIFEST } = {}) {
  const entries = manifest.contributes.menus['view/item/context'].filter((e) => holds(e.when, viewItem, flags, view));
  return {
    inline: entries.filter(isInline).sort((a, b) => orderOf(a) - orderOf(b)).map((e) => e.command),
    context: [...new Set(entries.filter((e) => !isInline(e)).map((e) => e.command))].sort(),
  };
}

module.exports = { holds, menuFor, SWITCHES };
