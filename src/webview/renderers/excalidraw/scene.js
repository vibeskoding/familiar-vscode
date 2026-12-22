'use strict';
// The elements of an Excalidraw scene (`{ type: 'excalidraw', elements, appState, files }` or the clipboard form), with every number
// checked. Nothing here trusts the file: links, embeds and custom data are never read. Pure. O(size).
/** Coordinates and sizes beyond this are not a drawing; they are held at the bound. */
const MAX_MAGNITUDE = 1e6;
const MAX_STROKE = 1000;
const MAX_ROUGHNESS = 10;
const clamp = (value, max, min = -max) => Math.min(max, Math.max(min, value));
const finite = (value, fallback = 0) => (Number.isFinite(value) ? clamp(value, MAX_MAGNITUDE) : fallback);
const TYPES = Object.freeze(['rectangle', 'diamond', 'ellipse', 'line', 'arrow', 'freedraw', 'text', 'image', 'frame', 'magicframe', 'embeddable', 'iframe']);
const IMAGE_DATA = /^data:image\/(?:png|jpeg|gif|webp|svg\+xml|bmp|avif)[;,]/i;

const points = (list) => (Array.isArray(list) ? list : []).filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
  .map((p) => [finite(p[0]), finite(p[1])]);

function elementOf(raw) {
  if (!raw || typeof raw !== 'object' || raw.isDeleted || !TYPES.includes(raw.type)) return undefined;
  return {
    ...raw,
    x: finite(raw.x), y: finite(raw.y), width: finite(raw.width), height: finite(raw.height), angle: finite(raw.angle),
    strokeWidth: clamp(finite(raw.strokeWidth, 1), MAX_STROKE, 0), roughness: clamp(finite(raw.roughness, 1), MAX_ROUGHNESS, 0), opacity: finite(raw.opacity, 100), seed: finite(raw.seed, 1),
    points: points(raw.points),
  };
}

/** `{ elements, background, files }`; throws a SyntaxError or TypeError when the text is not a scene. */
function readScene(source) {
  const data = JSON.parse(source);
  const scene = data && (data.type === 'excalidraw' || data.type === 'excalidraw/clipboard') && Array.isArray(data.elements);
  if (!scene) throw new TypeError('not a scene');
  const files = new Map();
  for (const [id, file] of Object.entries(data.files || {})) if (file && typeof file.dataURL === 'string' && IMAGE_DATA.test(file.dataURL)) files.set(id, file.dataURL);
  return { elements: data.elements.map(elementOf).filter(Boolean), background: data.appState && data.appState.viewBackgroundColor, files };
}

module.exports = { readScene, finite };
