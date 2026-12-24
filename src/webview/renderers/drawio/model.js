'use strict';
// The cells of one `mxGraphModel`: style, value, geometry, parent and children, with absolute positions. Pure. O(cells).
const { child, childrenOf } = require('./xml');

/** Coordinates and sizes beyond this are not a drawing; they are held at the bound. */
const MAX_MAGNITUDE = 1e6;
const number = (value, fallback = 0) => {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? Math.min(MAX_MAGNITUDE, Math.max(-MAX_MAGNITUDE, n)) : fallback;
};

/** `key=value;name;` as `{ key: value }`; the words without `=` are the style names (`ellipse`, `swimlane`), kept in `names`. */
function parseStyle(text) {
  const style = Object.create(null);
  const names = [];
  for (const part of String(text || '').split(';')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq < 0) names.push(part);
    else style[part.slice(0, eq)] = part.slice(eq + 1);
  }
  return { style, names };
}

const pointOf = (node) => ({ x: number(node.attrs.x), y: number(node.attrs.y) });

function geometryOf(cell) {
  const node = child(cell, 'mxGeometry');
  if (!node) return undefined;
  const points = {};
  for (const p of childrenOf(node, 'mxPoint')) points[p.attrs.as] = pointOf(p);
  const array = childrenOf(node, 'Array').find((a) => a.attrs.as === 'points');
  return {
    x: number(node.attrs.x), y: number(node.attrs.y), width: number(node.attrs.width), height: number(node.attrs.height),
    relative: node.attrs.relative === '1', ...points, waypoints: array ? childrenOf(array, 'mxPoint').map(pointOf) : [],
  };
}

/** One `mxCell`, or an `object`/`UserObject` wrapping one (which carries the id and the label). */
function cellOf(node) {
  const wrapper = node.name !== 'mxCell';
  const cell = wrapper ? child(node, 'mxCell') : node;
  if (!cell) return undefined;
  const value = wrapper ? node.attrs.label : cell.attrs.value;
  return {
    id: node.attrs.id, value: value || '', ...parseStyle(cell.attrs.style), vertex: cell.attrs.vertex === '1', edge: cell.attrs.edge === '1',
    parentId: cell.attrs.parent, sourceId: cell.attrs.source, targetId: cell.attrs.target, visible: cell.attrs.visible !== '0',
    collapsed: cell.attrs.collapsed === '1', geometry: geometryOf(cell), children: [], parent: undefined, box: undefined,
  };
}

/**
 * `{ cells, byId, background }` of a model. `cells` are the drawable ones in paint order (hidden layers, hidden cells and the
 * contents of collapsed containers left out); each vertex has `box` = its absolute rectangle.
 */
function readModel(model) {
  const root = child(model, 'root');
  const all = (root ? root.children : []).map(cellOf).filter(Boolean);
  const byId = new Map(all.map((c) => [c.id, c]));
  const roots = [];
  for (const cell of all) {
    const parent = byId.get(cell.parentId);
    if (parent && parent !== cell) {
      cell.parent = parent;
      parent.children.push(cell);
    } else roots.push(cell);
  }
  const cells = [];
  // Depth first from the roots with an explicit stack: a cycle is unreachable from a root, so it cannot loop.
  const stack = roots.map((c) => [c, { x: 0, y: 0, width: 0, height: 0 }]).reverse();
  while (stack.length) {
    const [cell, origin] = stack.pop();
    if (!cell.visible) continue;
    const g = cell.geometry;
    let next = origin;
    if (cell.vertex && g) {
      const relative = g.relative && cell.parent && cell.parent.vertex;
      const offset = g.offset || { x: 0, y: 0 };
      cell.box = relative
        ? { x: origin.x + g.x * origin.width + offset.x, y: origin.y + g.y * origin.height + offset.y, width: g.width, height: g.height }
        : { x: origin.x + g.x, y: origin.y + g.y, width: g.width, height: g.height };
      next = cell.box;
    }
    if (cell.vertex || cell.edge) cells.push({ cell, origin });
    if (cell.collapsed) continue;
    for (let i = cell.children.length - 1; i >= 0; i -= 1) stack.push([cell.children[i], next]);
  }
  return { cells, byId, background: model.attrs.background };
}

module.exports = { readModel, parseStyle, number };
