'use strict';
// The languages the page can colour, and the names a code fence may give them. Each language is a separate file under
// `dist/webview/lang/` (built by esbuild.js from highlight.js/lib/languages), loaded by a nonce'd script the first time a block
// needs it; a name that is not here stays plain text. `LANGUAGES` is the build list; `ALIASES` maps a fence word to a language.

const LANGUAGES = Object.freeze([
  'javascript', 'typescript', 'json', 'bash', 'python', 'css', 'xml', 'markdown', 'yaml', 'diff', 'go', 'rust', 'java', 'c', 'cpp', 'sql',
  'csharp', 'kotlin', 'swift', 'ini', 'dockerfile', 'powershell', 'ruby', 'php',
]);

const ALIASES = Object.freeze({
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', tsx: 'typescript', jsonc: 'json', json5: 'json',
  sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash', py: 'python', html: 'xml', svg: 'xml', xhtml: 'xml', vue: 'xml', md: 'markdown',
  yml: 'yaml', patch: 'diff', golang: 'go', rs: 'rust', 'c++': 'cpp', cc: 'cpp', hpp: 'cpp', h: 'c', cs: 'csharp', kt: 'kotlin', toml: 'ini',
  docker: 'dockerfile', ps1: 'powershell', pwsh: 'powershell', rb: 'ruby',
});

/** The language file for a fence word, or undefined (plain text). */
function languageFor(word) {
  const name = String(word || '').toLowerCase();
  const language = Object.prototype.hasOwnProperty.call(ALIASES, name) ? ALIASES[name] : name;
  return LANGUAGES.includes(language) ? language : undefined;
}

module.exports = { LANGUAGES, ALIASES, languageFor };
