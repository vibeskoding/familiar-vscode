'use strict';
// Where the diagrams of a source are: a plain `mxfile` (pages stored as XML or compressed), a bare `mxGraphModel`, an exported
// `.drawio.svg` (the file in the `content` attribute) or a `.drawio.png` given as a data URL (the file in a text chunk). Pure; decompression
// uses the platform's DecompressionStream (Chromium and Node), so nothing is bundled. O(size of the decoded file).
const { parseXml, child, childrenOf } = require('./xml');

const PNG_URL = /^\s*data:image\/png;base64,/i;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const PNG_KEYWORDS = ['mxfile', 'mxGraphModel'];

const fromBase64 = (text) => Uint8Array.from(atob(text.replace(/\s+/g, '')), (c) => c.charCodeAt(0));

async function inflate(bytes, format) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A diagram page stored as text: base64 of raw deflate of the URL-encoded XML. */
async function inflatePage(text) {
  const xml = new TextDecoder().decode(await inflate(fromBase64(text.trim()), 'deflate-raw'));
  return decodeURIComponent(xml);
}

const latin1 = (bytes) => Array.from(bytes, (b) => String.fromCharCode(b)).join('');

/** The text of one tEXt, zTXt or iTXt chunk as `[keyword, text]`. */
async function textChunk(type, data) {
  const nul = data.indexOf(0);
  const keyword = latin1(data.subarray(0, nul));
  if (type === 'tEXt') return [keyword, latin1(data.subarray(nul + 1))];
  if (type === 'zTXt') return [keyword, latin1(await inflate(data.subarray(nul + 2), 'deflate'))];
  const compressed = data[nul + 1] === 1;
  const afterLang = data.indexOf(0, data.indexOf(0, nul + 3) + 1) + 1;
  const rest = data.subarray(afterLang);
  return [keyword, new TextDecoder().decode(compressed ? await inflate(rest, 'deflate') : rest)];
}

/** The draw.io file a PNG carries, or undefined. */
async function mxfileFromPng(bytes) {
  if (!PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 8; at + 8 <= bytes.length;) {
    const size = view.getUint32(at);
    const type = latin1(bytes.subarray(at + 4, at + 8));
    if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
      const [keyword, text] = await textChunk(type, bytes.subarray(at + 8, at + 8 + size));
      if (PNG_KEYWORDS.includes(keyword)) return text.startsWith('%') ? decodeURIComponent(text) : text;
    }
    at += size + 12;
  }
  return undefined;
}

/** The root element of the draw.io file of `source`: `mxfile` or `mxGraphModel`. Undefined when the source holds none. */
async function rootOf(source) {
  if (PNG_URL.test(source)) {
    const xml = await mxfileFromPng(fromBase64(source.replace(PNG_URL, '')));
    return xml === undefined ? undefined : rootOf(xml);
  }
  const root = parseXml(source);
  if (root.name === 'mxfile' || root.name === 'mxGraphModel') return root;
  if (root.name === 'svg' && root.attrs.content) return rootOf(root.attrs.content);
  return undefined;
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
      return parseXml(await inflatePage(diagram.text));
    },
  }));
  return pages.length ? pages : undefined;
}

module.exports = { pagesOf, mxfileFromPng, inflatePage };
