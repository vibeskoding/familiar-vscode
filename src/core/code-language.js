'use strict';
// The language of a code fence (no `vscode` import; the page and the host use it): what the block is coloured as, the file it names, and the
// editor's language id when it is opened as an untitled document.
const { pathOf } = require('./path-scan');

const PLAIN_WORD = /^[A-Za-z0-9_+#.-]{1,24}$/;
/** `file=src/a.js`, `title="a.js"`: the key in front of a file name. */
const NAME_KEY = /^(?:file|filename|title)=/i;
/** Fence words whose editor language id differs from the word. Any other word is tried as it is. */
const EDITOR_IDS = Object.freeze({
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascriptreact', ts: 'typescript', tsx: 'typescriptreact', bash: 'shellscript',
  sh: 'shellscript', shell: 'shellscript', zsh: 'shellscript', console: 'shellscript', py: 'python', md: 'markdown', yml: 'yaml', patch: 'diff',
  golang: 'go', rs: 'rust', 'c++': 'cpp', cc: 'cpp', hpp: 'cpp', h: 'c', cs: 'csharp', kt: 'kotlin', toml: 'ini', docker: 'dockerfile',
  ps1: 'powershell', pwsh: 'powershell', rb: 'ruby', svg: 'xml', xhtml: 'html', txt: 'plaintext', text: 'plaintext', jsonc: 'jsonc', json5: 'jsonc',
});

const wordOf = (word) => (PLAIN_WORD.test(word) ? word.toLowerCase() : '');
const extensionOf = (file) => wordOf(file.slice(file.lastIndexOf('.') + 1));

/**
 * `{ language, file }` of a fence's info string: `js`, `js src/a.js`, `js title="a.js"`, `js:src/a.js` or a file path alone (the language is its
 * extension). Each is '' when the fence does not say. O(length).
 */
function fenceInfo(info) {
  const [first = '', ...rest] = String(info || '').trim().split(/\s+/);
  const colon = first.indexOf(':');
  if (colon > 0) return { language: wordOf(first.slice(0, colon)), file: pathOf(first.slice(colon + 1)) ? first.slice(colon + 1) : '' };
  if (first.includes('/') && pathOf(first)) return { language: extensionOf(first), file: first };
  const named = rest.map((word) => word.replace(NAME_KEY, '').replace(/^["']|["']$/g, '')).find((word) => pathOf(word));
  return { language: wordOf(first), file: named || '' };
}

/** The editor language id to open a fence word as ('' when the fence says none). */
const editorLanguage = (language) => (Object.prototype.hasOwnProperty.call(EDITOR_IDS, language) ? EDITOR_IDS[language] : language);

module.exports = { fenceInfo, editorLanguage };
