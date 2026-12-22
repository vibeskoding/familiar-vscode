'use strict';
// A notebook's JSON (nbformat 4) as a list of cells with the one representation of each output that is shown. Pure: no DOM, and nothing
// is run. HTML and script outputs are never drawn: their text/plain form is used, else their source as text. O(size of the notebook).

/** Representations of a rich output, best first. */
const PREFERENCE = ['image/svg+xml', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/markdown', 'text/latex', 'application/json', 'text/plain', 'text/html', 'application/javascript'];
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
/** A notebook's text field: a string, or a list of line strings. */
const joined = (value) => {
  if (typeof value === 'string') return value;
  return Array.isArray(value) ? value.filter((line) => typeof line === 'string').join('') : '';
};

/** An image `data:` URL of `mime`, or undefined when the content is not one. */
function imageUrl(mime, value) {
  if (mime === 'image/svg+xml') {
    const text = joined(value);
    return text ? `data:${mime};charset=utf-8,${encodeURIComponent(text.toWellFormed())}` : undefined;
  }
  const base64 = joined(value).replace(/\s+/g, '');
  return BASE64.test(base64) ? `data:${mime};base64,${base64}` : undefined;
}

/** `{ type: 'image' | 'markdown' | 'latex' | 'text', ... }` of a rich output's `data`, or undefined. */
function richOutput(data) {
  for (const mime of PREFERENCE) {
    if (!Object.hasOwn(data, mime)) continue;
    if (mime.startsWith('image/')) {
      const url = imageUrl(mime, data[mime]);
      if (url) return { type: 'image', url };
      continue;
    }
    if (mime === 'application/json' && typeof data[mime] !== 'string' && !Array.isArray(data[mime])) return { type: 'text', text: JSON.stringify(data[mime], null, 2) };
    const text = joined(data[mime]);
    if (!text) continue;
    if (mime === 'text/markdown') return { type: 'markdown', text };
    if (mime === 'text/latex') return { type: 'latex', text };
    return { type: 'text', text };
  }
  return undefined;
}

function outputOf(output) {
  if (!isObject(output)) return undefined;
  if (output.output_type === 'stream') return { type: 'text', text: joined(output.text), stderr: output.name === 'stderr' };
  if (output.output_type === 'error') {
    const trace = Array.isArray(output.traceback) ? output.traceback.filter((line) => typeof line === 'string').join('\n') : '';
    return { type: 'text', text: trace || [output.ename, output.evalue].filter((part) => typeof part === 'string').join(': '), stderr: true };
  }
  return isObject(output.data) ? richOutput(output.data) : undefined;
}

function cellOf(cell) {
  if (!isObject(cell)) return undefined;
  const source = joined(cell.source);
  if (cell.cell_type === 'markdown') return { type: 'markdown', source };
  if (cell.cell_type !== 'code') return { type: 'raw', source };
  const outputs = (Array.isArray(cell.outputs) ? cell.outputs : []).map(outputOf).filter(Boolean);
  return { type: 'code', source, count: Number.isInteger(cell.execution_count) ? cell.execution_count : undefined, outputs };
}

/** `{ language, cells }` of the JSON text of a notebook; throws when it is not one. */
function parseNotebook(json) {
  const doc = JSON.parse(json);
  if (!isObject(doc) || !Array.isArray(doc.cells)) throw new Error('not a notebook (nbformat 4)');
  const metadata = isObject(doc.metadata) ? doc.metadata : {};
  const language = [metadata.language_info && metadata.language_info.name, metadata.kernelspec && metadata.kernelspec.language].find((name) => typeof name === 'string');
  return { language: (language || 'python').toLowerCase(), cells: doc.cells.map(cellOf).filter(Boolean) };
}

module.exports = { parseNotebook };
