'use strict';
// Where the diagrams of a source are: a plain `mxfile` (pages stored as XML or compressed), a bare `mxGraphModel`, an exported
// `.drawio.svg` (the file in the `content` attribute) or a `.drawio.png` given as a data URL (the file in a text chunk). Pure; decompression
// uses the platform's DecompressionStream (Chromium and Node), so nothing is bundled. O(size of the decoded file).
const { parseXml, tooLarge, child, childrenOf } = require('./xml');

const PNG_URL = /^\s*data:image\/png;base64,/i;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const PNG_KEYWORDS = ['mxfile', 'mxGraphModel'];
/** What one compressed part may become, and how long it may take: a few hundred KB of deflate can grow to gigabytes. */
const LIMITS = Object.freeze({ bytes: 32 * 1024 * 1024, ms: 5000, elements: 400000 });
const CHAR_SLICE = 0x8000;

const fromBase64 = (text) => Uint8Array.from(atob(text.replace(/\s+/g, '')), (c) => c.charCodeAt(0));

async function inflate(bytes, format) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format)).getReader();
  const deadline = Date.now() + LIMITS.ms;
  const chunks = [];
  let size = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.length;
    if (size > LIMITS.bytes || Date.now() > deadline) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(part.value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** A diagram page stored as text: base64 of raw deflate of the URL-encoded XML. */
async function inflatePage(text) {
  const xml = new TextDecoder().decode(await inflate(fromBase64(text.trim()), 'deflate-raw'));
  return decodeURIComponent(xml);
}

function latin1(bytes) {
  let text = '';
  for (let at = 0; at < bytes.length; at += CHAR_SLICE) text += String.fromCharCode.apply(null, bytes.subarray(at, at + CHAR_SLICE));
  return text;
}

/** The text of one tEXt, zTXt or iTXt chunk whose keyword names a diagram, else undefined (nothing else is unpacked). */
async function textChunk(type, data) {
  const nul = data.indexOf(0);
  if (!PNG_KEYWORDS.includes(latin1(data.subarray(0, Math.max(0, nul))))) return undefined;
  if (type === 'tEXt') return latin1(data.subarray(nul + 1));
  if (type === 'zTXt') return latin1(await inflate(data.subarray(nul + 2), 'deflate'));
  const compressed = data[nul + 1] === 1;
  const afterLang = data.indexOf(0, data.indexOf(0, nul + 3) + 1) + 1;
  const rest = data.subarray(afterLang);
  return new TextDecoder().decode(compressed ? await inflate(rest, 'deflate') : rest);
}

/** The draw.io file a PNG carries, or undefined. */
async function mxfileFromPng(bytes) {
  if (!PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 8; at + 8 <= bytes.length;) {
    const size = view.getUint32(at);
    const type = latin1(bytes.subarray(at + 4, at + 8));
    if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
      const text = await textChunk(type, bytes.subarray(at + 8, at + 8 + size));
      if (text !== undefined) return text.startsWith('%') ? decodeURIComponent(text) : text;
    }
    at += size + 12;
  }
  return undefined;
}

const isDiagramRoot = (root) => root.name === 'mxfile' || root.name === 'mxGraphModel';

/** The XML text a `.drawio.svg` or `.drawio.png` carries, or undefined. One level only: an export inside an export is not followed. */
async function embeddedOf(source) {
  if (PNG_URL.test(source)) return mxfileFromPng(fromBase64(source.replace(PNG_URL, '')));
  const root = parseXml(source);
  return root.name === 'svg' ? root.attrs.content : undefined;
}

/** The root element of the draw.io file of `source`: `mxfile` or `mxGraphModel`. Undefined when the source holds none. */
async function rootOf(source) {
  if (!PNG_URL.test(source)) {
    const own = parseXml(source);
    if (isDiagramRoot(own)) return own;
  }
  const xml = await embeddedOf(source);
  if (xml === undefined) return undefined;
  const root = parseXml(xml, { maxElements: LIMITS.elements });
  return isDiagramRoot(root) ? root : undefined;
}

/**
 * The pages of a source: `[{ name, load() }]`, each `load` resolving the page's `mxGraphModel` element (decompressed only when
 * asked for). Undefined when the source is not a draw.io file.
 */
async function pagesOf(source) {
  const root = await rootOf(source);
  if (!root) return undefined;
  if (root.name === 'mxGraphModel') return [{ name: '', load: async () => root }];
  const pages = childrenOf(root, 'diagram').map((diagram) => ({
    name: diagram.attrs.name || '',
    load: async () => {
      const inline = child(diagram, 'mxGraphModel');
      if (inline) return inline;
      if (!diagram.text.trim()) return { name: 'mxGraphModel', attrs: {}, children: [], text: '' };
      return parseXml(await inflatePage(diagram.text), { maxElements: LIMITS.elements });
    },
  }));
  return pages.length ? pages : undefined;
}

module.exports = { pagesOf, mxfileFromPng, inflatePage, LIMITS };
