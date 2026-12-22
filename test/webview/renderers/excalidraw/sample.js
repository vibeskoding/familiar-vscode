'use strict';
// An Excalidraw scene with every element type the drawing handles.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const base = (id, type, x, y, width, height, more = {}) => ({
  id, type, x, y, width, height, angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'hachure', strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100, seed: id.charCodeAt(0) * 1000 + id.length, roundness: null, isDeleted: false, ...more,
});
const words = (id, text, x, y, width, more = {}) => base(id, 'text', x, y, width, 25 * text.split('\n').length, { text, fontSize: 20, fontFamily: 5, textAlign: 'center', ...more });

const ELEMENTS = [
  base('frame', 'frame', 0, 0, 720, 420, { name: 'Login flow', roughness: 0 }),
  base('box', 'rectangle', 40, 40, 180, 80, { backgroundColor: '#a5d8ff', fillStyle: 'solid', roundness: { type: 3 } }),
  words('t1', 'Browser', 80, 68, 100, { containerId: 'box' }),
  base('dia', 'diamond', 300, 30, 160, 110, { backgroundColor: '#ffec99', fillStyle: 'cross-hatch', strokeColor: '#f08c00' }),
  words('t2', 'Valid?', 340, 72, 80),
  base('ell', 'ellipse', 540, 45, 140, 80, { backgroundColor: '#b2f2bb', strokeStyle: 'dashed' }),
  words('t3', 'Session ✓', 560, 72, 100, { fontFamily: 1 }),
  base('a1', 'arrow', 224, 80, 72, 0, { points: [[0, 0], [72, 0]], endArrowhead: 'arrow' }),
  base('a2', 'arrow', 464, 85, 72, 0, { points: [[0, 0], [72, 0]], startArrowhead: 'dot', endArrowhead: 'triangle' }),
  words('a2l', 'yes', 480, 74, 40, { containerId: 'a2', fontSize: 16 }),
  base('a3', 'arrow', 380, 144, 0, 90, { points: [[0, 0], [-40, 40], [0, 90]], roundness: { type: 2 }, strokeColor: '#e03131', endArrowhead: 'diamond' }),
  base('ln', 'line', 60, 170, 120, 60, { points: [[0, 0], [60, 60], [120, 0], [0, 0]], backgroundColor: '#ffc9c9', fillStyle: 'zigzag' }),
  base('fd', 'freedraw', 220, 180, 100, 40, { points: [[0, 0], [20, 30], [45, 5], [70, 35], [100, 10]], simulatePressure: true, strokeColor: '#9c36b5' }),
  base('img', 'image', 560, 180, 80, 60, { fileId: 'f1', scale: [1, 1] }),
  words('t4', 'Ünïcode 図 – Привет\nsecond line', 260, 270, 260, { textAlign: 'left', fontFamily: 6 }),
  base('rot', 'rectangle', 540, 290, 120, 60, { angle: 0.4, backgroundColor: '#eebefa', fillStyle: 'hachure' }),
  words('t5', 'code_like()', 60, 300, 140, { fontFamily: 3 }),
  base('gone', 'rectangle', 0, 0, 5000, 5000, { isDeleted: true }),
];

const SCENE = JSON.stringify({ type: 'excalidraw', version: 2, source: 'test', elements: ELEMENTS, appState: { viewBackgroundColor: '#ffffff' }, files: { f1: { mimeType: 'image/png', dataURL: PNG } } });

module.exports = { SCENE, ELEMENTS, base, words, PNG };
